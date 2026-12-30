// Общий портал изделий соферов — Cloudflare Worker + D1.
//
// Формат обмена тот же, что у портала в программе софера (portal.py): {"items": [...], "requests": [...]}.
//
// Покупатель (без ключа):
//   GET  /api/portal[?sofer=slug]     изделия всех соферов (или одного) и список соферов
//   POST /api/portal/requests         заявка: item_id, buyer_name, contact, comment
// Софер (ключ: заголовок Authorization: Bearer КЛЮЧ или ?key=КЛЮЧ):
//   GET    /api/portal                свои изделия и свои заявки (owner: true)
//   POST   /api/portal/items          опубликовать или обновить своё изделие (по id)
//   DELETE /api/portal/items/<id>     снять своё изделие с портала
// Администратор (Authorization: Bearer ADMIN_KEY):
//   GET  /api/admin/sofers                    список соферов
//   POST /api/admin/sofers                    {slug, name} → новый софер и его ключ (показывается один раз)
//   POST /api/admin/sofers/<slug>/key         выдать новый ключ (старый перестаёт работать)
//   POST /api/admin/sofers/<slug>/active      {active: true|false} — включить или отключить софера
//   GET  /api/admin/applications              заявки соферов на регистрацию
//   POST /api/admin/applications/<id>/approve {slug, name?} → софер создан, ключ и ссылка-приглашение
//        когда бесплатные места заняты — 409 {places_full: true}; сверх них: {beyond_free: true}
//   POST /api/admin/applications/<id>/reject  отклонить заявку
//   GET  /api/admin/ktav                      общая база почерков: сколько снимков каждого ктава, последние снимки
//   GET  /api/admin/ktav/<id>                 сам снимок (JPEG)
// Без ключа:
//   POST /api/portal/applications             {name, contact, about?, lang?} — заявка софера на регистрацию
//   POST /api/ktav/photos?ktav=…&set=…&n=…    снимок проверенной мезузы для общей базы почерков (тело — JPEG);
//                                             софер согласился на это в приложении, когда выбрал ктав
//
// Заявки — чужие имена и телефоны: каждый софер видит только заявки на свои изделия.
// Ключи хранятся только в виде SHA-256.

const STATUSES = ["ready", "magia", "reserved", "sold"];
const MAX_PHOTO = 1_500_000;          // символов в data-URL (около 1 МБ картинки)
const MAX_ITEMS_PER_SOFER = 500;
const MAX_REQUESTS_PER_IP_HOUR = 10;
const PHOTO_RE = /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/;
const ID_RE = /^[A-Za-z0-9_\-]{1,64}$/;
const SLUG_RE = /^[a-z0-9][a-z0-9\-]{1,39}$/;
// Общая база почерков: снимки настроечных мезуз из приложения «Кабинет софера». Сами снимки — в R2 (KTAV),
// в D1 — только ктав, размер и время. Имён, телефонов и ключей при снимке нет.
export const KTAVS = ["ari", "beit-yosef", "chabad", "velish"];
const MAX_KTAV_PHOTO = 6_000_000;     // байт JPEG
const MAX_KTAV_PER_IP_DAY = 12;
const MAX_KTAV_PER_DAY = 1500;          // всего за сутки, со всех адресов: защита хранилища от мусора
const SET_RE = /^[a-f0-9]{8,32}$/;

class HttpError extends Error {
  constructor(status, reason, extra) { super(reason); this.status = status; this.extra = extra; }
}

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Access-Control-Max-Age": "86400",
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...CORS },
  });
}

async function sha256(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
}

function newKey() {
  const b = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function newId(prefix) {
  const b = crypto.getRandomValues(new Uint8Array(6));
  return `${prefix}_${Date.now().toString(36)}${[...b].map(x => x.toString(16).padStart(2, "0")).join("")}`;
}

function text(raw, key, limit, { required = false, multiline = false } = {}) {
  let v = raw[key];
  if (v === undefined || v === null) v = "";
  if (!["string", "number"].includes(typeof v)) throw new HttpError(400, `поле ${key}: нужен текст`);
  v = multiline ? String(v).trim() : String(v).split(/\s+/).filter(Boolean).join(" ");
  if (required && !v) throw new HttpError(400, `поле ${key} не заполнено`);
  if (v.length > limit) throw new HttpError(400, `поле ${key} длиннее ${limit} знаков`);
  return v;
}

async function readJson(request, limit) {
  const len = Number(request.headers.get("Content-Length") || 0);
  if (len > limit) throw new HttpError(413, "слишком большой запрос");
  const body = await request.text();
  if (body.length > limit) throw new HttpError(413, "слишком большой запрос");
  try {
    const d = JSON.parse(body);
    if (!d || typeof d !== "object" || Array.isArray(d)) throw new Error();
    return d;
  } catch {
    throw new HttpError(400, "это не JSON-объект");
  }
}

function bearer(request, url) {
  const h = request.headers.get("Authorization") || "";
  const m = h.match(/^Bearer\s+(.+)$/i);
  return (m ? m[1] : url.searchParams.get("key") || "").trim();
}

async function soferByKey(env, key) {
  if (!key) return null;
  return await env.DB.prepare("SELECT id, slug, name FROM sofers WHERE key_hash = ? AND active = 1")
    .bind(await sha256(key)).first();
}

/**
 * Метка адреса для ограничения частоты: хэш IP с секретом и датой. Без секрета IPv4 подбирался бы перебором,
 * а с ним хэш нельзя связать с адресом даже по базе. Секрет — IP_SALT, иначе ключ администратора.
 */
function ipHashOf(env, request) {
  const salt = env.IP_SALT || env.ADMIN_KEY || "";
  return sha256(`${salt}|${request.headers.get("CF-Connecting-IP") || ""}|${new Date().toISOString().slice(0, 10)}`);
}

async function requireAdmin(env, request) {
  // только заголовок: ключ в адресе остался бы в истории браузера и журналах
  const m = (request.headers.get("Authorization") || "").match(/^Bearer\s+(.+)$/i);
  const key = (m ? m[1] : "").trim();
  if (!env.ADMIN_KEY || !key) throw new HttpError(401, "нужен ключ администратора");
  const [a, b] = await Promise.all([sha256(key), sha256(env.ADMIN_KEY)]);
  if (a !== b) throw new HttpError(403, "неверный ключ администратора");
}

function pageLink(env, params) {
  const u = new URL(env.PAGE_URL || "https://example.invalid/");
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  return u.toString();
}

const ITEM_COLS = "i.id, i.title, i.type, i.status, i.klaf_batch_id, i.dio_batch_id, i.magia_summary, i.price, " +
  "i.photo_data, i.updated_at, s.slug AS sofer_slug, s.name AS sofer_name, " +
  "COALESCE(x.kind, '') AS kind, COALESCE(x.size, '') AS size, COALESCE(x.magiah, '') AS magiah, COALESCE(x.checked, 0) AS checked, " +
  "COALESCE(pr.city, '') AS sofer_city, COALESCE(pr.country, '') AS sofer_country, COALESCE(pr.verified, 0) AS sofer_verified";
const ITEM_FROM = "FROM items i JOIN sofers s ON s.id = i.sofer_id " +
  "LEFT JOIN item_extra x ON x.item_id = i.id LEFT JOIN sofer_profiles pr ON pr.sofer_id = s.id";
const KINDS = ["mezuzah", "tefillin", "megillah", "sefer", "other"];
const REQUEST_KINDS = ["order", "question"];

// --- покупатель и софер ------------------------------------------------------------------------

// Первые FREE_PLACES зарегистрированных соферов пользуются порталом и приложением бесплатно.
const FREE_PLACES = 50;
async function places(env) {
  const r = await env.DB.prepare("SELECT COUNT(*) AS n FROM sofers").first();
  const taken = Math.min(FREE_PLACES, Number(r?.n) || 0);
  return { total: FREE_PLACES, taken, left: FREE_PLACES - taken };
}

// Бесплатные места — правило сервера, а не только счётчик на странице: когда все FREE_PLACES заняты,
// нового софера можно зарегистрировать лишь с явным подтверждением администратора (beyond_free: true).
// В счёт идут все зарегистрированные, включая отключённых: место выдаётся один раз.
const PLACES_FULL = `все ${FREE_PLACES} бесплатных мест заняты — чтобы зарегистрировать софера сверх них, подтвердите это явно`;
async function requireFreePlace(env, raw) {
  if (raw.beyond_free === true) return;
  const r = await env.DB.prepare("SELECT COUNT(*) AS n FROM sofers").first();
  if ((Number(r?.n) || 0) >= FREE_PLACES) throw new HttpError(409, PLACES_FULL, { places_full: true });
}
/** После записи: место софера по порядку регистрации. Два одобрения разом не займут одно последнее место. */
async function keepFreePlace(env, raw, id) {
  const r = await env.DB.prepare("SELECT COUNT(*) AS n FROM sofers WHERE id <= ?").bind(id).first();
  const free = (Number(r?.n) || 0) <= FREE_PLACES;
  if (!free && raw.beyond_free !== true) {
    await env.DB.prepare("DELETE FROM sofers WHERE id = ?").bind(id).run();
    throw new HttpError(409, PLACES_FULL, { places_full: true });
  }
  return free;
}

async function getPortal(env, request, url) {
  const key = bearer(request, url);
  if (key) {
    const sofer = await soferByKey(env, key);
    if (!sofer) throw new HttpError(403, "ключ софера не подходит или отключён");
    const items = await env.DB.prepare(
      `SELECT ${ITEM_COLS}, COALESCE(x.views, 0) AS views ${ITEM_FROM} WHERE i.sofer_id = ? ORDER BY i.updated_ts DESC`
    ).bind(sofer.id).all();
    const reqs = await env.DB.prepare(
      "SELECT r.id, r.item_id, r.item_title, r.buyer_name, r.contact, r.comment, r.created_at, COALESCE(q.kind, 'order') AS kind, COALESCE(q.answered_ts, 0) AS answered_ts " +
      "FROM requests r LEFT JOIN request_state q ON q.request_id = r.id WHERE r.sofer_id = ? ORDER BY r.created_ts DESC LIMIT 500"
    ).bind(sofer.id).all();
    return json({
      owner: true,
      sofer: { slug: sofer.slug, name: sofer.name, page: pageLink(env, { sofer: sofer.slug }), ...(await profileOf(env, sofer.id)) },
      items: items.results, requests: reqs.results, places: await places(env), stats: await statsOf(env, sofer.id),
    });
  }
  const slug = url.searchParams.get("sofer") || "";
  const sofers = (await env.DB.prepare(
    "SELECT s.slug, s.name, COUNT(i.id) AS items, COALESCE(pr.city, '') AS city, COALESCE(pr.country, '') AS country, COALESCE(pr.about, '') AS about, COALESCE(pr.verified, 0) AS verified " +
    "FROM sofers s JOIN items i ON i.sofer_id = s.id LEFT JOIN sofer_profiles pr ON pr.sofer_id = s.id WHERE s.active = 1 GROUP BY s.id ORDER BY s.name"
  ).all()).results;
  const items = slug
    ? await env.DB.prepare(`SELECT ${ITEM_COLS} ${ITEM_FROM} WHERE s.active = 1 AND s.slug = ? ORDER BY i.updated_ts DESC`).bind(slug).all()
    : await env.DB.prepare(`SELECT ${ITEM_COLS} ${ITEM_FROM} WHERE s.active = 1 ORDER BY i.updated_ts DESC LIMIT 1000`).all();
  return json({ owner: false, sofers, items: items.results, places: await places(env) });
}

/** профиль софера: город, страна, о себе; подтверждение ставит только администратор */
async function profileOf(env, soferId) {
  const p = await env.DB.prepare("SELECT city, country, about, verified FROM sofer_profiles WHERE sofer_id = ?").bind(soferId).first();
  return { city: p?.city || "", country: p?.country || "", about: p?.about || "", verified: p?.verified ? 1 : 0 };
}
async function saveProfile(env, request, url) {
  const sofer = await soferByKey(env, bearer(request, url));
  if (!sofer) throw new HttpError(403, "нужен действующий ключ софера");
  const raw = await readJson(request, 5000);
  const city = text(raw, "city", 60), country = text(raw, "country", 60), about = text(raw, "about", 600, { multiline: true });
  await env.DB.prepare(
    "INSERT INTO sofer_profiles (sofer_id, city, country, about, updated_ts) VALUES (?,?,?,?,?) " +
    "ON CONFLICT(sofer_id) DO UPDATE SET city = excluded.city, country = excluded.country, about = excluded.about, updated_ts = excluded.updated_ts"
  ).bind(sofer.id, city, country, about, Date.now()).run();
  return json(await profileOf(env, sofer.id));
}

/**
 * Статистика витрины для софера. Просмотры — открытия паспорта покупателями (один адрес — раз в день),
 * считаются с момента появления счётчика; конверсия — заявки и вопросы за то же время к просмотрам.
 */
async function statsOf(env, soferId) {
  const v = await env.DB.prepare("SELECT COALESCE(SUM(views), 0) AS n FROM item_extra WHERE sofer_id = ?").bind(soferId).first();
  const all = await env.DB.prepare("SELECT COUNT(*) AS n FROM requests WHERE sofer_id = ?").bind(soferId).first();
  const q = await env.DB.prepare(
    "SELECT COUNT(*) AS n, COALESCE(SUM(CASE WHEN q.answered_ts = 0 THEN 1 ELSE 0 END), 0) AS open, " +
    "COALESCE(SUM(CASE WHEN q.kind = 'question' THEN 1 ELSE 0 END), 0) AS questions, " +
    "AVG(CASE WHEN q.answered_ts > 0 THEN q.answered_ts - r.created_ts END) AS avg_ms " +
    "FROM request_state q JOIN requests r ON r.id = q.request_id WHERE q.sofer_id = ?"
  ).bind(soferId).first();
  const popular = (await env.DB.prepare(
    "SELECT i.id, i.title, COALESCE(x.views, 0) AS views, (SELECT COUNT(*) FROM requests r WHERE r.item_id = i.id AND r.sofer_id = i.sofer_id) AS requests " +
    "FROM items i LEFT JOIN item_extra x ON x.item_id = i.id WHERE i.sofer_id = ? ORDER BY views DESC, requests DESC, i.updated_ts DESC LIMIT 5"
  ).bind(soferId).all()).results.filter((x) => x.views || x.requests);
  const views = Number(v.n) || 0, tracked = Number(q.n) || 0;
  return {
    views, requests: Number(all.n) || 0, questions: Number(q.questions) || 0, unanswered: Number(q.open) || 0,
    conversion: views ? Math.round((1000 * tracked) / views) / 10 : null,          // проценты, один знак
    response_hours: q.avg_ms ? Math.round(q.avg_ms / 360000) / 10 : null,          // среднее время ответа, часы
    popular,
  };
}

/** просмотр паспорта покупателем: один адрес считается раз в день */
async function addView(env, request, id) {
  const item = await env.DB.prepare("SELECT i.id, i.sofer_id FROM items i JOIN sofers s ON s.id = i.sofer_id WHERE i.id = ? AND s.active = 1").bind(id).first();
  if (!item) throw new HttpError(404, "такого изделия на портале нет");
  const day = new Date().toISOString().slice(0, 10);
  const old = new Date(Date.now() - 2 * 86400_000).toISOString().slice(0, 10);
  await env.DB.prepare("DELETE FROM item_view_ip WHERE day < ?").bind(old).run();
  const ins = await env.DB.prepare("INSERT OR IGNORE INTO item_view_ip (item_id, ip_hash, day) VALUES (?,?,?)").bind(item.id, await ipHashOf(env, request), day).run();
  if (ins.meta.changes) {
    await env.DB.prepare(
      "INSERT INTO item_extra (item_id, sofer_id, views) VALUES (?,?,1) ON CONFLICT(item_id) DO UPDATE SET views = views + 1"
    ).bind(item.id, item.sofer_id).run();
  }
  return json({ counted: !!ins.meta.changes });
}

/** софер отметил заявку отвеченной (или снял отметку) */
async function answerRequest(env, request, url, id) {
  const sofer = await soferByKey(env, bearer(request, url));
  if (!sofer) throw new HttpError(403, "нужен действующий ключ софера");
  const raw = await readJson(request, 200);
  const req = await env.DB.prepare("SELECT id FROM requests WHERE id = ? AND sofer_id = ?").bind(id, sofer.id).first();
  if (!req) throw new HttpError(404, "такой заявки у вас нет");
  const ts = raw.answered === false ? 0 : Date.now();
  await env.DB.prepare(
    "INSERT INTO request_state (request_id, sofer_id, kind, answered_ts) VALUES (?,?,'order',?) ON CONFLICT(request_id) DO UPDATE SET answered_ts = excluded.answered_ts"
  ).bind(id, sofer.id, ts).run();
  return json({ id, answered_ts: ts });
}

async function saveItem(env, request, url) {
  const sofer = await soferByKey(env, bearer(request, url));
  if (!sofer) throw new HttpError(403, "нужен действующий ключ софера");
  const raw = await readJson(request, 2_200_000);
  const now = new Date();
  const item = {
    title: text(raw, "title", 120, { required: true }),
    type: text(raw, "type", 80, { required: true }),
    status: STATUSES.includes(raw.status) ? raw.status : "magia",
    klaf_batch_id: text(raw, "klaf_batch_id", 80),
    dio_batch_id: text(raw, "dio_batch_id", 80),
    magia_summary: text(raw, "magia_summary", 500),
    price: text(raw, "price", 80) || "По запросу",
    updated_at: now.toISOString().slice(0, 10),
  };
  const extra = {
    kind: KINDS.includes(raw.kind) ? raw.kind : "",
    size: text(raw, "size", 20), magiah: text(raw, "magiah", 80), checked: raw.checked ? 1 : 0,
  };
  const photo = raw.photo_data || "";
  if (photo && (typeof photo !== "string" || photo.length > MAX_PHOTO || !PHOTO_RE.test(photo))) {
    throw new HttpError(400, "фото: нужна картинка png, jpeg, webp или gif не больше 1 МБ");
  }
  const rid = typeof raw.id === "string" && ID_RE.test(raw.id) ? raw.id : "";
  const old = rid ? await env.DB.prepare("SELECT id, photo_data FROM items WHERE id = ? AND sofer_id = ?").bind(rid, sofer.id).first() : null;
  if (old) {
    item.id = old.id;
    item.photo_data = "photo_data" in raw ? photo : old.photo_data;
    await env.DB.prepare(
      "UPDATE items SET title=?, type=?, status=?, klaf_batch_id=?, dio_batch_id=?, magia_summary=?, price=?, photo_data=?, updated_at=?, updated_ts=? WHERE id=? AND sofer_id=?"
    ).bind(item.title, item.type, item.status, item.klaf_batch_id, item.dio_batch_id, item.magia_summary, item.price,
      item.photo_data, item.updated_at, now.getTime(), item.id, sofer.id).run();
  } else {
    const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM items WHERE sofer_id = ?").bind(sofer.id).first();
    if (n.n >= MAX_ITEMS_PER_SOFER) throw new HttpError(400, "слишком много изделий");
    item.id = newId(sofer.slug.replace(/-/g, "_"));
    item.photo_data = photo;
    await env.DB.prepare(
      "INSERT INTO items (id, sofer_id, title, type, status, klaf_batch_id, dio_batch_id, magia_summary, price, photo_data, updated_at, updated_ts) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)"
    ).bind(item.id, sofer.id, item.title, item.type, item.status, item.klaf_batch_id, item.dio_batch_id, item.magia_summary,
      item.price, item.photo_data, item.updated_at, now.getTime()).run();
  }
  // сведения для фильтров и отметок доверия; счётчик просмотров при правке сохраняется
  await env.DB.prepare(
    "INSERT INTO item_extra (item_id, sofer_id, kind, size, magiah, checked) VALUES (?,?,?,?,?,?) " +
    "ON CONFLICT(item_id) DO UPDATE SET kind = excluded.kind, size = excluded.size, magiah = excluded.magiah, checked = excluded.checked"
  ).bind(item.id, sofer.id, extra.kind, extra.size, extra.magiah, extra.checked).run();
  return json({ ...item, ...extra, sofer_slug: sofer.slug, sofer_name: sofer.name, link: pageLink(env, { item: item.id }) });
}

async function deleteItem(env, request, url, id) {
  const sofer = await soferByKey(env, bearer(request, url));
  if (!sofer) throw new HttpError(403, "нужен действующий ключ софера");
  const r = await env.DB.prepare("DELETE FROM items WHERE id = ? AND sofer_id = ?").bind(id, sofer.id).run();
  if (!r.meta.changes) throw new HttpError(404, "такого изделия у вас нет");
  await env.DB.prepare("DELETE FROM item_extra WHERE item_id = ?").bind(id).run();
  await env.DB.prepare("DELETE FROM item_view_ip WHERE item_id = ?").bind(id).run();
  return json({ deleted: id });
}

async function addRequest(env, request) {
  const raw = await readJson(request, 20_000);
  const item = await env.DB.prepare(
    "SELECT i.id, i.title, i.sofer_id FROM items i JOIN sofers s ON s.id = i.sofer_id WHERE i.id = ? AND s.active = 1"
  ).bind(String(raw.item_id || "")).first();
  if (!item) throw new HttpError(404, "такого изделия на портале нет");
  const now = Date.now();
  const ipHash = await ipHashOf(env, request);
  const recent = await env.DB.prepare("SELECT COUNT(*) AS n FROM requests WHERE ip_hash = ? AND created_ts > ?")
    .bind(ipHash, now - 3600_000).first();
  if (recent.n >= MAX_REQUESTS_PER_IP_HOUR) throw new HttpError(429, "слишком много заявок подряд — попробуйте через час");
  const req = {
    id: newId("req"), item_id: item.id, item_title: item.title,
    buyer_name: text(raw, "buyer_name", 100, { required: true }),
    contact: text(raw, "contact", 120, { required: true }),
    comment: text(raw, "comment", 1000, { multiline: true }),
    created_at: new Date(now).toISOString(),
  };
  const kind = REQUEST_KINDS.includes(raw.kind) ? raw.kind : "order";
  if (kind === "question" && !req.comment) throw new HttpError(400, "напишите вопрос");
  await env.DB.prepare(
    "INSERT INTO requests (id, sofer_id, item_id, item_title, buyer_name, contact, comment, created_at, created_ts, ip_hash) VALUES (?,?,?,?,?,?,?,?,?,?)"
  ).bind(req.id, item.sofer_id, req.item_id, req.item_title, req.buyer_name, req.contact, req.comment, req.created_at, now, ipHash).run();
  await env.DB.prepare("INSERT INTO request_state (request_id, sofer_id, kind) VALUES (?,?,?)").bind(req.id, item.sofer_id, kind).run();
  return json({ id: req.id, item_id: req.item_id, kind, created_at: req.created_at });
}

// --- заявка софера на регистрацию -----------------------------------------------------------------

const MAX_APPLICATIONS_PER_IP_DAY = 3;
const MAX_NEW_APPLICATIONS = 300;   // неразобранных заявок одновременно: защита от засорения

async function addApplication(env, request) {
  const raw = await readJson(request, 10_000);
  const app = {
    name: text(raw, "name", 80, { required: true }),
    contact: text(raw, "contact", 120, { required: true }),
    about: text(raw, "about", 1000, { multiline: true }),
    lang: ["ru", "he", "en"].includes(raw.lang) ? raw.lang : "",
  };
  const now = Date.now();
  const ipHash = await ipHashOf(env, request);
  const mine = await env.DB.prepare("SELECT COUNT(*) AS n FROM applications WHERE ip_hash = ? AND created_ts > ?")
    .bind(ipHash, now - 86_400_000).first();
  if (mine.n >= MAX_APPLICATIONS_PER_IP_DAY) throw new HttpError(429, "заявка уже отправлена — дождитесь ответа администратора");
  const waiting = await env.DB.prepare("SELECT COUNT(*) AS n FROM applications WHERE status = 'new'").first();
  if (waiting.n >= MAX_NEW_APPLICATIONS) throw new HttpError(429, "сейчас слишком много заявок — попробуйте позже");
  const r = await env.DB.prepare(
    "INSERT INTO applications (name, contact, about, lang, status, created_at, created_ts, ip_hash) VALUES (?,?,?,?,'new',?,?,?)"
  ).bind(app.name, app.contact, app.about, app.lang, new Date(now).toISOString(), now, ipHash).run();
  return json({ id: r.meta.last_row_id, places: await places(env) }, 201);
}

async function addKtavPhoto(env, request, url) {
  if (!env.KTAV) throw new HttpError(503, "хранилище снимков не подключено");
  const ktav = url.searchParams.get("ktav") || "";
  const set = url.searchParams.get("set") || "";
  const n = Number(url.searchParams.get("n") || 0);
  if (!KTAVS.includes(ktav)) throw new HttpError(400, "неизвестный ктав");
  if (!SET_RE.test(set) || !Number.isInteger(n) || n < 1 || n > 20) throw new HttpError(400, "неверная метка снимка");
  const lenHdr = request.headers.get("Content-Length");
  if (lenHdr == null) throw new HttpError(411, "нужен размер снимка (Content-Length)");
  if (Number(lenHdr) > MAX_KTAV_PHOTO) throw new HttpError(413, "снимок слишком большой");
  const body = new Uint8Array(await request.arrayBuffer());
  if (body.length > MAX_KTAV_PHOTO) throw new HttpError(413, "снимок слишком большой");
  if (!isJpeg(body)) throw new HttpError(400, "ожидается снимок JPEG");
  const now = Date.now();
  const ipHash = await ipHashOf(env, request);
  const counts = await env.DB.prepare(
    "SELECT COUNT(*) AS all_n, SUM(ip_hash = ?) AS mine FROM ktav_photos WHERE created_ts > ?")
    .bind(ipHash, now - 86_400_000).first();
  if ((counts.mine || 0) >= MAX_KTAV_PER_IP_DAY) throw new HttpError(429, "слишком много снимков за день — попробуйте завтра");
  if ((counts.all_n || 0) >= MAX_KTAV_PER_DAY) throw new HttpError(429, "сегодня база уже приняла много снимков — попробуйте завтра");
  const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", body))].slice(0, 8)
    .map(b => b.toString(16).padStart(2, "0")).join("");
  const dup = await env.DB.prepare("SELECT id FROM ktav_photos WHERE hash = ?").bind(hash).first();
  if (dup) return json({ id: dup.id, duplicate: true });
  const key = `${ktav}/${new Date(now).toISOString().slice(0, 10)}/${set}-${n}-${hash}.jpg`;
  await env.KTAV.put(key, body, { httpMetadata: { contentType: "image/jpeg" } });
  let r;
  try {
    r = await env.DB.prepare(
      "INSERT INTO ktav_photos (ktav, r2_key, size, set_id, n, hash, created_at, created_ts, ip_hash) VALUES (?,?,?,?,?,?,?,?,?)"
    ).bind(ktav, key, body.length, set, n, hash, new Date(now).toISOString(), now, ipHash).run();
  } catch (e) {
    await env.KTAV.delete(key).catch(() => {}); // без записи в базе снимок в хранилище — сирота
    throw e;
  }
  const id = r.meta.last_row_id;
  // параллельные запросы могли проскочить проверку вместе: пересчитываем после записи и лишнее убираем
  const after = await env.DB.prepare("SELECT COUNT(*) AS n FROM ktav_photos WHERE ip_hash = ? AND created_ts > ? AND id <= ?")
    .bind(ipHash, now - 86_400_000, id).first();
  if (after.n > MAX_KTAV_PER_IP_DAY) {
    await env.DB.prepare("DELETE FROM ktav_photos WHERE id = ?").bind(id).run();
    await env.KTAV.delete(key).catch(() => {});
    throw new HttpError(429, "слишком много снимков за день — попробуйте завтра");
  }
  return json({ id }, 201);
}

/** JPEG целиком: начало FFD8FF и маркер конца FFD9 у конца файла (после него бывают нули) */
function isJpeg(b) {
  if (b.length < 1000 || b[0] !== 0xff || b[1] !== 0xd8 || b[2] !== 0xff) return false;
  for (let i = b.length - 2; i >= Math.max(2, b.length - 64); i--) if (b[i] === 0xff && b[i + 1] === 0xd9) return true;
  return false;
}

async function adminKtav(env) {
  const { results: counts } = await env.DB.prepare(
    "SELECT ktav, COUNT(*) AS photos, COUNT(DISTINCT set_id) AS sofers FROM ktav_photos GROUP BY ktav").all();
  const { results: recent } = await env.DB.prepare(
    "SELECT id, ktav, size, set_id, n, created_at FROM ktav_photos ORDER BY created_ts DESC LIMIT 200").all();
  return json({ counts, recent });
}

async function adminKtavPhoto(env, id) {
  const row = await env.DB.prepare("SELECT r2_key FROM ktav_photos WHERE id = ?").bind(id).first();
  const obj = row && env.KTAV ? await env.KTAV.get(row.r2_key) : null;
  if (!obj) throw new HttpError(404, "нет такого снимка");
  return new Response(obj.body, { headers: { "Content-Type": "image/jpeg", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...CORS } });
}

async function adminApplications(env) {
  const r = await env.DB.prepare(
    "SELECT id, name, contact, about, lang, status, slug, created_at FROM applications ORDER BY (status = 'new') DESC, created_ts DESC LIMIT 500"
  ).all();
  return json({ applications: r.results, places: await places(env) });
}

async function adminApprove(env, request, id) {
  const raw = await readJson(request, 2000);
  const app = await env.DB.prepare("SELECT id, name, status FROM applications WHERE id = ?").bind(id).first();
  if (!app) throw new HttpError(404, "нет такой заявки");
  if (app.status === "approved") throw new HttpError(409, "заявка уже одобрена — новый ключ выдаётся командой rekey");
  const slug = String(raw.slug || "").trim().toLowerCase();
  if (!SLUG_RE.test(slug)) throw new HttpError(400, "slug: 2–40 латинских букв, цифр и дефисов, например ivan-petrov");
  const name = text(raw, "name", 80) || app.name;
  await requireFreePlace(env, raw);
  const key = newKey();
  let row;
  try {
    row = await env.DB.prepare("INSERT INTO sofers (slug, name, key_hash, active, created_at) VALUES (?,?,?,1,?)")
      .bind(slug, name, await sha256(key), new Date().toISOString()).run();
  } catch {
    throw new HttpError(409, "софер с таким slug уже есть");
  }
  const free = await keepFreePlace(env, raw, row.meta.last_row_id);
  await env.DB.prepare("UPDATE applications SET status = 'approved', slug = ? WHERE id = ?").bind(slug, id).run();
  return json({ ...invite(env, { slug, name }, key), application: id, free, places: await places(env) }, 201);
}

async function adminReject(env, id) {
  const r = await env.DB.prepare("UPDATE applications SET status = 'rejected' WHERE id = ? AND status = 'new'").bind(id).run();
  if (!r.meta.changes) throw new HttpError(404, "нет такой новой заявки");
  return json({ id, status: "rejected" });
}

// --- администратор -----------------------------------------------------------------------------

async function adminList(env) {
  const r = await env.DB.prepare(
    "SELECT s.slug, s.name, s.active, s.created_at, (SELECT COUNT(*) FROM items i WHERE i.sofer_id = s.id) AS items, " +
    "(SELECT COUNT(*) FROM requests q WHERE q.sofer_id = s.id) AS requests, " +
    "COALESCE((SELECT verified FROM sofer_profiles pr WHERE pr.sofer_id = s.id), 0) AS verified FROM sofers s ORDER BY s.created_at"
  ).all();
  return json({ sofers: r.results });
}

function invite(env, sofer, key) {
  return {
    ...sofer, key,
    owner_link: pageLink(env, { key }),
    sofer_page: pageLink(env, { sofer: sofer.slug }),
    note: "Ключ показывается один раз. Софер вводит его в программе: карточка «Портал изделий» → «Ключ софера».",
  };
}

async function adminCreate(env, request) {
  const raw = await readJson(request, 2000);
  const slug = String(raw.slug || "").trim().toLowerCase();
  if (!SLUG_RE.test(slug)) throw new HttpError(400, "slug: 2–40 латинских букв, цифр и дефисов, например ivan-petrov");
  const name = text(raw, "name", 80, { required: true });
  await requireFreePlace(env, raw);
  const key = newKey();
  let row;
  try {
    row = await env.DB.prepare("INSERT INTO sofers (slug, name, key_hash, active, created_at) VALUES (?,?,?,1,?)")
      .bind(slug, name, await sha256(key), new Date().toISOString()).run();
  } catch {
    throw new HttpError(409, "софер с таким slug уже есть");
  }
  const free = await keepFreePlace(env, raw, row.meta.last_row_id);
  return json({ ...invite(env, { slug, name }, key), free, places: await places(env) }, 201);
}

async function adminRekey(env, slug) {
  const s = await env.DB.prepare("SELECT slug, name FROM sofers WHERE slug = ?").bind(slug).first();
  if (!s) throw new HttpError(404, "нет такого софера");
  const key = newKey();
  await env.DB.prepare("UPDATE sofers SET key_hash = ? WHERE slug = ?").bind(await sha256(key), slug).run();
  return json(invite(env, s, key));
}

/** «профиль подтверждён»: администратор убедился, что за страницей стоит настоящий софер */
async function adminVerified(env, request, slug) {
  const raw = await readJson(request, 200);
  const s = await env.DB.prepare("SELECT id FROM sofers WHERE slug = ?").bind(slug).first();
  if (!s) throw new HttpError(404, "нет такого софера");
  await env.DB.prepare(
    "INSERT INTO sofer_profiles (sofer_id, verified, updated_ts) VALUES (?,?,?) ON CONFLICT(sofer_id) DO UPDATE SET verified = excluded.verified, updated_ts = excluded.updated_ts"
  ).bind(s.id, raw.verified ? 1 : 0, Date.now()).run();
  return json({ slug, verified: !!raw.verified });
}

async function adminActive(env, request, slug) {
  const raw = await readJson(request, 200);
  const r = await env.DB.prepare("UPDATE sofers SET active = ? WHERE slug = ?").bind(raw.active ? 1 : 0, slug).run();
  if (!r.meta.changes) throw new HttpError(404, "нет такого софера");
  return json({ slug, active: !!raw.active });
}

// --- маршруты ----------------------------------------------------------------------------------

async function route(request, env) {
  const url = new URL(request.url);
  const p = url.pathname.replace(/\/+$/, "") || "/";
  const m = request.method;
  if (m === "OPTIONS") return new Response(null, { status: 204, headers: CORS });

  if (p === "/" || p === "/api") {
    return json({ service: "Общий портал изделий соферов", page: env.PAGE_URL || "" });
  }
  if (p === "/api/portal" && m === "GET") return getPortal(env, request, url);
  if (p === "/api/portal/items" && m === "POST") return saveItem(env, request, url);
  let r = p.match(/^\/api\/portal\/items\/([A-Za-z0-9_\-]{1,64})$/);
  if (r && m === "DELETE") return deleteItem(env, request, url, r[1]);
  if (p === "/api/portal/requests" && m === "POST") return addRequest(env, request);
  if (p === "/api/portal/profile" && m === "POST") return saveProfile(env, request, url);
  r = p.match(/^\/api\/portal\/items\/([A-Za-z0-9_\-]{1,64})\/view$/);
  if (r && m === "POST") return addView(env, request, r[1]);
  r = p.match(/^\/api\/portal\/requests\/([A-Za-z0-9_\-]{1,64})\/answered$/);
  if (r && m === "POST") return answerRequest(env, request, url, r[1]);
  if (p === "/api/portal/applications" && m === "POST") return addApplication(env, request);
  if (p === "/api/ktav/photos" && m === "POST") return addKtavPhoto(env, request, url);

  if (p.startsWith("/api/admin/")) {
    await requireAdmin(env, request, url);
    if (p === "/api/admin/sofers" && m === "GET") return adminList(env);
    if (p === "/api/admin/sofers" && m === "POST") return adminCreate(env, request);
    r = p.match(/^\/api\/admin\/sofers\/([a-z0-9\-]{2,40})\/(key|active|verified)$/);
    if (r && m === "POST") return r[2] === "key" ? adminRekey(env, r[1]) : r[2] === "verified" ? adminVerified(env, request, r[1]) : adminActive(env, request, r[1]);
    if (p === "/api/admin/applications" && m === "GET") return adminApplications(env);
    r = p.match(/^\/api\/admin\/applications\/(\d{1,9})\/(approve|reject)$/);
    if (r && m === "POST") return r[2] === "approve" ? adminApprove(env, request, Number(r[1])) : adminReject(env, Number(r[1]));
    if (p === "/api/admin/ktav" && m === "GET") return adminKtav(env);
    r = p.match(/^\/api\/admin\/ktav\/(\d{1,9})$/);
    if (r && m === "GET") return adminKtavPhoto(env, Number(r[1]));
  }
  throw new HttpError(404, "нет такого адреса");
}

export default {
  async fetch(request, env) {
    try {
      return await route(request, env);
    } catch (e) {
      if (e instanceof HttpError) return json({ reason: e.message, ...(e.extra || {}) }, e.status);
      console.error(e);
      return json({ reason: "внутренняя ошибка портала" }, 500);
    }
  },
};
