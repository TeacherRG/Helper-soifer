#!/usr/bin/env python3
"""
Шаг 3. Сервер «суфлёра»: принимает кадры с телефонов, проверяет написанные буквы, озвучивает следующую.

    python sofer_server.py                 # https, порт 8443 (телефоны дают камеру только по https)
    python sofer_server.py --http          # обычный http, порт 8080 (годится для проверки на одном компьютере)

Экран софера:  https://АДРЕС:8443/        Телефон-камера:  https://АДРЕС:8443/cam
Нужны файлы рядом: reference.json (из build_reference.py) и папка my_ktav/ (из build_ktav_db.py).
"""
import argparse
import json
import os
import ipaddress
import socket
import sys
import threading
import time
from pathlib import Path

import cv2
import numpy as np
import uvicorn
from fastapi import FastAPI, File, Form, Request, UploadFile
from fastapi.responses import HTMLResponse, JSONResponse, Response

import check_photo
import ktav_core as kc
import rectify
from journal import Journal
from portal import Portal, PortalError
from portal_remote import DEFAULT_PORTAL_API, RemoteError, RemotePortal
from live_check import CameraTracker, Session
from reference import console, load_reference

# В собранной программе (PyInstaller) данные и журнал лежат рядом с исполняемым файлом, а не внутри него
APP_DIR = Path(sys.executable).parent if getattr(sys, "frozen", False) else Path(__file__).parent

app = FastAPI()
CFG = {"save_frames": False, "state_file": APP_DIR / "session_state.json"}
MAX_UPLOAD = 20 * 1024 * 1024   # кадр с телефона весит 0.2–1 МБ
MAX_CAMERAS = 4
MAX_PHOTO = 40 * 1024 * 1024    # фото целой мезузы или амуда, исходный файл камеры
CHECK_LOCK = threading.Lock()   # проверка по фото тяжёлая: по одной за раз
LAST_CHECK = {"id": None, "res": None}   # последняя проверка по фото — для дообучения на её буквах
DB = kc.KtavDB()
SESSION = Session([])
TRACKERS: dict = {}
WARPS: dict = {}          # калибровка выпрямления каждой камеры (как пришла с последним кадром)
TRACKERS_LOCK = threading.Lock()
JOURNAL = Journal(APP_DIR / "journal")
PORTAL = Portal(APP_DIR / "portal")
REMOTE = RemotePortal(APP_DIR / "portal")      # общий портал соферов (если софер ввёл свой ключ)
_J = {"cursor": None, "epoch": None, "alarm": None, "doubts": 0}     # что уже записано в журнал дня


def journal_tick(now: float):
    """Переносит в журнал дня то, что произошло с прошлого раза: написанные буквы, тревоги, сомнения."""
    stream = SESSION.stream
    if not stream:
        return
    with SESSION.lock:
        cur, epoch, alarm, doubts = SESSION.cursor, SESSION.epoch, SESSION.alarm, list(SESSION.doubts)
        by = SESSION.verified.get(_J["alarm"][0], {}).get("by") if _J["alarm"] else None
    if _J["cursor"] is None:
        _J.update(cursor=cur, epoch=epoch, doubts=len(doubts))
        return
    step = cur - _J["cursor"]
    if step > 0 and (epoch == _J["epoch"] or step <= 3):     # дальний ручной переход — не письмо
        first, last = stream[_J["cursor"]], stream[cur - 1]
        sheet = next((a.get("yeriah") for a in stream.data["amudim"] if a["amud"] == first["amud"]), None)
        JOURNAL.progress(first, last, step, now, sheet=sheet)
    _J["cursor"], _J["epoch"] = cur, epoch
    if alarm is not None and (_J["alarm"] is None or _J["alarm"][0] != alarm["index"]):
        if _J["alarm"]:
            JOURNAL.resolve(_J["alarm"][1], "open", now)
        cat = "missing_letter" if alarm.get("kind") == "missing" else "wrong_letter"
        _J["alarm"] = (alarm["index"], JOURNAL.check(stream[alarm["index"]], cat, "critical", "needs_fix", alarm["text"], now))
    elif alarm is None and _J["alarm"] is not None:
        status = "accepted_by_sofer" if by == "manual" else ("fixed" if by else "open")
        JOURNAL.resolve(_J["alarm"][1], status, now)
        _J["alarm"] = None
    for dbt in doubts[_J["doubts"]:]:
        JOURNAL.check(stream[dbt["index"]], "low_confidence", "low", "needs_review",
                      "камеры не узнали букву уверенно — посмотреть глазами", now)
    _J["doubts"] = len(doubts)


def load_everything(ref_path: Path, ktav_dir: Path):
    global DB, SESSION
    if not ref_path.exists():
        raise SystemExit(f"нет файла {ref_path} — сначала запустите build_reference.py")
    stream = load_reference(ref_path)
    CFG["ktav_dir"] = ktav_dir
    DB = kc.KtavDB.load(ktav_dir)
    cursor = restore_position(stream)
    SESSION = Session(stream, cursor=cursor)
    restore_review(stream)
    counts = DB.counts()
    print(f"эталон: {stream.letter_count} букв, амуды {stream.amudim[0]}–{stream.amudim[-1]}; "
          f"база почерка: {len(DB)} образцов, букв алфавита: {len(counts)} из 27")
    missing = [l for l in kc.HEBREW_LETTERS if counts.get(l, 0) == 0]
    few = [l for l in kc.HEBREW_LETTERS if 0 < counts.get(l, 0) < 5]
    if missing:
        print("   НЕТ образцов для:", " ".join(missing), "— эти буквы проверяться не будут («проверьте глазами»)")
    if few:
        print("   мало образцов (<5):", " ".join(few))
    if cursor:
        s = stream[SESSION.cursor]
        print(f"   продолжаем с места остановки: амуд {s['amud']}, строка {s['line']}, буква «{s['letter']}»")


def restore_position(stream) -> int:
    """
    Место, на котором остановились. Позиция хранится и номером буквы, и координатами тикуна (амуд, строка,
    буква в строке): если эталон с тех пор пересобран (добавлены амуды), место находится по координатам.
    """
    try:
        st = json.loads(CFG["state_file"].read_text(encoding="utf-8"))
    except (ValueError, OSError):
        return 0
    if st.get("ref") == stream.fingerprint():
        return int(st.get("cursor", 0))
    if "amud" in st:
        i = stream.find(int(st["amud"]), int(st["line"]), int(st.get("pos", 0)))
        if i is not None and stream.letters[i] == st.get("letter", stream.letters[i]):
            print("   эталон изменился — место найдено заново по амуду и строке")
            return i
    print("   эталон изменился, а прежнее место в нём не нашлось: начните с «Перейти» (амуд и строка)")
    return 0


def restore_review(stream):
    """
    Тревога и список «проверить глазами» переживают перезапуск: иначе выключенный компьютер стирает
    то, что софер ещё не посмотрел. Номера букв годятся только для того же эталона; список — за сегодня
    (вчерашний уже лежит в журнале вчерашнего дня).
    """
    try:
        st = json.loads(CFG["state_file"].read_text(encoding="utf-8"))
    except (ValueError, OSError):
        return
    if not isinstance(st, dict) or st.get("ref") != stream.fingerprint():
        return
    today = st.get("date") == time.strftime("%Y-%m-%d")
    SESSION.restore_review(st.get("alarm"), st.get("doubts") if today else None)
    ja = st.get("journal_alarm")
    if (today and SESSION.alarm and isinstance(ja, list) and len(ja) == 2 and ja[0] == SESSION.alarm["index"]
            and isinstance(ja[1], str)):
        _J["alarm"] = (ja[0], ja[1])       # запись для магиа уже есть — вторую не заводим


def position_record() -> dict:
    s = SESSION.stream[SESSION.cursor]
    rec = {"cursor": SESSION.cursor, "amud": s["amud"], "line": s["line"], "pos": s["pos_in_line"],
           "letter": s["letter"], "ref": SESSION.stream.fingerprint(), "date": time.strftime("%Y-%m-%d"),
           "journal_alarm": list(_J["alarm"]) if _J["alarm"] else None}
    rec.update(SESSION.review_record())
    return rec


def ticker():
    """Раз в полсекунды: тревоги по таймеру (когда кадров нет) и сохранение позиции."""
    last_saved = None
    while True:
        time.sleep(0.5)
        try:
            SESSION.tick()
            journal_tick(time.time())
            rec = position_record()
            if rec != last_saved:
                # сначала во временный файл, потом подмена: при сбое питания позиция не потеряется
                tmp = CFG["state_file"].with_suffix(".tmp")
                tmp.write_text(json.dumps(rec, ensure_ascii=False), encoding="utf-8")
                os.replace(tmp, CFG["state_file"])
                last_saved = rec
        except Exception as e:  # поток не должен умирать
            print("ticker:", e)


# ----------------------------------------------------------------------------------------------
# API
# ----------------------------------------------------------------------------------------------
@app.post("/upload_frame")
def upload_frame(cam_id: str = Form("cam1"), warp: str = Form(""), file: UploadFile = File(...)):
    content = file.file.read(MAX_UPLOAD + 1)
    if len(content) > MAX_UPLOAD:
        return JSONResponse({"ok": False, "reason": "too_big"}, status_code=413)
    bgr = cv2.imdecode(np.frombuffer(content, np.uint8), cv2.IMREAD_COLOR)
    if bgr is None:
        return JSONResponse({"ok": False, "reason": "bad_image"}, status_code=400)
    cam_id = "".join(ch for ch in cam_id if ch.isalnum() or ch in "_-")[:16] or "cam1"
    if CFG["save_frames"]:
        d = APP_DIR / "captures"
        d.mkdir(exist_ok=True)
        (d / f"{cam_id}_{int(time.time() * 1000)}.jpg").write_bytes(content)
    calib = rectify.parse(warp[:2000])
    with TRACKERS_LOCK:
        tr = TRACKERS.get(cam_id)
        if tr is None:
            if len(TRACKERS) >= MAX_CAMERAS:
                return JSONResponse({"ok": False, "reason": "too_many_cameras"}, status_code=429)
            tr = TRACKERS[cam_id] = CameraTracker(cam_id, DB)
        elif WARPS.get(cam_id) != calib:          # выпрямление включили, сменили или сбросили — вид другой
            tr = TRACKERS[cam_id] = CameraTracker(cam_id, DB)
        WARPS[cam_id] = calib
    # камера под углом: распознаём и показываем на экране софера уже выпрямленный вид «строго сверху»
    return tr.process(rectify.apply(bgr, calib), SESSION)


@app.get("/api/state")
def get_state():
    snap = SESSION.snapshot()
    snap["db_size"] = len(DB)
    now = time.time()
    snap["rest"] = JOURNAL.rest_state(now, bool(snap.get("line_start")))
    snap["day"] = JOURNAL.summary(now)
    snap["portal"] = REMOTE.counts() if REMOTE.connected else PORTAL.counts()
    return snap


@app.post("/api/rest")
def rest(action: str = "done", minutes: int = 5):
    """Пауза: done — сделана, skip — пропущена, snooze — напомнить позже, quiet — выключить/включить напоминания."""
    JOURNAL.rest(action if action in ("done", "skip", "snooze", "quiet") else "done", max(1, min(120, minutes)), time.time())
    return get_state()


@app.get("/api/journal")
def journal_get():
    return JOURNAL.today()


@app.post("/api/journal")
async def journal_post(request: Request):
    body = await request.body()
    if len(body) > 20000:
        return JSONResponse({"ok": False, "reason": "too_big"}, status_code=413)
    try:
        patch = json.loads(body)
    except ValueError:
        return JSONResponse({"ok": False, "reason": "bad_json"}, status_code=400)
    JOURNAL.update(patch if isinstance(patch, dict) else {})
    return JOURNAL.today()


@app.get("/journal/today", response_class=HTMLResponse)
def journal_report():
    return JOURNAL.report_html()


# ------------------------------------------------------------------------------------------------
# Портал изделий (portal.html): помощник публикует карточки и забирает заявки покупателей
# ------------------------------------------------------------------------------------------------
async def read_json(request: Request, limit: int):
    """Тело запроса как JSON, не длиннее limit байт (лишнее не дочитывается)."""
    declared = request.headers.get("content-length", "0")
    if declared.isdigit() and int(declared) > limit:
        raise PortalError("слишком большой запрос")
    buf = bytearray()
    async for chunk in request.stream():
        buf += chunk
        if len(buf) > limit:
            raise PortalError("слишком большой запрос")
    try:
        return json.loads(bytes(buf))
    except ValueError:
        raise PortalError("это не JSON") from None


@app.get("/portal", response_class=HTMLResponse)
def portal_page():
    try:
        page = (APP_DIR / "portal.html").read_text(encoding="utf-8")
    except OSError:
        return HTMLResponse("<p>Рядом с программой нет файла portal.html.</p>", status_code=404)
    return HTMLResponse(page, headers={"Cache-Control": "no-store"})


@app.get("/api/portal")
def portal_get(key: str = ""):
    """Изделия; с ключом владельца — ещё и заявки покупателей."""
    return JSONResponse(PORTAL.view(PORTAL.is_owner(key)), headers={"Cache-Control": "no-store"})


@app.post("/api/portal/items")
async def portal_item(request: Request, key: str = ""):
    if not PORTAL.is_owner(key):
        return JSONResponse({"ok": False, "reason": "публиковать может только владелец: откройте портал по ссылке "
                                                    "с экрана софера"}, status_code=403)
    try:
        return PORTAL.save_item(await read_json(request, 2_200_000))
    except PortalError as e:
        return JSONResponse({"ok": False, "reason": str(e)}, status_code=400)


@app.delete("/api/portal/items/{item_id}")
def portal_item_remove(item_id: str, key: str = ""):
    if not PORTAL.is_owner(key):
        return JSONResponse({"ok": False, "reason": "снять изделие может только владелец: откройте портал по ссылке "
                                                    "с экрана софера"}, status_code=403)
    try:
        return dict(PORTAL.remove_item(item_id), ok=True)
    except PortalError as e:
        return JSONResponse({"ok": False, "reason": str(e)}, status_code=404)


@app.post("/api/portal/requests")
async def portal_request(request: Request):
    try:
        req = PORTAL.add_request(await read_json(request, 20_000))
    except PortalError as e:
        return JSONResponse({"ok": False, "reason": str(e)}, status_code=400)
    return {"ok": True, "id": req["id"]}


def from_own_network(request: Request) -> bool:
    """Запрос пришёл прямо из своей сети, а не через туннель или прокси из интернета."""
    if any(h in request.headers for h in ("x-forwarded-for", "forwarded", "x-real-ip", "cf-connecting-ip")):
        return False
    try:
        ip = ipaddress.ip_address(request.client.host)
    except (AttributeError, ValueError):
        return False
    return ip.is_loopback or ip.is_private


@app.get("/api/portal/owner")
def portal_owner(request: Request):
    """
    Для экрана софера: ссылка владельца и карточка свитка, который сейчас пишется.
    Ключ владельца открывает заявки покупателей, поэтому отдаётся только в своей сети: если сервер
    выставлен в интернет через туннель или облако, ключ берут из консоли или из portal/owner_key.txt.
    """
    if not from_own_network(request):
        return {"key": "", "local_only": True, "scroll": {}, "auto_summary": "", "remote": {"connected": REMOTE.connected},
                **PORTAL.counts()}
    remote = REMOTE.connected
    card = (REMOTE.scroll_item() if remote else PORTAL.scroll_item()) or {"id": "", "title": "Сефер Тора", "type": "Сефер Тора / 42 строки", "status": "magia",
                                    "klaf_batch_id": "", "dio_batch_id": "", "magia_summary": "", "price": "По запросу"}
    card.pop("photo_data", None)
    setup = JOURNAL.today()["active_setup"]
    for key in ("klaf_batch_id", "dio_batch_id"):
        card[key] = card.get(key) or setup.get(key, "")
    auto = ""
    stream = SESSION.stream
    if stream:
        amudim = list(stream.amudim)
        auto = f"Написано {amudim.index(stream[SESSION.cursor]['amud'])} из {len(amudim)} столбцов"
    return {"key": PORTAL.owner_key(), "scroll": card, "auto_summary": auto,
            **(REMOTE.counts() if remote else PORTAL.counts()), "remote": REMOTE.status()}


@app.post("/api/portal/publish")
async def portal_publish(request: Request):
    """Карточка свитка с экрана софера: на общий портал (если введён ключ софера) или в портал своей сети."""
    if not from_own_network(request):
        return JSONResponse({"ok": False, "reason": "публиковать можно только с экрана софера в своей сети"}, status_code=403)
    try:
        card = await read_json(request, 2_200_000)
        if not isinstance(card, dict):
            raise PortalError("нужен объект JSON")
        if REMOTE.connected:
            item = REMOTE.publish(card)
            return {**item, "where": "remote"}
        return {**PORTAL.save_item({**card, "source": "sofer_helper"}), "where": "local"}
    except (PortalError, RemoteError) as e:
        return JSONResponse({"ok": False, "reason": str(e)}, status_code=400)


@app.post("/api/portal/remote")
async def portal_remote(request: Request):
    """Подключить программу к общему порталу ключом софера ({"key": "…"}) или отключить ({"key": ""})."""
    if not from_own_network(request):
        return JSONResponse({"ok": False, "reason": "только с экрана софера в своей сети"}, status_code=403)
    try:
        body = await read_json(request, 4000)
        key = str((body or {}).get("key", "")).strip() if isinstance(body, dict) else ""
        if not key:
            REMOTE.disconnect()
            return REMOTE.status()
        return REMOTE.connect(key)
    except (PortalError, RemoteError) as e:
        return JSONResponse({"ok": False, "reason": str(e)}, status_code=400)


def remote_ticker():
    """Раз в минуту обновляет с общего портала число изделий и заявок для экрана софера."""
    while True:
        REMOTE.refresh()
        time.sleep(60)


@app.post("/api/step")
def step_cursor(delta: int = 1):
    SESSION.step(delta)
    return get_state()


@app.post("/api/jump")
def jump(amud: int, line: int = 1):
    ok = SESSION.jump(amud, line)
    return dict(get_state(), jumped=ok)


@app.post("/api/accept")
def accept():
    SESSION.accept_alarm()
    return get_state()


@app.post("/api/rebase")
def rebase():
    SESSION.rebase()
    return get_state()


@app.post("/api/toggle_speak")
def toggle_speak():
    with SESSION.lock:
        SESSION.speaking = not SESSION.speaking
    return get_state()


@app.get("/api/debug/{cam_id}.jpg")
def debug_image(cam_id: str):
    tr = TRACKERS.get(cam_id)
    img = tr.debug if tr is not None else None     # кадр с рамками рисуется только по запросу экрана
    if img is None:
        return Response(status_code=404)
    ok, buf = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 70])
    return Response(content=buf.tobytes(), media_type="image/jpeg", headers={"Cache-Control": "no-store"})


@app.get("/api/amudim")
def amudim():
    return {"amudim": list(getattr(SESSION.stream, "amudim", []))}


# ----------------------------------------------------------------------------------------------
# Экран софера
# ----------------------------------------------------------------------------------------------
DASHBOARD = r"""<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Суфлёр софера</title>
<style>
  :root { --bg:#14171b; --card:#1d2229; --line:#2c333d; --ink:#eef1f4; --dim:#98a2ad; --gold:#f2c94c;
          --ok:#3fb27f; --bad:#e5484d; --warn:#e9a23b; --shem:#b48cf2; }
  * { box-sizing: border-box; }
  body { margin:0; background:var(--bg); color:var(--ink); font:16px/1.45 system-ui, "Segoe UI", Roboto, sans-serif; }
  main { max-width: 860px; margin: 0 auto; padding: 14px; }
  .card { background:var(--card); border:1px solid var(--line); border-radius:14px; padding:16px; margin-bottom:12px; }
  .meta { color:var(--dim); font-size:15px; display:flex; justify-content:space-between; gap:8px; flex-wrap:wrap; }
  .heb { font-family: "SBL Hebrew", "Frank Ruehl CLM", "Times New Roman", "Noto Serif Hebrew", serif; }
  #cur { font-size: min(34vw, 190px); line-height:1.05; text-align:center; color:var(--gold); font-weight:700; }
  #curName { text-align:center; color:var(--dim); font-size:22px; margin-top:-4px; min-height:30px; }
  #ctx { direction: rtl; display:grid; grid-template-columns: 1fr auto 1fr; align-items:center; font-size: 30px; padding: 10px 0 2px; }
  #ctx > div { display:flex; overflow:hidden; white-space:nowrap; }
  #ctxDone { justify-content:flex-end; }   /* написанное: видны последние буквы, рядом с текущей */
  #ctxNext { justify-content:flex-start; } /* предстоящее: видны ближайшие буквы */
  #ctx span { flex:none; padding: 0 1px; color:#5d6772; border-bottom:3px solid transparent; }
  #ctx span.todo { color:var(--ink); }
  #ctx span.cur { color:#14171b; background:var(--gold); border-radius:6px; padding:0 6px; }
  #ctx span.shem { border-bottom-color: var(--shem); }
  #ctx span.doubt { color: var(--warn); }
  #ctx span.manual { text-decoration: underline dotted; }
  #ctx span.gap { width: 14px; }
  #ctx span.nl { color:var(--dim); font-size:18px; padding:0 6px; }
  #hints { display:flex; gap:8px; justify-content:center; flex-wrap:wrap; min-height: 34px; margin-top:8px; }
  .chip { border-radius:999px; padding:4px 12px; font-size:15px; border:1px solid var(--line); color:var(--dim); }
  .chip.shem { color:#14171b; background:var(--shem); border-color:var(--shem); font-weight:600; }
  .chip.mark { color:#14171b; background:var(--gold); border-color:var(--gold); font-weight:600; }
  .chip.brk { color:#14171b; background:#7fb7f5; border-color:#7fb7f5; font-weight:600; }
  #alarm { display:none; background:var(--bad); color:#fff; border-radius:14px; padding:16px; margin-bottom:12px;
           font-size:22px; font-weight:700; }
  #alarm button { margin-top:12px; background:#fff; color:#8c1d21; }
  .btns { display:flex; gap:10px; flex-wrap:wrap; justify-content:center; }
  button { font:inherit; font-size:17px; padding:12px 18px; border:0; border-radius:10px; cursor:pointer;
           background:#3b82c4; color:#fff; min-height:48px; }
  button.sec { background:#39424d; }
  button:focus-visible, input:focus-visible, select:focus-visible { outline:3px solid var(--gold); outline-offset:2px; }
  input, select { font:inherit; font-size:17px; padding:10px; border-radius:10px; border:1px solid var(--line);
                  background:#12161a; color:var(--ink); width:92px; min-height:48px; }
  select { width:auto; }
  .row { display:flex; gap:10px; align-items:center; flex-wrap:wrap; justify-content:center; margin-top:12px; }
  .cams { display:grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap:12px; }
  .cam img { width:100%; border-radius:8px; background:#0c0f12; display:block; min-height:90px; }
  .cam .st { font-size:15px; margin-top:6px; color:var(--dim); min-height: 44px; }
  .dot { display:inline-block; width:10px; height:10px; border-radius:50%; background:#5d6772; margin-right:6px; }
  .dot.on { background:var(--ok); }
  .cam .light { font-size:14px; margin-top:2px; color:var(--ok); }
  .cam .light.bad { color:var(--warn); }
  h2 { font-size:15px; font-weight:600; color:var(--dim); margin:0 0 8px; text-transform:uppercase; letter-spacing:.04em; }
  ul { margin:0; padding-left:18px; color:var(--dim); font-size:15px; }
  li.w { color:var(--warn); }
  #sound { position:fixed; inset:0; background:rgba(10,12,15,.93); display:flex; align-items:center; justify-content:center; z-index:9; }
  #sound button { font-size:24px; padding:22px 30px; }
</style>
</head>
<body>
<div id="sound"><button onclick="enableSound()">Начать (включить голос)</button></div>
<main>
  <div id="alarm"><div id="alarmText"></div>
    <button onclick="post('/api/accept')">Посмотрел — принять и дальше</button></div>

  <div class="card">
    <div class="meta"><span id="meta">Загрузка…</span><span id="word" class="heb" dir="rtl"></span></div>
    <div id="cur" class="heb">—</div>
    <div id="curName" class="heb"></div>
    <div id="ctx" class="heb"><div id="ctxDone"></div><div id="ctxCur"></div><div id="ctxNext"></div></div>
    <div id="hints"></div>
  </div>

  <div class="card">
    <div class="btns">
      <button class="sec" onclick="post('/api/step?delta=-1')">← Назад</button>
      <button onclick="post('/api/step?delta=1')">Дальше вручную →</button>
      <button class="sec" id="speakBtn" onclick="post('/api/toggle_speak')">Голос: вкл</button>
      <button class="sec" onclick="post('/api/rebase')">Переснять базовый кадр</button>
    </div>
    <div class="row">
      <label>Амуд <input id="jAmud" type="number" inputmode="numeric"></label>
      <label>строка <input id="jLine" type="number" inputmode="numeric" value="1" min="1" max="42"></label>
      <button class="sec" onclick="jump()">Перейти</button>
      <label>Голос
        <select id="voiceLang" onchange="localStorage.setItem('voiceLang', this.value)">
          <option value="he">иврит</option><option value="ru">русский</option>
        </select></label>
    </div>
  </div>

  <div class="card"><h2>Камеры</h2><div class="cams" id="cams"><div class="meta">Откройте на телефонах страницу /cam</div></div></div>
  <div class="card"><h2>Проверить глазами</h2><ul id="doubts"><li>пока нет</li></ul></div>
  <div class="card"><h2>Журнал</h2><ul id="log"></ul></div>
  <div class="card" id="restCard" style="display:none; border-color:var(--warn)">
    <h2>Пора сделать паузу</h2>
    <div class="meta" id="restText"></div>
    <ul id="restEx"></ul>
    <button onclick="post('/api/rest?action=done&minutes=5')">Пауза сделана</button>
    <button class="sec" onclick="post('/api/rest?action=snooze&minutes=10')">Отложить на 10 минут</button>
    <button class="sec" onclick="post('/api/rest?action=skip')">Пропустить</button>
  </div>
  <div class="card day">
    <h2>День</h2>
    <div class="meta" id="dayMeta"></div>
    <p><a href="/check" target="_blank" style="color:var(--gold)">Проверка по фото (мезуза, амуд)</a> ·
       <a href="/journal/today" target="_blank" style="color:var(--gold)">Отчёт за день</a> ·
       <button class="sec" id="quietBtn" onclick="post('/api/rest?action=quiet')">Напоминания о паузе: вкл</button></p>
    <details ontoggle="if (this.open) loadDay()"><summary>Записи софера</summary>
      <style>.day input, .day textarea, .day select { width:100%; margin:4px 0 10px; padding:8px; background:var(--bg); color:var(--ink);
        border:1px solid var(--line); border-radius:8px; font:inherit; } .day label { color:var(--dim); font-size:14px; }</style>
      <label>Заметка дня<textarea id="dNote" rows="2"></textarea></label>
      <label>План на завтра<textarea id="dPlan" rows="2"></textarea></label>
      <label>Партия клафа<input id="dKlaf"></label><label>Партия дьо<input id="dDio"></label>
      <label>Перо<input id="dPen"></label><label>Чернильница<input id="dInk"></label>
      <label>Освещение<input id="dLight"></label><label>Как ведут себя чернила<input id="dInkB"></label>
      <label>Уход за инструментом: что сделано<input id="dToolAct" placeholder="например: подточил перо"></label>
      <label>Примечание об инструменте<input id="dToolNote"></label>
      <label>Учёба: книга<input id="dStudyBook"></label><label>Раздел<input id="dStudySec"></label>
      <label>Минут<input id="dStudyMin" type="number" inputmode="numeric"></label>
      <label>Вывод дня<input id="dStudyTake"></label><label>Буквы, к которым относится<input id="dStudyLetters" class="heb"></label>
      <button onclick="saveDay()">Сохранить</button> <span class="meta" id="daySaved"></span>
    </details>
  </div>
  <div class="card day">
    <h2>Портал изделий</h2>
    <div class="meta" id="portalMeta"></div>
    <p><a id="portalOwnerLink" href="/portal" target="_blank" style="color:var(--gold)">Открыть портал (владелец)</a> ·
       <a id="portalBuyerLink" href="/portal" target="_blank" style="color:var(--gold)">как видит покупатель</a></p>
    <details id="remoteBox" ontoggle="if (this.open) loadPortal()"><summary>Общий портал соферов</summary>
      <div class="meta" id="remoteState">Не подключено: карточки публикуются в портал вашей сети.</div>
      <label>Ключ софера (или ссылка-приглашение от администратора портала)<input id="remoteKey" autocomplete="off"></label>
      <button onclick="remoteConnect()">Подключить</button>
      <button class="sec" onclick="remoteDisconnect()">Отключить</button> <span class="meta" id="remoteSaved"></span>
    </details>
    <details ontoggle="if (this.open) loadPortal()"><summary>Карточка этого свитка</summary>
      <label>Название<input id="pTitle"></label>
      <label>Тип<input id="pType"></label>
      <label>Партия клафа<input id="pKlaf"></label><label>Партия дьо<input id="pDio"></label>
      <label>Цена или условия<input id="pPrice"></label>
      <label>Статус<select id="pStatus"><option value="magia">На проверке מגיה</option>
        <option value="ready">Готово к продаже</option><option value="reserved">Зарезервировано</option><option value="sold">Передано / Продано</option></select></label>
      <label>Сводка для покупателя<textarea id="pSummary" rows="2"></textarea></label>
      <button class="sec" onclick="fillProgress()">Подставить ход письма</button>
      <div class="meta">На портал уйдёт только то, что в этих полях. Журнал дня, заметки и записи для магиа остаются у вас.</div>
      <button onclick="publishScroll()">Опубликовать на портале</button> <span class="meta" id="portalSaved"></span>
    </details>
  </div>
</main>
<script>
let lastSay = -1, soundOn = false, tick = 0;
const $ = id => document.getElementById(id);
$('voiceLang').value = localStorage.getItem('voiceLang') || 'he';

function hebVoice() { return speechSynthesis.getVoices().find(v => /^(he|iw)/i.test(v.lang)); }
function enableSound() {
  soundOn = true; $('sound').style.display = 'none';
  if ('speechSynthesis' in window) { speechSynthesis.getVoices(); speechSynthesis.speak(new SpeechSynthesisUtterance(' ')); }
  lastSay = -1; poll();
}
let speakTimer = null;
function speakAll(items) {
  if (!('speechSynthesis' in window)) return;
  speechSynthesis.cancel();                     // недоговорённое про прошлую букву уже не нужно
  clearTimeout(speakTimer);
  speakTimer = setTimeout(() => {               // пауза: сразу после cancel() Chrome иногда глотает первую фразу
    const useHe = $('voiceLang').value === 'he' && hebVoice();
    for (const it of items) {
      const he = useHe && it.he;
      const u = new SpeechSynthesisUtterance(he ? it.he : it.ru);
      u.lang = he ? 'he-IL' : 'ru-RU';
      if (he) u.voice = hebVoice();
      u.rate = 0.9;
      speechSynthesis.speak(u);
    }
  }, 60);
}
if ('speechSynthesis' in window) speechSynthesis.onvoiceschanged = () => {};   // на iOS голоса подгружаются не сразу
async function post(url) { await fetch(url, {method:'POST'}); poll(); }
function jump() { post(`/api/jump?amud=${$('jAmud').value}&line=${$('jLine').value || 1}`); }

let restShown = false;
function renderDay(d) {
  const r = d.rest, day = d.day;
  if (d.portal) $('portalMeta').textContent = (d.portal.remote ? 'Общий портал' : 'Портал вашей сети')
      + `: изделий ${d.portal.items} · заявок покупателей ${d.portal.requests}`
      + (d.portal.last_request ? ` (последняя ${d.portal.last_request})` : '')
      + (d.portal.error ? ` · ${d.portal.error}` : '');
  if (day) $('dayMeta').textContent = `Сегодня: письмо ${day.minutes} мин, букв ${day.letters}, открытых записей для магиа ${day.checks}`
      + (r ? ` · без паузы ${r.minutes} мин` : '');
  if (!r) return;
  $('quietBtn').textContent = 'Напоминания о паузе: ' + (r.quiet ? 'выкл' : 'вкл');
  $('restCard').style.display = r.due ? '' : 'none';
  if (r.due && !restShown) {
    $('restText').textContent = `Вы пишете ${r.minutes} мин без паузы. Строка закончена — удобный момент.`;
    $('restEx').innerHTML = r.exercises.map(x => `<li>${x.text}</li>`).join('');
    if (soundOn && d.speaking) speakAll((d.say || []).concat([{he: null, ru: 'Строка закончена. Пора сделать паузу.'}]));
  }
  restShown = r.due;
}
const DAY_FIELDS = {dNote: ['sofer_summary', 'daily_note'], dPlan: ['sofer_summary', 'next_day_plan'],
  dKlaf: ['active_setup', 'klaf_batch_id'], dDio: ['active_setup', 'dio_batch_id'], dPen: ['active_setup', 'pen_id'],
  dInk: ['active_setup', 'inkwell_id']};
async function loadDay() {
  const d = await (await fetch('/api/journal')).json();
  for (const [id, [a, b]] of Object.entries(DAY_FIELDS)) $(id).value = (d[a] || {})[b] || '';
  const env = (d.writing_sessions.slice(-1)[0] || {}).environment || {};
  $('dLight').value = env.lighting || ''; $('dInkB').value = env.ink_behavior || '';
}
let portalInfo = null;
async function loadPortal() {
  portalInfo = await (await fetch('/api/portal/owner')).json();
  if (portalInfo.local_only) {
    $('portalSaved').textContent = 'Публиковать можно только с экрана софера в своей сети.';
    return;
  }
  const c = portalInfo.scroll;
  $('pTitle').value = c.title || ''; $('pType').value = c.type || ''; $('pKlaf').value = c.klaf_batch_id || '';
  $('pDio').value = c.dio_batch_id || ''; $('pPrice').value = c.price || ''; $('pStatus').value = c.status || 'magia';
  $('pSummary').value = c.magia_summary || portalInfo.auto_summary || '';
  showRemote(portalInfo.remote);
}
function showRemote(rm) {
  rm = rm || {};
  if (rm.connected) {
    $('remoteState').textContent = `Подключено к общему порталу${rm.name ? ' как «' + rm.name + '»' : ''}. `
      + 'Карточки публикуются туда, заявки покупателей — там же.' + (rm.error ? ' Сейчас: ' + rm.error : '');
    if (rm.owner_link) $('portalOwnerLink').href = rm.owner_link;
    if (rm.page) $('portalBuyerLink').href = rm.page;
  } else {
    $('remoteState').textContent = 'Не подключено: карточки публикуются в портал вашей сети.';
    if (portalInfo && portalInfo.key) $('portalOwnerLink').href = '/portal?key=' + encodeURIComponent(portalInfo.key);
    $('portalBuyerLink').href = '/portal';
  }
}
async function remoteSet(key) {
  $('remoteSaved').textContent = '…';
  const r = await fetch('/api/portal/remote', {method: 'POST', headers: {'Content-Type': 'application/json'},
                                                body: JSON.stringify({key})});
  const d = await r.json().catch(() => ({}));
  $('remoteSaved').textContent = r.ok ? (d.connected ? 'подключено' : 'отключено') : 'не вышло: ' + (d.reason || r.status);
  if (r.ok) { $('remoteKey').value = ''; portalInfo = null; await loadPortal(); poll(); }
}
function remoteConnect() { remoteSet($('remoteKey').value.trim()); }
function remoteDisconnect() { remoteSet(''); }
function fillProgress() { if (portalInfo && portalInfo.auto_summary) $('pSummary').value = portalInfo.auto_summary; }
async function publishScroll() {
  if (!portalInfo) await loadPortal();
  const v = id => $(id).value.trim();
  const body = {id: portalInfo.scroll.id || '', source: 'sofer_helper', title: v('pTitle'), type: v('pType'),
                klaf_batch_id: v('pKlaf'), dio_batch_id: v('pDio'), price: v('pPrice'), status: $('pStatus').value,
                magia_summary: v('pSummary')};
  const r = await fetch('/api/portal/publish',
                        {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
  const d = await r.json().catch(() => ({}));
  $('portalSaved').textContent = r.ok ? (d.where === 'remote' ? 'опубликовано на общем портале в ' : 'опубликовано в ')
                                        + new Date().toLocaleTimeString()
                                      : 'не опубликовано: ' + (d.reason || r.status);
  if (r.ok) portalInfo.scroll.id = d.id;
}
async function saveDay() {
  const v = id => $(id).value.trim();
  const patch = {daily_note: v('dNote'), next_day_plan: v('dPlan'), klaf_batch_id: v('dKlaf'), dio_batch_id: v('dDio'),
                 pen_id: v('dPen'), inkwell_id: v('dInk'), lighting: v('dLight'), ink_behavior: v('dInkB')};
  if (v('dToolAct') || v('dToolNote')) patch.tool = {tool_id: v('dPen'), action: v('dToolAct'), note: v('dToolNote')};
  if (v('dStudySec') || v('dStudyTake')) patch.study = {book_id: v('dStudyBook'), section: v('dStudySec'),
      duration_min: v('dStudyMin'), takeaway: v('dStudyTake'), linked_letters: v('dStudyLetters')};
  const r = await fetch('/api/journal', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(patch)});
  ['dToolAct', 'dToolNote', 'dStudySec', 'dStudyTake', 'dStudyMin', 'dStudyLetters'].forEach(id => $(id).value = '');
  $('daySaved').textContent = r.ok ? 'сохранено в ' + new Date().toLocaleTimeString() : 'не сохранилось';
}
function render(d) {
  if (!d.total) { $('meta').textContent = 'Нет эталона: запустите build_reference.py'; return; }
  $('meta').textContent = `Амуд ${d.amud} · строка ${d.line} · знак ${d.index + 1} из ${d.total}`;
  $('word').textContent = d.word;
  $('cur').textContent = d.current_letter;
  $('curName').textContent = d.current_name;
  if (!$('jAmud').value) $('jAmud').value = d.amud;

  for (const id of ['ctxDone', 'ctxCur', 'ctxNext']) $(id).textContent = '';
  d.context.forEach((c, i) => {
    const box = $(c.cur ? 'ctxCur' : (c.done ? 'ctxDone' : 'ctxNext'));
    const sep = c.cur ? $('ctxDone') : box;          // разделитель перед текущей буквой — в «написанном»
    if (i > 0 && c.nl) { const n = document.createElement('span'); n.className = 'nl'; n.textContent = '⏎'; sep.appendChild(n); }
    else if (i > 0 && c.ws) { const g = document.createElement('span'); g.className = 'gap'; sep.appendChild(g); }
    const s = document.createElement('span');
    s.textContent = c.l;
    s.className = (c.cur ? 'cur' : (c.done ? '' : 'todo')) + (c.shem ? ' shem' : '')
                + (c.by === 'doubt' ? ' doubt' : '') + (c.by === 'manual' ? ' manual' : '');
    box.appendChild(s);
  });

  const hints = $('hints'); hints.textContent = '';
  const chip = (t, cls) => { const e = document.createElement('span'); e.className = 'chip ' + (cls || ''); e.textContent = t; hints.appendChild(e); };
  if (d.break_before === 'petucha') chip('перед этой буквой — פ (открытая глава)', 'brk');
  if (d.break_before === 'setuma') chip('перед этой буквой — ס (закрытая глава)', 'brk');
  if (d.line_start && !d.break_before) chip('новая строка');
  // всё, что суфлёр говорит голосом об этой букве, видно и на экране: звук может быть выключен
  if (d.shem) chip(d.shem_kind === 2 ? 'сафек кодеш — ספק קודש' : d.shem_kind === 3 ? 'сафек лехумра — ספק לחומרא' : 'Имя — לשם קדושת השם', 'shem');
  if (d.large) chip('большая буква', 'mark');
  if (d.small) chip('малая буква', 'mark');
  if (d.dotted) chip('точка над буквой', 'mark');
  if (d.ktia) chip('вав кти́а — разорванная', 'mark');
  if (d.alert) chip(d.alert, 'mark');
  if (d.next_letter) chip('потом: ' + d.next_letter);

  $('alarm').style.display = d.alarm ? 'block' : 'none';
  if (d.alarm) $('alarmText').textContent = d.alarm.text;
  $('speakBtn').textContent = 'Голос: ' + (d.speaking ? 'вкл' : 'выкл');

  const cams = Object.entries(d.cams);
  if (cams.length) {
    const box = $('cams');
    if (box.dataset.ids !== cams.map(c => c[0]).join()) {
      box.dataset.ids = cams.map(c => c[0]).join(); box.textContent = '';
      for (const [id] of cams) {
        const el = document.createElement('div'); el.className = 'cam';
        el.innerHTML = `<img id="img_${id}" alt="кадр камеры ${id}"><div class="st" id="st_${id}"></div>`;
        box.appendChild(el);
      }
    }
    for (const [id, c] of cams) {
      $('st_' + id).innerHTML = `<span class="dot ${c.alive ? 'on' : ''}"></span>`;
      $('st_' + id).append(`${id}: ${c.alive ? c.status : 'нет кадров'}`);
      if (c.alive && c.light) {                    // свет на пергаменте: равномерность, тени, блики (не люксы)
        const l = document.createElement('div');
        l.className = 'light' + (c.light.ok === true ? '' : ' bad');
        l.textContent = 'Свет: ' + c.light.text;
        $('st_' + id).append(l);
      }
      if (tick % 3 === 0) $('img_' + id).src = `/api/debug/${id}.jpg?t=${Date.now()}`;
    }
  }
  const fill = (id, items, empty) => {
    const ul = $(id); ul.textContent = '';
    if (!items.length && empty) { const li = document.createElement('li'); li.textContent = empty; ul.appendChild(li); }
    for (const [t, cls] of items) { const li = document.createElement('li'); li.textContent = t; if (cls) li.className = cls; ul.appendChild(li); }
  };
  fill('doubts', d.doubts.slice().reverse().map(x => [`${x.t} — «${x.letter}» в слове ${x.word}, амуд ${x.amud}, строка ${x.line}`, 'w']), 'пока нет');
  fill('log', d.log.map(x => [`${x.t}  ${x.text}`, x.text.startsWith('ТРЕВОГА') ? 'w' : '']));

  if (soundOn && d.say_seq !== lastSay) { lastSay = d.say_seq; if (d.speaking) speakAll(d.say); }
  renderDay(d);
}
async function poll() {
  try { const r = await fetch('/api/state'); render(await r.json()); tick++; }
  catch (e) { $('meta').textContent = 'Нет связи с сервером'; }
}
document.addEventListener('keydown', e => {
  // в полях ввода, заметках и списках клавиши печатают текст, а не двигают письмо
  const tg = e.target;
  if (tg && (['INPUT', 'TEXTAREA', 'SELECT'].includes(tg.tagName) || tg.isContentEditable)) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); post($('alarm').style.display === 'block' ? '/api/accept' : '/api/step?delta=1'); }
  if (e.key === 'Backspace') { e.preventDefault(); post('/api/step?delta=-1'); }
});
setInterval(poll, 400); poll();
fetch('/api/portal/owner').then(r => r.json())
  .then(d => { portalInfo = d.local_only ? null : d; if (!d.local_only) showRemote(d.remote); }).catch(() => {});
</script>
</body>
</html>
"""


# ----------------------------------------------------------------------------------------------
# Страница телефона-камеры
# ----------------------------------------------------------------------------------------------
CAM_PAGE = r"""<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Камера софера</title>
<style>
  body { font:17px/1.4 system-ui, sans-serif; background:#101214; color:#eef1f4; text-align:center; margin:0; padding:14px; }
  select, button, input { font:inherit; padding:12px 16px; margin:6px; border-radius:10px; border:0; min-height:48px; }
  select { max-width:100%; }
  input[type=number] { width:110px; }
  button { background:#3b82c4; color:#fff; }
  button.sec { background:#2a3138; }
  button:disabled { opacity:.45; }
  .slot { border:1px solid #2a3138; border-radius:14px; padding:10px; margin:12px auto; max-width:900px; }
  .view { position:relative; overflow:hidden; border-radius:10px; background:#000; display:flex; align-items:center; justify-content:center; }
  video { max-width:100%; display:block; transition:transform .2s; cursor:crosshair; }
  .mark { position:absolute; width:34px; height:34px; margin:-17px 0 0 -17px; border:3px solid #f5c542; border-radius:50%;
          pointer-events:none; display:none; box-shadow:0 0 0 2px #0008; }
  .info { margin:8px 0; min-height:26px; color:#c9d1d9; }
  .focus { margin:4px 0; color:#c9d1d9; font-size:15px; }
  .prog { margin-top:10px; display:none; }
  .prog img { max-width:100%; border-radius:10px; background:#fff; display:block; margin:6px auto 0; }
  .hint { color:#98a2ad; font-size:15px; max-width:900px; margin:8px auto; }
  label { white-space:nowrap; }
  #calib { position:fixed; inset:0; background:#000d; display:none; flex-direction:column; align-items:center; z-index:9; overflow:auto; padding:10px; }
  #calib canvas { max-width:96vw; max-height:68vh; cursor:crosshair; border-radius:8px; }
</style>
</head>
<body>
  <h3>Камера для проверки письма</h3>
  <div id="slots"></div>
  <button class="sec" id="addBtn">+ Ещё камера на этом устройстве</button>
  <p class="hint"><b>Поворот.</b> Камера смотрит на свиток со стороны софера (строки вверх ногами) — «Поворот 180°»:
     в окне видео текст должен читаться нормально.</p>
  <p class="hint"><b>Фокус.</b> Коснитесь видео там, где сейчас будете писать: камера наведёт резкость туда и
     зафиксирует её, чтобы не «искать» при каждом движении руки. Пергамент плоский — резкости хватит на все строки в кадре.</p>
  <p class="hint"><b>Камера под углом.</b> «Выпрямить кадр»: положите на пергамент банковскую карту (или лист известного
     размера) длинной стороной вдоль строк и отметьте на снимке её четыре угла. Программа будет видеть и показывать
     текст как строго сверху. Карту потом уберите.</p>
  <p class="hint">Нажмите «Старт», когда рука убрана из кадра: первый кадр становится базовым. Две камеры на одном
     компьютере — запустите обе здесь и не сворачивайте это окно: свёрнутое окно браузер притормаживает.</p>

  <div id="calib">
    <div style="max-width:900px">
      <b>Выпрямление кадра</b> — коснитесь четырёх углов карты (листа) на снимке. Отмечено: <span id="cN">0</span> из 4.
    </div>
    <canvas id="cCanvas"></canvas>
    <div>
      <select id="cPreset">
        <option value="85.6x54">Банковская карта 85,6 × 54 мм</option>
        <option value="148x105">Лист A6 148 × 105 мм</option>
        <option value="210x148">Лист A5 210 × 148 мм</option>
        <option value="297x210">Лист A4 297 × 210 мм</option>
        <option value="">Свой размер (линейкой)</option>
      </select>
      <label>вдоль строк <input id="cW" type="number" step="0.1" min="5" value="85.6"> мм</label>
      <label>поперёк <input id="cH" type="number" step="0.1" min="5" value="54"> мм</label>
    </div>
    <div>
      <button id="cOk" disabled>Готово</button>
      <button class="sec" id="cAgain">Заново</button>
      <button class="sec" id="cCancel">Отмена</button>
    </div>
  </div>
<script>
const ROLES = [['cam1', 'Камера 1 (угол A)'], ['cam2', 'Камера 2 (угол B)'], ['cam3', 'Камера 3 (запасная)']];
const ROTS = [[0, 'Без поворота'], [180, 'Поворот 180° (вверх ногами)'], [90, 'Поворот 90° по часовой'], [270, 'Поворот 90° против часовой']];
const store = {
  get: (k, d) => { try { return localStorage.getItem('cam_' + k) ?? d; } catch (e) { return d; } },
  set: (k, v) => { try { if (v === null) localStorage.removeItem('cam_' + k); else localStorage.setItem('cam_' + k, v); } catch (e) {} },
};
const slots = [];

function opts(list, value) {
  return list.map(([v, t]) => `<option value="${v}"${String(v) === String(value) ? ' selected' : ''}>${t}</option>`).join('');
}

function addSlot() {
  const n = slots.length;
  if (n >= ROLES.length) return;
  const role = store.get('role' + n, ROLES[n][0]);
  const el = document.createElement('div');
  el.className = 'slot';
  el.innerHTML = `
    <select class="role" aria-label="Какая это камера">${opts(ROLES, role)}</select>
    <select class="dev" aria-label="Устройство"><option value="">Камера: автоматически (задняя)</option></select>
    <select class="rot" aria-label="Поворот кадра"></select>
    <button class="start">Старт</button> <button class="sec stop" style="display:none">Стоп</button>
    <div>
      <button class="sec warpBtn">Выпрямить кадр</button>
      <button class="sec unwarpBtn" style="display:none">Сбросить выпрямление</button>
      <button class="sec focusAuto" style="display:none">Фокус: снова авто</button>
    </div>
    <div class="zoomRow" style="display:none"><label>Приближение <input class="zoom" type="range" step="0.1"></label></div>
    <div class="fdRow" style="display:none"><label>Резкость вручную <input class="fd" type="range"></label></div>
    <div class="focus"></div>
    <div class="info">Остановлено</div>
    <div class="view"><video autoplay playsinline muted></video><div class="mark"></div></div>
    <div class="prog"><span class="focus">Так видит программа (выпрямленный кадр):</span><img alt=""></div>`;
  document.getElementById('slots').appendChild(el);
  const s = { el, n, stream: null, track: null, timer: null, progTimer: null, busy: false, cvs: document.createElement('canvas'),
              $: c => el.querySelector(c), video: el.querySelector('video') };
  s.$('.start').onclick = () => start(s);
  s.$('.stop').onclick = () => stop(s, 'Остановлено');
  s.$('.role').onchange = () => { store.set('role' + n, s.$('.role').value); loadPrefs(s); };
  s.$('.dev').onchange = () => { store.set('dev_' + s.$('.role').value, s.$('.dev').value); if (s.stream) start(s); };
  s.$('.rot').onchange = () => {
    store.set('rot_' + s.$('.role').value, s.$('.rot').value);
    setWarp(s, null);                       // отметки углов сделаны для старого поворота
    showRot(s);
  };
  s.$('.warpBtn').onclick = () => openCalib(s);
  s.$('.unwarpBtn').onclick = () => setWarp(s, null);
  s.$('.focusAuto').onclick = () => focusAuto(s);
  s.video.addEventListener('click', e => focusAt(s, e));
  slots.push(s);
  loadPrefs(s);
  fillDevices();
  document.getElementById('addBtn').style.display = slots.length >= ROLES.length ? 'none' : '';
}

const role = s => s.$('.role').value;
function loadPrefs(s) {
  s.$('.rot').innerHTML = opts(ROTS, store.get('rot_' + role(s), '0'));
  s.wantDev = store.get('dev_' + role(s), '');
  if ([...s.$('.dev').options].some(o => o.value === s.wantDev)) s.$('.dev').value = s.wantDev;
  s.warp = store.get('warp_' + role(s), '');
  showWarp(s);
  showRot(s);
}

function rot(s) { return Number(s.$('.rot').value) || 0; }
function showRot(s) {
  const r = rot(s);
  s.video.style.transform = r ? `rotate(${r}deg)` + (r % 180 ? ' scale(0.56)' : '') : '';
  s.$('.mark').style.display = 'none';
}

// --- выпрямление ---------------------------------------------------------------------------------
function setWarp(s, w) {
  s.warp = w || '';
  store.set('warp_' + role(s), w || null);
  showWarp(s);
}
function showWarp(s) {
  s.$('.unwarpBtn').style.display = s.warp ? '' : 'none';
  s.$('.warpBtn').textContent = s.warp ? 'Выпрямить заново' : 'Выпрямить кадр';
}

let calibSlot = null, calibPts = [];
const cv = document.getElementById('cCanvas'), cctx = cv.getContext('2d');
let calibShot = null;
function openCalib(s) {
  if (!s.video.videoWidth) { s.$('.info').textContent = 'Сначала «Старт»: нужен снимок с камеры.'; return; }
  calibSlot = s; calibPts = [];
  calibShot = drawFrame(s, document.createElement('canvas'));
  cv.width = calibShot.width; cv.height = calibShot.height;
  drawCalib();
  document.getElementById('calib').style.display = 'flex';
}
function drawCalib() {
  cctx.drawImage(calibShot, 0, 0);
  const r = Math.max(8, cv.width / 120);
  cctx.lineWidth = r / 2.5; cctx.strokeStyle = '#f5c542'; cctx.fillStyle = '#f5c54288';
  if (calibPts.length > 1) {
    cctx.beginPath(); calibPts.forEach(([x, y], i) => i ? cctx.lineTo(x, y) : cctx.moveTo(x, y));
    if (calibPts.length === 4) cctx.closePath();
    cctx.stroke();
  }
  for (const [x, y] of calibPts) { cctx.beginPath(); cctx.arc(x, y, r, 0, 7); cctx.fill(); cctx.stroke(); }
  document.getElementById('cN').textContent = calibPts.length;
  document.getElementById('cOk').disabled = calibPts.length !== 4;
}
cv.addEventListener('click', e => {
  if (calibPts.length >= 4) return;
  const b = cv.getBoundingClientRect();
  calibPts.push([(e.clientX - b.left) * cv.width / b.width, (e.clientY - b.top) * cv.height / b.height]);
  drawCalib();
});
document.getElementById('cPreset').onchange = e => {
  const [w, h] = e.target.value.split('x');
  if (w) { document.getElementById('cW').value = w; document.getElementById('cH').value = h; }
};
document.getElementById('cAgain').onclick = () => { calibPts = []; drawCalib(); };
document.getElementById('cCancel').onclick = () => { document.getElementById('calib').style.display = 'none'; };
document.getElementById('cOk').onclick = () => {
  const w = Number(document.getElementById('cW').value), h = Number(document.getElementById('cH').value);
  if (!(w >= 5 && h >= 5)) { alert('Введите размеры в миллиметрах'); return; }
  const pts = calibPts.map(([x, y]) => [+(x / cv.width).toFixed(5), +(y / cv.height).toFixed(5)]);
  setWarp(calibSlot, JSON.stringify({ pts, w_mm: w, h_mm: h }));
  document.getElementById('calib').style.display = 'none';
  calibSlot.$('.info').textContent = 'Выпрямление сохранено: базовый кадр будет снят заново. Уберите карту из кадра.';
};

// --- фокус ---------------------------------------------------------------------------------------
function focusMsg(s, t) { s.$('.focus').textContent = t; }
function focusCaps(s) {
  const caps = s.track && s.track.getCapabilities ? s.track.getCapabilities() : {};
  const sup = navigator.mediaDevices.getSupportedConstraints ? navigator.mediaDevices.getSupportedConstraints() : {};
  return { modes: caps.focusMode || [], dist: caps.focusDistance, poi: !!sup.pointsOfInterest };
}
async function lockFocus(s, distance) {
  const c = focusCaps(s);
  if (!c.modes.includes('manual') || !c.dist) return false;
  const st = s.track.getSettings();
  const d = distance ?? st.focusDistance;
  if (d === undefined) return false;
  await s.track.applyConstraints({ advanced: [{ focusMode: 'manual', focusDistance: d }] });
  store.set('fd_' + role(s), String(d));
  s.$('.fd').value = d;
  return true;
}
async function focusAt(s, e) {
  if (!s.track) return;
  const b = s.video.getBoundingClientRect();
  let u = (e.clientX - b.left) / b.width, v = (e.clientY - b.top) / b.height;
  const m = s.$('.mark'), vb = s.$('.view').getBoundingClientRect();
  m.style.left = (e.clientX - vb.left) + 'px'; m.style.top = (e.clientY - vb.top) + 'px'; m.style.display = 'block';
  // точка в координатах самой камеры (видео на экране повёрнуто)
  const r = rot(s);
  const [x, y] = r === 180 ? [1 - u, 1 - v] : r === 90 ? [v, 1 - u] : r === 270 ? [1 - v, u] : [u, v];
  const c = focusCaps(s);
  try {
    if (c.poi && (c.modes.includes('single-shot') || c.modes.includes('continuous'))) {
      focusMsg(s, 'Навожу резкость на отмеченное место…');
      await s.track.applyConstraints({ advanced: [{ pointsOfInterest: [{ x, y }],
        focusMode: c.modes.includes('single-shot') ? 'single-shot' : 'continuous' }] });
      await new Promise(res => setTimeout(res, 1500));
      focusMsg(s, await lockFocus(s) ? 'Резкость наведена на отмеченное место и зафиксирована.'
                                     : 'Резкость наведена на отмеченное место.');
    } else if (c.dist && c.modes.includes('manual')) {
      await lockFocus(s);
      focusMsg(s, 'Фокус зафиксирован. Эта камера не наводится по касанию — подправьте ползунком «Резкость вручную», глядя на отмеченное место.');
    } else {
      focusMsg(s, 'Эта камера не даёт браузеру управлять фокусом. Зафиксируйте фокус в программе камеры ' +
                  '(у Logitech — Logi Tune или G HUB) или выберите камеру с ручной фокусировкой.');
    }
    s.$('.focusAuto').style.display = c.modes.includes('continuous') ? '' : 'none';
  } catch (err) { focusMsg(s, 'Камера не приняла настройку фокуса: ' + err.message); }
}
async function focusAuto(s) {
  store.set('fd_' + role(s), null);
  try { await s.track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }); } catch (e) {}
  s.$('.mark').style.display = 'none';
  s.$('.focusAuto').style.display = 'none';
  focusMsg(s, 'Фокус снова автоматический.');
}
async function setupFocus(s) {
  const c = focusCaps(s);
  if (c.dist && c.modes.includes('manual')) {
    const f = s.$('.fd'); f.min = c.dist.min; f.max = c.dist.max; f.step = c.dist.step || (c.dist.max - c.dist.min) / 100;
    f.value = s.track.getSettings().focusDistance ?? c.dist.min;
    f.oninput = () => lockFocus(s, Number(f.value)).catch(() => {});
    s.$('.fdRow').style.display = 'block';
  }
  const saved = store.get('fd_' + role(s), null);
  if (saved !== null) {
    try {
      if (await lockFocus(s, Number(saved))) {
        focusMsg(s, 'Фокус зафиксирован, как в прошлый раз. Коснитесь видео, чтобы навести заново.');
        s.$('.focusAuto').style.display = c.modes.includes('continuous') ? '' : 'none';
        return;
      }
    } catch (e) {}
  }
  focusMsg(s, c.modes.length || c.dist ? 'Коснитесь видео там, где будете писать, — камера наведёт туда резкость.'
                                       : 'Фокусом этой камеры браузер управлять не может (см. подсказку внизу).');
}

// --- камеры --------------------------------------------------------------------------------------
async function fillDevices() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
  let devs = [];
  try { devs = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput'); } catch (e) { return; }
  for (const s of slots) {
    const sel = s.$('.dev'), keep = sel.value || s.wantDev || '';
    sel.innerHTML = '<option value="">Камера: автоматически (задняя)</option>' + devs.map((d, i) =>
      `<option value="${d.deviceId}">${(d.label || 'Камера ' + (i + 1)).replace(/[<>&"]/g, '')}</option>`).join('');
    if ([...sel.options].some(o => o.value === keep)) sel.value = keep;
  }
}

function stop(s, text) {
  if (s.timer) clearInterval(s.timer);
  if (s.progTimer) clearInterval(s.progTimer);
  s.timer = s.progTimer = null;
  if (s.stream) s.stream.getTracks().forEach(t => t.stop());
  s.stream = s.track = null;
  s.video.srcObject = null;
  s.$('.start').textContent = 'Старт';
  s.$('.stop').style.display = 'none';
  s.$('.prog').style.display = 'none';
  s.$('.info').textContent = text;
}

async function start(s) {
  const info = t => s.$('.info').textContent = t;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    info('Браузер не даёт камеру. Откройте страницу по https:// (сервер без ключа --http).'); return;
  }
  stop(s, 'Запуск…');
  const dev = s.$('.dev').value;
  const video = { width: { ideal: 1920 }, height: { ideal: 1080 } };
  if (dev) video.deviceId = { exact: dev }; else video.facingMode = { ideal: 'environment' };
  try {
    s.stream = await navigator.mediaDevices.getUserMedia({ video, audio: false });
  } catch (e) {
    info('Нет доступа к камере: ' + e.message + (dev ? ' (возможно, её уже заняла другая программа или вкладка)' : ''));
    return;
  }
  s.video.srcObject = s.stream;
  s.track = s.stream.getVideoTracks()[0];
  fillDevices();                      // после разрешения браузер показывает названия камер
  try { if ('wakeLock' in navigator) await navigator.wakeLock.request('screen'); } catch (e) {}
  const caps = s.track.getCapabilities ? s.track.getCapabilities() : {};
  if (caps.zoom) {
    const z = s.$('.zoom'); z.min = caps.zoom.min; z.max = Math.min(caps.zoom.max, 5); z.value = caps.zoom.min;
    z.oninput = () => s.track.applyConstraints({ advanced: [{ zoom: Number(z.value) }] });
    s.$('.zoomRow').style.display = 'block';
  }
  setupFocus(s);
  s.$('.start').textContent = 'Перезапустить';
  s.$('.stop').style.display = '';
  const camId = role(s);
  store.set('role' + s.n, camId);
  s.timer = setInterval(() => sendFrame(s, camId, info), 500);
  const img = s.$('.prog img');
  img.onerror = () => {};
  s.progTimer = setInterval(() => { if (!document.hidden) img.src = `/api/debug/${camId}.jpg?t=${Date.now()}`; }, 1500);
  img.onload = () => { s.$('.prog').style.display = 'block'; };
}

// кадр с камеры, уже повёрнутый: так его получает программа
function drawFrame(s, cvs) {
  const v = s.video;
  const k = Math.min(1, 1920 / Math.max(v.videoWidth, v.videoHeight));
  const w = Math.round(v.videoWidth * k), h = Math.round(v.videoHeight * k), r = rot(s);
  const ctx = cvs.getContext('2d');
  cvs.width = r % 180 ? h : w; cvs.height = r % 180 ? w : h;
  ctx.save();
  ctx.translate(cvs.width / 2, cvs.height / 2);
  ctx.rotate(r * Math.PI / 180);
  ctx.drawImage(v, -w / 2, -h / 2, w, h);
  ctx.restore();
  return cvs;
}

function sendFrame(s, camId, info) {
  if (s.busy || !s.video.videoWidth) return;    // не копим очередь, если сеть медленная
  s.busy = true;
  drawFrame(s, s.cvs).toBlob(async blob => {
    try {
      const fd = new FormData(); fd.append('cam_id', camId); fd.append('warp', s.warp || ''); fd.append('file', blob, 'frame.jpg');
      const j = await (await fetch('/upload_frame', { method: 'POST', body: fd })).json();
      info(camId + ': ' + (j.status || j.reason || 'ok') + (s.warp ? ' · кадр выпрямляется' : '')
           + (j.light ? ' · свет: ' + j.light.text : ''));
    } catch (e) { info('Нет связи с сервером'); }
    s.busy = false;
  }, 'image/jpeg', 0.85);
}

if (navigator.mediaDevices && navigator.mediaDevices.addEventListener)
  navigator.mediaDevices.addEventListener('devicechange', fillDevices);
const want = Math.max(1, Math.min(ROLES.length, Number(store.get('slots', '1')) || 1));
for (let i = 0; i < want; i++) addSlot();
document.getElementById('addBtn').onclick = () => { addSlot(); store.set('slots', String(slots.length)); };
</script>
</body>
</html>
"""


CHECK_PAGE = r"""<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Проверка по фото</title>
<style>
  body { margin:0; background:#14171b; color:#eef1f4; font:16px/1.5 system-ui, "Segoe UI", Roboto, sans-serif; }
  main { max-width: 900px; margin: 0 auto; padding: 14px; }
  .card { background:#1d2229; border:1px solid #2c333d; border-radius:14px; padding:16px; margin-bottom:12px; }
  h1 { font-size:22px; margin:4px 0 12px; } h2 { font-size:18px; margin:0 0 8px; }
  p, li { color:#c9d1d9; } .dim { color:#98a2ad; font-size:14px; }
  button, select, input[type=number] { font:inherit; font-size:17px; padding:12px 14px; border-radius:10px; min-height:48px;
    border:1px solid #2c333d; background:#14171b; color:#eef1f4; }
  button { background:#3b82c4; border:0; color:#fff; cursor:pointer; } button:disabled { opacity:.5; }
  .row { display:flex; gap:10px; flex-wrap:wrap; align-items:center; margin:10px 0; }
  #sum { font-size:18px; font-weight:600; }
  .verdict { font-size:20px; font-weight:700; margin:6px 0; } .verdict.good { color:#3fb27f; } .verdict.bad { color:#ff8a8e; }
  .verdict.warn { color:#f2c94c; } a.dl { color:#f2c94c; }
  .hard { border-color:#e5484d; } .hard h2 { color:#ff8a8e; } .okc h2 { color:#3fb27f; }
  .heb { unicode-bidi: plaintext; }
  img { max-width:100%; border-radius:10px; background:#fff; }
  #editor { display:none; }
  #view { width:100%; border-radius:10px; background:#000; touch-action:none; cursor:crosshair; display:block; }
  .tool { background:#14171b; border:1px solid #2c333d; color:#eef1f4; }
  .tool.on { background:#f2c94c; color:#14171b; border-color:#f2c94c; font-weight:600; }
  .warn { color:#e9a23b; }
  .cov { display:flex; flex-wrap:wrap; gap:6px; direction:rtl; }
  .cov span { border:1px solid #2c333d; border-radius:8px; padding:4px 8px; font-size:15px; direction:ltr; }
  .cov .none, .cov .few { border-color:#e5484d; color:#ff8a8e; } .cov .some { border-color:#e9a23b; color:#e9a23b; }
  .cov .enough { border-color:#3fb27f; color:#3fb27f; }
  .cov b { font-size:19px; color:#eef1f4; margin-right:4px; }
  .doubt { display:grid; grid-template-columns:repeat(auto-fill, minmax(150px, 1fr)); gap:10px; }
  .doubt > div { border:1px solid #2c333d; border-radius:10px; padding:8px; text-align:center; }
  .doubt img { height:76px; max-width:100%; object-fit:contain; border-radius:6px; }
  .doubt button { font-size:14px; padding:8px 10px; min-height:40px; width:100%; margin-top:6px; }
  .doubt .big { font-size:26px; }
  button.sec { background:#14171b; border:1px solid #2c333d; color:#eef1f4; }
</style>
</head>
<body><main>
  <h1>Проверка готовой работы по фото</h1>
  <div class="card">
    <p>Сфотографируйте мезузу (или один амуд) целиком: сверху, резко, без бликов и теней. Буквы сверяются
       с эталоном по вашей базе почерка. Перед проверкой снимок можно обрезать, повернуть и стереть с него лишнее.</p>
    <div class="row">
      <input type="file" id="f" accept="image/*">
    </div>
    <div id="editor">
      <p class="dim" id="hint"></p>
      <canvas id="view"></canvas>
      <div class="row">
        <button class="tool on" id="tCrop" onclick="setTool('crop')">Обрезка</button>
        <button class="tool" id="tErase" onclick="setTool('erase')">Стёрка</button>
        <button class="tool" id="rot" onclick="rotate()">Повернуть</button>
        <button class="tool" id="undo" onclick="undo()" disabled>Отменить</button>
        <button class="tool" id="reset" onclick="resetAll()">Сбросить</button>
      </div>
      <div class="row" id="sizeRow" style="display:none">
        <label class="dim">Размер стёрки <input type="range" id="size" min="1" max="10" value="4"></label>
      </div>
    </div>
    <div class="row">
      <select id="what">
        <option value="">Что на фото — определить само</option>
        <option value="mezuzah">Мезуза</option>
        <option value="amud">Амуд свитка №…</option>
      </select>
      <input type="number" id="amud" min="1" max="245" placeholder="амуд" style="width:110px; display:none">
      <button id="go" onclick="run()">Проверить</button>
    </div>
    <div id="msg" class="dim"></div>
  </div>
  <div id="out"></div>
  <div id="learn"></div>
  <div class="card"><h2>База почерка</h2>
    <p class="dim" id="covNote"></p><div class="cov" id="cov"></div></div>
  <p class="dim"><a href="/help" style="color:#f2c94c">Помощь и о программе</a></p>
  <p class="dim">Программа сверяет, те ли буквы написаны и все ли на месте. Кашерность формы букв (ножки, таги,
     пропорции), порядок письма и оборот мезузы она не оценивает. Проверку магиа это не заменяет.</p>
</main>
<script>
const $ = id => document.getElementById(id);
$('what').onchange = () => { $('amud').style.display = $('what').value === 'amud' ? '' : 'none'; };
function esc(s) { return s.replace(/[&<>]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;'}[c])); }
function list(title, items, cls) {
  if (!items.length) return '';
  return '<div class="card ' + (cls || '') + '"><h2>' + title + '</h2><ul>' +
    items.map(x => '<li class="heb">' + esc(x) + '</li>').join('') + '</ul></div>';
}
// ---- Редактор снимка: обрезка, стёрка, поворот. Правки делаются на снимке в полном размере. ----
let work = null, orig = null, tool = 'crop', crop = null, drag = null, fill = '#e6e2d8', history = [];
const view = $('view'), vctx = view.getContext('2d');
const HINTS = {
  crop: 'Обрезка: обведите пальцем или мышью работу целиком, с небольшими полями. Лишнее вокруг в проверку не пойдёт.',
  erase: 'Стёрка: закрасьте то, что мешает, — край соседнего листа, инструмент, тень, пятно рядом с текстом. Буквы не задевайте.'
};
function setTool(t) {
  tool = t;
  $('tCrop').classList.toggle('on', t === 'crop'); $('tErase').classList.toggle('on', t === 'erase');
  $('sizeRow').style.display = t === 'erase' ? '' : 'none';
  $('hint').textContent = HINTS[t];
}
function canvasOf(src, w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h;
  if (src) c.getContext('2d').drawImage(src, 0, 0, w, h); return c; }
function paperColor(c) {            // цвет пергамента: светлая часть снимка
  const s = canvasOf(c, 64, 64), d = s.getContext('2d').getImageData(0, 0, 64, 64).data, px = [];
  for (let i = 0; i < d.length; i += 4) px.push([d[i] + d[i + 1] + d[i + 2], d[i], d[i + 1], d[i + 2]]);
  px.sort((a, b) => a[0] - b[0]);
  const p = px[Math.floor(px.length * 0.75)];
  return 'rgb(' + p[1] + ',' + p[2] + ',' + p[3] + ')';
}
function draw() {
  if (!work) return;
  const w = Math.min(1400, work.width), k = w / work.width;
  if (view.width !== w || view.height !== Math.round(work.height * k)) { view.width = w; view.height = Math.round(work.height * k); }
  vctx.drawImage(work, 0, 0, view.width, view.height);
  if (crop) {
    const x = crop.x * k, y = crop.y * k, cw = crop.w * k, ch = crop.h * k;
    vctx.fillStyle = 'rgba(0,0,0,.55)';
    vctx.fillRect(0, 0, view.width, y); vctx.fillRect(0, y + ch, view.width, view.height - y - ch);
    vctx.fillRect(0, y, x, ch); vctx.fillRect(x + cw, y, view.width - x - cw, ch);
    vctx.strokeStyle = '#f2c94c'; vctx.lineWidth = 3; vctx.strokeRect(x, y, cw, ch);
  }
}
function snapshot() {
  history.push({img: canvasOf(work, work.width, work.height), crop: crop && {...crop}});
  if (history.length > 6) history.shift();
  $('undo').disabled = false;
}
function undo() {
  const s = history.pop(); if (!s) return;
  work = s.img; crop = s.crop; $('undo').disabled = !history.length; draw();
}
function rotate() {
  if (!work) return;
  snapshot();
  const c = canvasOf(null, work.height, work.width), x = c.getContext('2d');
  x.translate(c.width, 0); x.rotate(Math.PI / 2); x.drawImage(work, 0, 0);
  x.setTransform(1, 0, 0, 1, 0, 0);     // иначе стёрка потом рисует в повёрнутых координатах
  work = c; crop = null; draw();
}
function resetAll() {
  if (!orig) return;
  work = canvasOf(orig, orig.width, orig.height); crop = null; history = []; $('undo').disabled = true; draw();
}
function pos(e) {
  const r = view.getBoundingClientRect();
  return {x: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * work.width,
          y: Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)) * work.height};
}
function stroke(a, b) {
  const x = work.getContext('2d');
  x.strokeStyle = fill; x.lineCap = 'round'; x.lineJoin = 'round';
  x.lineWidth = Math.max(work.width, work.height) * 0.006 * $('size').value;
  x.beginPath(); x.moveTo(a.x, a.y); x.lineTo(b.x + 0.01, b.y + 0.01); x.stroke();
}
view.addEventListener('pointerdown', e => {
  if (!work) return;
  e.preventDefault(); view.setPointerCapture(e.pointerId);
  snapshot();
  drag = pos(e);
  if (tool === 'erase') { stroke(drag, drag); draw(); } else { crop = null; }
});
view.addEventListener('pointermove', e => {
  if (!drag) return;
  const p = pos(e);
  if (tool === 'erase') { stroke(drag, p); drag = p; }
  else crop = {x: Math.min(drag.x, p.x), y: Math.min(drag.y, p.y), w: Math.abs(p.x - drag.x), h: Math.abs(p.y - drag.y)};
  draw();
});
function endDrag() {
  if (!drag) return;
  drag = null;
  if (crop && (crop.w < work.width * 0.05 || crop.h < work.height * 0.05)) crop = null;   // случайное касание
  draw();
}
view.addEventListener('pointerup', endDrag); view.addEventListener('pointercancel', endDrag);
$('f').onchange = async () => {
  const file = $('f').files[0];
  $('out').innerHTML = ''; $('msg').textContent = '';
  if (!file) { $('editor').style.display = 'none'; work = orig = null; return; }
  try {
    const bmp = await createImageBitmap(file, {imageOrientation: 'from-image'});
    const lim = 4096, k = Math.min(1, lim / Math.max(bmp.width, bmp.height));    // больше холст телефона не тянет
    orig = canvasOf(bmp, Math.round(bmp.width * k), Math.round(bmp.height * k));
    fill = paperColor(orig);
    $('editor').style.display = 'block'; setTool('crop'); resetAll();
  } catch (e) {     // формат, который браузер не показывает: проверим файл как есть
    $('editor').style.display = 'none'; work = orig = null;
    $('msg').textContent = 'Показать снимок для правки не получилось — он будет проверен как есть.';
  }
};
function edited() {
  // Отправляем правленый снимок, только если что-то меняли: иначе — исходный файл, без пересжатия.
  if (!work || (!crop && !history.length)) return Promise.resolve(null);
  let c = work;
  if (crop) {
    const x = Math.round(crop.x), y = Math.round(crop.y), w = Math.round(crop.w), h = Math.round(crop.h);
    c = canvasOf(null, w, h); c.getContext('2d').drawImage(work, x, y, w, h, 0, 0, w, h);
  }
  return new Promise(res => c.toBlob(res, 'image/jpeg', 0.95));
}

// ---- База почерка и дообучение ----
let checkId = null;
function showCoverage(cov, target, total) {
  $('cov').innerHTML = cov.map(c => '<span class="' + c.level + '"><b>' + c.letter + '</b>' + c.n + '</span>').join('');
  const low = cov.filter(c => c.n < target).map(c => c.letter);
  $('covNote').textContent = 'Образцов каждой буквы (всего ' + total + '). Для надёжной сверки нужно около ' + target +
    ' образцов каждой буквы. ' + (low.length ? 'Не хватает: ' + low.join(' ') + '.' : 'Хватает всех букв.');
}
fetch('/api/ktav').then(r => r.json()).then(d => showCoverage(d.coverage, d.target, d.total)).catch(() => {});
async function learnPost(body) {
  body.id = checkId;
  const r = await fetch('/api/check_learn', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
  const d = await r.json();
  if (!d.ok) { $('learnMsg').textContent = d.error || 'Не получилось.'; return null; }
  showCoverage(d.coverage, TARGET, d.total);
  return d;
}
let TARGET = 30;
async function learnOne(i, btn) {
  const d = await learnPost({items: [i]});
  if (d) { btn.disabled = true; btn.textContent = 'Запомнено';
           $('learnMsg').textContent = d.added ? 'Буква добавлена в базу почерка.' : 'Эта буква уже была в базе почерка.'; }
}
async function learnAll(btn) {
  const d = await learnPost({all_ok: true});
  if (d) { btn.disabled = true; $('learnMsg').textContent = 'В базу почерка добавлено образцов: ' + d.added + '.'; }
}
async function forgetAll() {
  const d = await learnPost({forget: true});
  if (d) { $('learnMsg').textContent = 'Убрано образцов: ' + d.forgotten + '. Проверьте фото заново, если нужно.';
           document.querySelectorAll('#learn button.go').forEach(b => { b.disabled = false;
             if (b.textContent === 'Запомнено') b.textContent = 'Правильная — запомнить'; }); }
}
function showLearn(d) {
  checkId = d.id; TARGET = d.target;
  showCoverage(d.coverage, d.target, d.coverage.reduce((a, c) => a + c.n, 0));
  let h = '<div class="card"><h2>Обучение программы на этой работе</h2>' +
    '<p>Программа узнаёт буквы по образцам вашего почерка. Чем больше образцов, тем меньше «проверьте глазами».</p>';
  if (d.doubtful.length) {
    h += '<p><b>Буквы, в которых программа сомневается.</b> Посмотрите букву <u>на пергаменте</u>. Если она написана ' +
      'правильно — нажмите «Правильная»: программа запомнит её как образец и такие буквы впредь будет узнавать. ' +
      'Если есть сомнение — не нажимайте.</p><div class="doubt">' +
      d.doubtful.map(x => '<div><img src="' + x.png + '"><div class="big heb">' + x.letter + '</div>' +
        '<div class="dim heb">строка ' + x.line + ', «' + esc(x.word) + '»' + (x.large ? ', большая' : '') + '</div>' +
        '<button class="go" onclick="learnOne(' + x.i + ', this)">Правильная — запомнить</button></div>').join('') + '</div>';
  }
  h += '<p style="margin-top:14px"><b>Буквы, которые программа подтвердила сама: ' + d.n_ok + '.</b> Если работа проверена и ' +
    'ошибок в ней нет, их можно добавить в базу все сразу — редких букв станет больше.</p>' +
    '<div class="row"><button class="go" onclick="learnAll(this)">Добавить подтверждённые буквы в базу</button>' +
    '<button class="sec" onclick="forgetAll()">Убрать всё, что добавлено из этой проверки</button></div>' +
    '<p class="dim" id="learnMsg"></p></div>';
  $('learn').innerHTML = h;
}

async function run() {
  const file = $('f').files[0];
  if (!file) { $('msg').textContent = 'Сначала выберите фото.'; return; }
  const fd = new FormData();
  const blob = await edited();
  if (blob) fd.append('file', blob, 'edited.jpg'); else fd.append('file', file);
  fd.append('what', $('what').value === 'amud' ? ($('amud').value || '') : $('what').value);
  $('go').disabled = true; $('out').innerHTML = ''; $('learn').innerHTML = '';
  $('msg').textContent = 'Проверяю… это занимает до минуты.';
  try {
    const r = await fetch('/api/check_photo', {method: 'POST', body: fd});
    let d;
    try { d = await r.json(); }
    catch (e) { $('msg').textContent = 'Программа не смогла проверить этот снимок (ошибка ' + r.status + '). Попробуйте ещё раз или другой снимок.'; return; }
    if (!d.ok) { $('msg').textContent = d.error || 'Не получилось.'; return; }
    $('msg').textContent = '';
    const s = d.summary;
    // итог одной строкой: сначала главное — есть ли места с возможной ошибкой
    const verdict = d.poor ? ['warn', 'Проверка ненадёжна: текст на фото плохо лёг на эталон. Поправьте или переснимите снимок.']
      : d.hard.length ? ['bad', 'Возможных ошибок: ' + d.hard.length + ' — посмотрите эти места на пергаменте.']
      : d.soft.length ? ['warn', 'Возможных ошибок нет. Проверьте глазами: ' + d.soft.length + '.']
      : s.ok === s.letters ? ['good', 'Все ' + s.letters + ' букв найдены и подтверждены. Мест с возможной ошибкой нет.']
      : ['warn', 'Возможных ошибок нет, но подтверждены не все буквы.'];
    const url = URL.createObjectURL(new Blob([d.report], {type: 'text/plain;charset=utf-8'}));
    let h = '<div class="card"><h2>' + esc(d.name) + '</h2>' +
      d.warnings.map(w => '<p class="warn">Внимание: ' + esc(w) + '</p>').join('') +
      '<p class="verdict ' + verdict[0] + '">' + verdict[1] + '</p>' +
      '<p id="sum">Букв в эталоне: ' + s.letters + ' · найдено на фото: ' + s.found +
      (s.found !== s.letters ? ' (не найдено: ' + (s.letters - s.found) + ')' : '') + ' · подтверждено: ' + s.ok +
      ' · мест с возможной ошибкой: ' + d.hard.length + ' · проверить глазами: ' + d.soft.length + '</p>' +
      (d.saved ? '<p class="dim">Отчёт и разметка сохранены на компьютере: <span class="heb">' + esc(d.saved) + '</span></p>'
               : '<p class="warn">Отчёт на компьютере НЕ сохранился' + (d.save_error ? ' (' + esc(d.save_error) + ')' : '') +
                 '. Сохраните его кнопкой ниже.</p>') +
      '<p><a class="dl" href="' + url + '" download="' + esc(d.report_file) + '">Скачать отчёт</a> · ' +
      '<a class="dl" href="' + d.image + '" download="' + esc(d.file) + '">Скачать разметку</a></p></div>';
    if (d.poor || d.hard.length > 8)
      h += '<div class="card"><p>Много замечаний или текст плохо лёг на эталон? Часто мешает лишнее в кадре. ' +
           'Попробуйте <b>обрезать</b> снимок по краям работы и <b>стёркой</b> убрать то, что рядом с текстом, ' +
           'затем проверьте ещё раз.</p></div>';
    h += d.hard.length ? list('Возможные ошибки — посмотрите на пергаменте', d.hard, 'hard')
                       : d.poor ? '' : '<div class="card okc"><h2>Пропущенных, лишних и неправильных букв программа не нашла</h2></div>';
    h += list('Проверить глазами', d.soft);
    h += list('Строки (сравнение с тикуном мезузы)', d.layout);
    h += list('Пробелы (по фото судить трудно)', d.gaps);
    h += '<div class="card"><h2>Разметка</h2><p class="dim">Под каждой буквой — буква эталона; красным — что проверить. ' +
         'Слева — номер строки.</p><a href="' + d.image + '" download="' + esc(d.file) + '"><img src="' + d.image + '"></a></div>';
    $('out').innerHTML = h;
    showLearn(d);
  } catch (e) {
    $('msg').textContent = 'Нет связи с программой: ' + e;
  } finally { $('go').disabled = false; }
}
</script>
</body>
</html>
"""


@app.get("/check", response_class=HTMLResponse)
def check_page():
    return CHECK_PAGE


@app.post("/api/check_photo")
def api_check_photo(what: str = Form(""), file: UploadFile = File(...)):
    """Проверка готовой работы по одному фото: мезуза или амуд целиком (см. check_photo.py)."""
    import base64
    content = file.file.read(MAX_PHOTO + 1)
    if len(content) > MAX_PHOTO:
        return JSONResponse({"ok": False, "error": "Файл слишком большой."}, status_code=413)
    bgr = cv2.imdecode(np.frombuffer(content, np.uint8), cv2.IMREAD_COLOR)
    if bgr is None:
        return JSONResponse({"ok": False, "error": "Это не изображение или файл повреждён."}, status_code=400)
    what = what.strip()
    target = "mezuzah" if what == "mezuzah" else int(what) if what.isdigit() else None
    if isinstance(target, int) and target not in SESSION.stream.amudim:
        return JSONResponse({"ok": False, "error": f"Амуда {target} нет в эталоне."}, status_code=400)
    with CHECK_LOCK:
        try:
            res = check_photo.run_check(bgr, SESSION.stream, DB, target, log=lambda *a: None)
            img = check_photo.marked_jpeg(res)
        except RuntimeError as e:
            return JSONResponse({"ok": False, "error": str(e)[:300]})
        except Exception as e:      # фото, на котором нет текста, может сломать сегментацию где угодно
            print("check_photo:", repr(e))
            return JSONResponse({"ok": False, "error": "Не удалось разобрать фото: на нём должен быть виден текст "
                                                       "целиком, снятый сверху и резко."})
    stamp = time.strftime("%Y-%m-%d_%H%M%S")
    check_id = time.strftime("%Y%m%d%H%M%S")
    LAST_CHECK.update(id=check_id, res=res)
    d = APP_DIR / "check"
    report = check_photo.report_text(res)
    saved, save_error = str(d / f"{stamp}_report.txt"), ""
    try:
        d.mkdir(exist_ok=True)
        (d / f"{stamp}_marked.jpg").write_bytes(img)
        (d / f"{stamp}_report.txt").write_text(report, encoding="utf-8")
    except OSError as e:            # проверка прошла, но на диск отчёт не лёг — софер должен об этом знать
        print("check_photo: отчёт не сохранён:", repr(e))
        saved, save_error = "", str(e)[:200]
    s = res["summary"]
    return {"ok": True, "name": res["name"], "warnings": res["warnings"], "hard": res["hard"], "soft": res["soft"],
            "gaps": res["gaps"], "layout": res["layout"], "poor": res["poor"], "id": check_id,
            "coverage": check_photo.coverage(DB), "target": check_photo.TARGET_SAMPLES,
            "n_ok": len(check_photo.confirmed(res)),
            "saved": saved, "save_error": save_error, "report": report, "report_file": f"{stamp}_report.txt",
            "doubtful": [dict(x, png="data:image/png;base64," + base64.b64encode(x["png"]).decode())
                         for x in check_photo.doubtful(res)], "summary": {"letters": s["letters"], "ok": s["ok"], "found": s["found"]},
            "file": f"{stamp}_marked.jpg", "image": "data:image/jpeg;base64," + base64.b64encode(img).decode()}


HELP_PAGE = """<!doctype html><html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Помощь — Помощник софера</title>
<style>
  body { margin:0; background:#14171b; color:#eef1f4; font:17px/1.55 system-ui, sans-serif; }
  .wrap { max-width:760px; margin:0 auto; padding:16px; }
  h1 { font-size:24px; } h2 { font-size:19px; margin:26px 0 6px; color:#f2c94c; }
  a { color:#f2c94c; } .dim { color:#9aa4b1; } li { margin-bottom:6px; }
  table { border-collapse:collapse; margin:8px 0; } td, th { border:1px solid #2c333d; padding:5px 10px; text-align:left; }
</style></head><body><div class="wrap">
<p><a href="/check">‹ Проверка по фото</a> · <a href="/">Главная</a></p>
<h1>Помощь</h1>
<h2>Проверка по фото: как снимать</h2>
<ul><li>Вся работа в кадре, строго сверху, при ровном свете, без тени от руки и телефона; буквы резкие.</li>
<li>Исходный файл камеры, не сжатый мессенджером.</li>
<li>Лишнее вокруг (стол, ткань, соседний лист) обычно не мешает. Если отчёт пишет, что текст плохо лёг на эталон, —
обрежьте снимок и сотрите лишнее прямо на странице или переснимите.</li></ul>
<h2>Как читать отчёт</h2>
<ul><li><b>Возможные ошибки</b> — написано не то, что в эталоне: другая буква, пропуск, лишняя буква или слово.
Это повод посмотреть на пергамент, а не приговор.</li>
<li><b>Проверьте глазами</b> — программа не уверена: необычная форма, большая буква, мало образцов, буквы на фото слились.</li>
<li><b>Строки</b> и <b>пробелы</b> — подсказки о раскладке мезузы и расстояниях между словами.</li>
<li>Программа не проверяет таги, касания, целостность букв и кашерность их формы и не заменяет магиа.</li></ul>
<h2>Обучение: «эта буква правильная»</h2>
<ul><li>Под отчётом показаны буквы, в которых программа сомневается. Посмотрите букву на пергаменте; если она верна —
«Правильная — запомнить». Буква (например, большая ד в «אחד») станет образцом, и похожую программа узнает сама.</li>
<li>После проверенной работы без ошибок — «Добавить подтверждённые буквы в базу»: редких букв станет больше.
Не добавляйте буквы из работы с ошибками или сомнениями.</li>
<li>Ошиблись — «Убрать всё, что добавлено из этой проверки».</li></ul>
<h2>Сколько образцов нужно и бывает ли 100 %</h2>
<p>Опыт на трёх амудим одного почерка (база из двух, проверяется третий):</p>
<table><tr><th>образцов на букву</th><th>верная буква подтверждена</th><th>чужая принята за верную</th></tr>
<tr><td>1–3</td><td>91–92 %</td><td>около 0,3 %</td></tr><tr><td>5</td><td>96,5 %</td><td>0,11 %</td></tr>
<tr><td>8</td><td>98,2 %</td><td>0,05 %</td></tr><tr><td>20–30</td><td>98,9 %</td><td>0,03 %</td></tr>
<tr><td>80 и больше</td><td>99,1–99,2 %</td><td>0,03 %</td></tr></table>
<p>После 20–30 образцов рост почти останавливается, поэтому цель — около 30 образцов каждой буквы; каких не хватает,
видно на странице проверки в разделе «База почерка».</p>
<p>Стопроцентной проверки не бывает, и программа её не обещает. Она устроена так, чтобы при сомнении не молчать,
а просить вас посмотреть. Максимум дают три вещи: резкий снимок сверху, около 30 образцов каждой буквы вашего
почерка и ваш взгляд на всё, что отмечено.</p>
<h1>О программе</h1>
<p>«Помощник софера», версия __VERSION__. Суфлёр сверяет каждую написанную букву с эталоном по почерку софера;
проверка по фото делает то же для готовой работы. Всё считается на этом компьютере, снимки никуда не отправляются.</p>
<p class="dim">Программа — помощник: решения о кашерности она не выносит и проверку магиа не заменяет.
Масоретский текст — «Микра аль пи ха-Масора» (CC BY-SA 4.0).</p>
</div></body></html>"""


@app.get("/help", response_class=HTMLResponse)
def help_page():
    try:
        v = (Path(__file__).resolve().parent / "VERSION").read_text(encoding="utf-8").strip()
    except OSError:
        v = ""
    return HELP_PAGE.replace(", версия __VERSION__", f", версия {v}" if v else "")


@app.get("/api/ktav")
def api_ktav():
    """База почерка: сколько образцов каждой буквы и сколько нужно."""
    return {"coverage": check_photo.coverage(DB), "target": check_photo.TARGET_SAMPLES, "total": len(DB)}


@app.post("/api/check_learn")
async def api_check_learn(request: Request):
    """
    Дообучение на последней проверке. {"id", "items": [номера букв]} — софер подтвердил эти буквы;
    {"id", "all_ok": true} — в базу идут все буквы, которые программа подтвердила сама;
    {"id", "forget": true} — убрать всё, что добавлено из этой проверки.
    """
    global DB
    try:
        body = await request.json()
    except ValueError:
        return JSONResponse({"ok": False, "error": "Плохой запрос."}, status_code=400)
    if not isinstance(body, dict) or not body.get("id") or body.get("id") != LAST_CHECK["id"]:
        return JSONResponse({"ok": False, "error": "Эта проверка уже не в памяти программы — проверьте фото ещё раз."})
    ktav_dir = CFG["ktav_dir"]
    with CHECK_LOCK:
        res = LAST_CHECK["res"]
        if body.get("forget"):
            n = check_photo.forget(ktav_dir, LAST_CHECK["id"])
            res["learned"] = set()
            DB = kc.KtavDB.load(ktav_dir)
            with TRACKERS_LOCK:
                TRACKERS.clear()            # суфлёр держит ссылку на прежнюю базу
            return {"ok": True, "forgotten": n, "coverage": check_photo.coverage(DB), "total": len(DB)}
        items = body.get("items")
        which = "ok" if body.get("all_ok") else [int(i) for i in items if isinstance(i, int)] if isinstance(items, list) else []
        try:
            n = check_photo.learn(res, DB, ktav_dir, which, LAST_CHECK["id"])
        except OSError as e:
            return JSONResponse({"ok": False, "error": f"Не удалось записать образцы: {e}"})
    return {"ok": True, "added": n, "coverage": check_photo.coverage(DB), "total": len(DB)}


@app.get("/favicon.ico")
def favicon():
    return Response(status_code=204)


@app.get("/", response_class=HTMLResponse)
def dashboard():
    return DASHBOARD


@app.get("/cam", response_class=HTMLResponse)
def cam_page():
    return CAM_PAGE


# ----------------------------------------------------------------------------------------------
# Запуск
# ----------------------------------------------------------------------------------------------
def lan_ip() -> str:
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("10.255.255.255", 1))
        return s.getsockname()[0]
    except OSError:
        return "127.0.0.1"
    finally:
        s.close()


def ensure_cert(ip: str):
    """Самоподписанный сертификат: без https телефон не отдаст браузеру камеру."""
    cert_dir = APP_DIR / "certs"
    key_file, crt_file = cert_dir / "key.pem", cert_dir / "cert.pem"
    if key_file.exists() and crt_file.exists():
        return key_file, crt_file
    try:
        import datetime
        import ipaddress
        from cryptography import x509
        from cryptography.hazmat.primitives import hashes, serialization
        from cryptography.hazmat.primitives.asymmetric import rsa
        from cryptography.x509.oid import NameOID
    except ImportError:
        return None
    cert_dir.mkdir(exist_ok=True)
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "sofer-helper")])
    now = datetime.datetime.now(datetime.timezone.utc)
    alt = [x509.DNSName("localhost"), x509.IPAddress(ipaddress.ip_address("127.0.0.1"))]
    try:
        alt.append(x509.IPAddress(ipaddress.ip_address(ip)))
    except ValueError:
        pass
    cert = (x509.CertificateBuilder().subject_name(name).issuer_name(name).public_key(key.public_key())
            .serial_number(x509.random_serial_number()).not_valid_before(now - datetime.timedelta(days=1))
            .not_valid_after(now + datetime.timedelta(days=3650))
            .add_extension(x509.SubjectAlternativeName(alt), critical=False).sign(key, hashes.SHA256()))
    key_file.write_bytes(key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.TraditionalOpenSSL,
                                           serialization.NoEncryption()))
    crt_file.write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    return key_file, crt_file


def main():
    console()
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--ref", default=str(APP_DIR / "reference.json"))
    ap.add_argument("--ktav", default=str(APP_DIR / "my_ktav"))
    ap.add_argument("--http", action="store_true", help="без шифрования (камера телефона работать не будет)")
    ap.add_argument("--port", type=int, default=None)
    ap.add_argument("--save-frames", action="store_true", help="сохранять все кадры в captures/ (много места)")
    ap.add_argument("--state", default=None, help="файл, где запоминается позиция (по умолчанию session_state.json)")
    ap.add_argument("--journal", default=None, help="папка дневного журнала (по умолчанию journal/)")
    ap.add_argument("--portal", default=None, help="папка данных портала изделий (по умолчанию portal/)")
    ap.add_argument("--portal-api", default=DEFAULT_PORTAL_API, help="адрес общего портала соферов")
    ap.add_argument("--rest-every", type=int, default=30, help="через сколько минут письма напоминать о паузе")
    args = ap.parse_args()

    CFG["save_frames"] = args.save_frames
    if args.state:
        CFG["state_file"] = Path(args.state)
    if args.journal:
        JOURNAL.folder = Path(args.journal)
    global PORTAL, REMOTE
    if args.portal:
        PORTAL = Portal(Path(args.portal))
    REMOTE = RemotePortal(Path(args.portal) if args.portal else APP_DIR / "portal", args.portal_api)
    JOURNAL.rest_interval = max(5, args.rest_every)
    load_everything(Path(args.ref), Path(args.ktav))
    threading.Thread(target=ticker, daemon=True).start()
    threading.Thread(target=remote_ticker, daemon=True).start()

    ip = lan_ip()
    ssl = None if args.http else ensure_cert(ip)
    if not args.http and ssl is None:
        print("ВНИМАНИЕ: не удалось создать сертификат (pip install cryptography) — запускаю по http;\n"
              "          камера на телефоне по http не заработает.")
    scheme = "https" if ssl else "http"
    port = args.port or (8443 if ssl else 8080)
    print(f"\nэкран софера:   {scheme}://{ip}:{port}/\nтелефон-камера: {scheme}://{ip}:{port}/cam"
          f"\nпроверка по фото: {scheme}://{ip}:{port}/check"
          f"\nпортал изделий: {scheme}://{ip}:{port}/portal"
          f"\n  он же для владельца (заявки, публикация): {scheme}://{ip}:{port}/portal?key={PORTAL.owner_key()}"
          + (f"\nобщий портал соферов: подключено ({REMOTE.api})" if REMOTE.connected else ""))
    if ssl:
        print("при первом открытии браузер предупредит о сертификате — «Дополнительно» -> «Перейти на сайт».")
    kw = {"ssl_keyfile": str(ssl[0]), "ssl_certfile": str(ssl[1])} if ssl else {}
    uvicorn.run(app, host="0.0.0.0", port=port, log_level="warning", timeout_graceful_shutdown=2, **kw)


if __name__ == "__main__":
    main()
