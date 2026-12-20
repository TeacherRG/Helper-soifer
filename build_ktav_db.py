#!/usr/bin/env python3
"""
Шаг 2. Фото рукописных амудов + reference.json -> база почерка my_ktav/<буква>/*.png

    python build_ktav_db.py reference.json фото1.jpg фото2.jpg фото3.jpg
    python build_ktav_db.py reference.json фото1.jpg=124 фото2.jpg=125      # амуд указан явно

На каждом фото должен быть целиком виден один амуд (соседние столбцы по краям не мешают).
Какой это амуд — определяется автоматически по рисунку слов; переносы строк в рукописи
могут не совпадать с тикуном.

Как устроено выравнивание «рукопись <-> печать»:
  1) фото режется на строки и буквы; по большим промежуткам буквы собираются в слова;
  2) цепочка рукописных слов выравнивается с цепочкой слов тикуна (по числу букв);
  3) слова, где число букв совпало, дают первые образцы; по ним разбираются трудные места —
     слипшиеся буквы режутся, развалившиеся (обычно ש на нерезком фото) склеиваются;
  4) каждый образец проверяется «от противного»: если без него самого он больше похож
     на другую букву — он уходит в my_ktav/_review/ и в базу не попадает.
"""
import argparse
import itertools
import json
import sys
from collections import Counter
from pathlib import Path

import cv2
import numpy as np

import ktav_core as kc
from reference import console, load_reference

SKIP_GLYPH, SKIP_LETTER = 0.45, 0.90   # цена «лишнего пятна» и «буквы, которой нет на фото»
EASY = 0.12                            # если все буквы слова ближе этого — слово принято без перебора
REVIEW_DIST = 0.15                     # образцы дальше этого от «своих» — на ручную проверку


# ----------------------------------------------------------------------------
# Эталон
# ----------------------------------------------------------------------------
def ref_words(ref, amud: int) -> list:
    return ref.words(amud)


# ----------------------------------------------------------------------------
# Выравнивание слов
# ----------------------------------------------------------------------------
def align_words(groups: list, words: list, give_up: float = float("inf"), free_end: bool = False):
    """
    Группы глифов (рукопись) <-> слова тикуна. Допускает пропущенный и ложный пробел.
    Считается только полоса вокруг диагонали; если цена уже заведомо хуже give_up — расчёт бросается
    (так отсеиваются «чужие» амуды). free_end=True — только цена начала, без восстановления пути.
    """
    G, W = len(groups), len(words)
    if not G or not W:
        return None, float("inf")
    cg, cw = [0], [0]
    for g in groups:
        cg.append(cg[-1] + len(g[1]))
    for w in words:
        cw.append(cw[-1] + len(w))
    line = [g[0] for g in groups]
    same = {1: [True] * G,
            2: [i + 1 < G and line[i] == line[i + 1] for i in range(G)],          # группы из разных строк
            3: [i + 2 < G and line[i] == line[i + 2] for i in range(G)]}           # не склеиваем
    INF = float("inf")
    P = 2.5
    moves = [(1, 1, 0.0), (1, 2, P), (2, 1, P), (1, 3, 2 * P), (3, 1, 2 * P), (2, 2, 2 * P)]
    band = max(25, int(0.12 * max(G, W)))
    cost = [[INF] * (W + 1) for _ in range(G + 1)]
    back = [[None] * (W + 1) for _ in range(G + 1)]
    cost[0][0] = 0.0
    for i in range(G):
        row = cost[i]
        jc = i * W / G
        for j in range(max(0, int(jc - band)), min(W, int(jc + band)) + 1):
            c0 = row[j]
            if c0 == INF:
                continue
            for dg, dw, pen in moves:
                ni, nj = i + dg, j + dw
                if ni > G or nj > W or not same[dg][i]:
                    continue
                c = c0 + pen + abs((cg[ni] - cg[i]) - (cw[nj] - cw[j]))
                if c < cost[ni][nj]:
                    cost[ni][nj] = c
                    back[ni][nj] = (i, j)
        if give_up < INF and min(min(cost[i + 1]), min(cost[min(G, i + 2)]), min(cost[min(G, i + 3)])) > give_up:
            return None, INF      # любой путь проходит через одну из трёх следующих строк таблицы
    if free_end:
        return None, float(min(cost[G]))
    if cost[G][W] == INF:
        return None, INF
    blocks = []
    i, j = G, W
    while (i, j) != (0, 0):
        pi, pj = back[i][j]
        blocks.append((pi, i, pj, j))
        i, j = pi, pj
    return blocks[::-1], float(cost[G][W])


# ----------------------------------------------------------------------------
# Выравнивание букв внутри слова (с образцами)
# ----------------------------------------------------------------------------
def feat_of(seg: dict, g: dict):
    """Признаки глифа; считаются один раз на глиф (проходов несколько, а глифы те же)."""
    cache = seg.setdefault("_feat", {})
    key = (tuple(sorted(p["id"] for p in g["parts"])), g.get("cut"))
    if key not in cache:
        cache[key] = kc.descriptor(kc.glyph_patch(seg["gray"], seg["lab"], g)[1])
    return cache[key]


def cut_candidates(seg: dict, g: dict, max_c: int = 6) -> list:
    """Где можно разрезать слипшийся глиф: локальные минимумы вертикальной проекции."""
    ids = np.array([p["id"] for p in g["parts"]])
    m = np.isin(seg["lab"][g["y0"]:g["y1"], g["x0"]:g["x1"]], ids)
    proj = cv2.blur(m.sum(0).astype(np.float32).reshape(1, -1), (5, 1)).ravel()
    w = len(proj)
    cands = sorted((proj[x], x) for x in range(max(int(0.15 * w), 2), min(int(0.85 * w), w - 2))
                   if proj[x] <= proj[x - 2] and proj[x] <= proj[x + 2])
    out: list = []
    for _, x in cands:
        if all(abs(x - o) > 0.08 * w for o in out):
            out.append(x)
        if len(out) >= max_c:
            break
    return [g["x0"] + x for x in sorted(out)]


def align_block(seg: dict, db: kc.KtavDB, gl: list, ls: list):
    """
    Глифы gl (справа налево) <-> буквы ls. Переходы: 1 глиф = 1 буква; 2–3 глифа = 1 буква (обломки);
    1 глиф = 2–3 буквы (слиплись, режем); лишний глиф; отсутствующая буква.
    -> [(glyph | None, буква | None, цена, вид)], суммарная цена
    """
    n, m = len(gl), len(ls)
    feats = [feat_of(seg, g) for g in gl]
    if n == m:
        d = [db.dist(f[0], f[1], s["letter"]) for f, s in zip(feats, ls)]
        if max(d) < EASY:
            return [(g, s, c, "plain") for g, s, c in zip(gl, ls, d)], float(sum(d))

    INF = 1e9
    cost = np.full((n + 1, m + 1), INF)
    cost[0][0] = 0
    back: dict = {}
    cache: dict = {}

    def d_merge(i, k, j):
        key = ("m", i, k, j)
        if key not in cache:
            if k == 1:
                g, f = gl[i], feats[i]
            else:
                g = kc.merge_glyphs(gl[i:i + k])
                f = feat_of(seg, g)
            cache[key] = (db.dist(f[0], f[1], ls[j]["letter"]) + 0.03 * (k - 1),
                          [(g, ls[j], "plain" if k == 1 else "merged")])
        return cache[key]

    def d_split(i, j, k):
        key = ("s", i, j, k)
        if key not in cache:
            g = gl[i]
            best = (INF, None)
            for cuts in itertools.combinations(cut_candidates(seg, g), k - 1):
                xs = [g["x1"]] + list(cuts)[::-1] + [g["x0"]]  # справа налево
                tot, pairs = 0.0, []
                for t in range(k):
                    p = dict(g)
                    p["cut"] = (xs[t + 1], xs[t])
                    f = feat_of(seg, p)
                    tot += db.dist(f[0], f[1], ls[j + t]["letter"])
                    pairs.append((p, ls[j + t], "cut"))
                if tot < best[0]:
                    best = (tot, pairs)
            cache[key] = (best[0] + 0.05 * (k - 1), best[1])
        return cache[key]

    for i in range(n + 1):
        for j in range(m + 1):
            c0 = cost[i][j]
            if c0 >= INF:
                continue
            opts = []
            for k in (1, 2, 3):
                if i + k <= n and j < m:
                    c, pairs = d_merge(i, k, j)
                    opts.append((i + k, j + 1, c, pairs))
            for k in (2, 3):
                if i < n and j + k <= m:
                    c, pairs = d_split(i, j, k)
                    if pairs:
                        opts.append((i + 1, j + k, c, pairs))
            if i < n:
                opts.append((i + 1, j, SKIP_GLYPH, [(gl[i], None, "noise")]))
            if j < m:
                opts.append((i, j + 1, SKIP_LETTER, [(None, ls[j], "missing")]))
            for ni, nj, c, pairs in opts:
                if c0 + c < cost[ni][nj]:
                    cost[ni][nj] = c0 + c
                    back[(ni, nj)] = (i, j, pairs, c)
    steps = []
    i, j = n, m
    while (i, j) != (0, 0):
        pi, pj, pairs, c = back[(i, j)]
        steps.append((pairs, c))
        i, j = pi, pj
    res = []
    for pairs, c in steps[::-1]:
        for g, s, kind in pairs:
            res.append((g, s, c / max(1, len(pairs)), kind))
    return res, float(cost[n][m])


# ----------------------------------------------------------------------------
# Основной проход
# ----------------------------------------------------------------------------
def load_image(path: str) -> np.ndarray:
    img = cv2.imdecode(np.fromfile(path, np.uint8), cv2.IMREAD_COLOR)
    if img is None:
        raise RuntimeError(f"не удалось прочитать изображение: {path}")
    return img


def match_photo(seg: dict, ref: dict, forced):
    """Определяет, какой амуд на фото (по наименьшей цене выравнивания слов)."""
    groups = kc.word_groups(seg["glyph_lines"], seg["body_h"])
    amudim = [forced] if forced else list(ref.amudim)
    cands = [(amud, ref_words(ref, amud)) for amud in amudim]
    cands = [(amud, words) for amud, words in cands if words]
    if len(cands) > 1:
        # сначала дешёвая прикидка по первым 30 словам — чтобы начать с самого вероятного амуда
        head = groups[:30]
        cands.sort(key=lambda c: align_words(head, c[1][:len(head) + 12], free_end=True)[1])
    tried, best, second = [], float("inf"), None
    for amud, words in cands:
        # дальше «чужие» амуды отсеиваются рано: расчёт бросается, как только цена хуже 2×лучшей + 30
        limit = float("inf") if best == float("inf") else 2 * best + 30
        blocks, cost = align_words(groups, words, give_up=limit)
        if blocks is None:
            continue
        tried.append((cost, amud, words, blocks))
        best = min(best, cost)
    if not tried:
        raise RuntimeError("фото не удалось сопоставить ни с одним амудом эталона")
    tried.sort(key=lambda t: t[0])
    cost, amud, words, blocks = tried[0]
    second = tried[1][0] if len(tried) > 1 else None
    return {"amud": amud, "groups": groups, "words": words, "blocks": blocks, "cost": cost, "second": second,
            "n_candidates": len(cands)}


def block_items(item: dict):
    for a, b, c, d in item["blocks"]:
        gl = [g for grp in item["groups"][a:b] for g in grp[1]]
        ls = [s for w in item["words"][c:d] for s in w]
        yield item["groups"][a][0], gl, ls


def build(ref: dict, photos: list, log=print, ktav_dir=None):
    """
    Сегментация и выравнивание всех фото. Если указана ktav_dir, образцы уже существующей базы
    (кроме амудов, которые сейчас пересобираются) служат подсказкой для новых фото.
    """
    items = []
    for path, forced in photos:
        seg = kc.segment_column(load_image(path))
        it = match_photo(seg, ref, forced)
        it.update(seg=seg, path=path)
        n_gl = sum(len(g) for g in seg["glyph_lines"])
        n_ref = sum(len(w) for w in it["words"])
        if it["second"] is not None:
            sec = f", следующий кандидат {it['second']:.0f}"
        elif it["n_candidates"] > 1:
            sec = ", остальные амуды отсеяны как заведомо неподходящие"
        else:
            sec = ""
        log(f"{Path(path).name}: амуд {it['amud']} — строк {len(seg['lines'])}, пятен-букв {n_gl}, "
            f"букв в тикуне {n_ref}; цена выравнивания слов {it['cost']:.1f}{sec}")
        if it["second"] is not None:
            log("   ВНИМАНИЕ: амуд определён неуверенно — укажите его явно: фото.jpg=НОМЕР")
        if it["cost"] > 0.15 * n_ref:
            log("   ВНИМАНИЕ: текст на фото плохо ложится на этот амуд — проверьте, что амуд виден целиком")
        items.append(it)
    if len({it["amud"] for it in items}) < len(items):
        log("ВНИМАНИЕ: два фото сопоставлены с одним и тем же амудом")

    prior = []
    if ktav_dir is not None:
        mine = tuple(f"a{it['amud']}_" for it in items)
        prior = [(l, v, la) for l, name, v, la in kc.load_samples(ktav_dir) if not name.startswith(mine)]
        if prior:
            log(f"в базе уже есть {len(prior)} образцов других амудов — использую их как подсказку")
    for it in items:
        it["prior"] = prior

    # проход 1: слова, где число букв совпало
    samples = []
    for it in items:
        for _, gl, ls in block_items(it):
            if len(gl) == len(ls):
                for g, s in zip(gl, ls):
                    v, la = feat_of(it["seg"], g)
                    samples.append((s["letter"], v, la))
    log(f"проход 1: {len(samples)} образцов из слов с совпавшим числом букв")

    # проходы 2–3: всё заново, уже со сравнением по образцам
    for rnd in range(2):
        db = kc.KtavDB.from_samples(samples + prior)
        samples, stats = [], Counter()
        for it in items:
            out = []
            for line, gl, ls in block_items(it):
                res, _ = align_block(it["seg"], db, gl, ls)
                for g, s, c, kind in res:
                    stats[kind] += 1
                    rec = {"glyph": g, "ref": s, "cost": c, "kind": kind, "hw_line": line}
                    if g is not None and s is not None:
                        rec["v"], rec["la"] = feat_of(it["seg"], g)
                        if kind != "cut":
                            samples.append((s["letter"], rec["v"], rec["la"]))
                    out.append(rec)
            it["result"] = out
        log(f"проход {rnd + 2}: обычных {stats['plain']}, склеено из обломков {stats['merged']}, "
            f"разрезано слипшихся {stats['cut']}, лишних пятен {stats['noise']}, "
            f"не найдено букв {stats['missing']}")
    return items


def loo_check(items: list, chunk: int = 512):
    """
    Проверка каждого нового образца без него самого: расстояние до «своих» и до лучшей «чужой» буквы.
    Сравнение идёт порциями, чтобы память не росла квадратично с размером базы.
    """
    recs = [r for it in items for r in it["result"] if r["glyph"] is not None and r["ref"] is not None]
    if not recs:
        return recs
    prior = items[0].get("prior") or []
    V = np.stack([r["v"] for r in recs])
    LA = np.array([r["la"] for r in recs], np.float32)
    Y = [r["ref"]["letter"] for r in recs]
    usable = [i for i, r in enumerate(recs) if r["kind"] != "cut"]
    # опорное множество: пригодные новые образцы + то, что уже лежит в базе
    RV = np.vstack([V[usable]] + ([np.stack([v for _, v, _ in prior])] if prior else []))
    RLA = np.concatenate([LA[usable], np.array([la for _, _, la in prior], np.float32)])
    RY = np.array([Y[i] for i in usable] + [l for l, _, _ in prior])
    self_pos = np.full(len(recs), -1)
    self_pos[usable] = np.arange(len(usable))
    letters = sorted(set(RY.tolist()))
    cols = [np.where(RY == l)[0] for l in letters]
    for a in range(0, len(recs), chunk):
        b = min(len(recs), a + chunk)
        D = 1.0 - V[a:b] @ RV.T + kc.ALPHA * (LA[a:b, None] - RLA[None, :]) ** 2
        rows = np.arange(b - a)
        has_self = self_pos[a:b] >= 0
        D[rows[has_self], self_pos[a:b][has_self]] = np.inf
        best = np.full((b - a, len(letters)), np.inf)
        for li, c in enumerate(cols):
            k = min(3, len(c))
            part = np.partition(D[:, c], k - 1, axis=1)[:, :k]
            fin = np.isfinite(part)
            cnt = fin.sum(axis=1)
            best[:, li] = np.where(cnt > 0, np.where(fin, part, 0.0).sum(axis=1) / np.maximum(cnt, 1), np.inf)
        for row in range(b - a):
            r = recs[a + row]
            d = dict(zip(letters, best[row].tolist()))
            own = d.pop(Y[a + row], np.inf)
            other, d_other = min(d.items(), key=lambda t: t[1], default=(None, np.inf))
            r["d_own"] = None if not np.isfinite(own) else float(own)
            r["d_other"] = None if not np.isfinite(d_other) else float(d_other)
            r["best_other"] = other if np.isfinite(d_other) else None
            r["alone"] = r["d_own"] is None       # единственный образец буквы — сверить не с чем
            r["accepted"] = r["kind"] != "cut" and (
                r["alone"] or (r["d_own"] <= REVIEW_DIST and (r["d_other"] is None or r["d_own"] <= r["d_other"])))
    return recs


# ----------------------------------------------------------------------------
# Сохранение и отчёты
# ----------------------------------------------------------------------------
def save_db(items: list, out_dir: Path, log=print):
    """
    Пишет образцы в папки букв. Заменяются только амуды, которые собирались в этом запуске:
    образцы остальных амудов и всё, что вы добавили или удалили руками, остаётся как есть.
    """
    amudim = {it["amud"] for it in items}
    mine = tuple(f"a{a}_" for a in amudim)
    kept = []
    index_file = out_dir / "index.json"
    if index_file.exists():
        try:
            kept = [r for r in json.loads(index_file.read_text(encoding="utf-8"))
                    if r.get("amud") not in amudim and (out_dir / r["file"]).exists()]
        except (ValueError, OSError, KeyError):
            kept = []
    for base in (out_dir, out_dir / "_review"):
        for letter in kc.HEBREW_LETTERS:
            d = base / letter
            if d.is_dir():
                for p in d.iterdir():
                    if p.name.startswith(mine):
                        p.unlink()
    index = []
    for it in items:
        seg = it["seg"]
        pos_in_line: Counter = Counter()
        for r in it["result"]:
            if r["glyph"] is None or r["ref"] is None:
                continue
            s = r["ref"]
            pos_in_line[r["hw_line"]] += 1
            clean, _ = kc.glyph_patch(seg["gray"], seg["lab"], r["glyph"])
            sub = Path(s["letter"]) if r["accepted"] else Path("_review") / s["letter"]
            name = f"a{s['amud']}_L{r['hw_line'] + 1:02d}_p{pos_in_line[r['hw_line']]:02d}_i{s['index']:05d}.png"
            (out_dir / sub).mkdir(parents=True, exist_ok=True)
            ok, buf = cv2.imencode(".png", clean)
            (out_dir / sub / name).write_bytes(buf.tobytes())
            index.append({
                "file": str(sub / name).replace("\\", "/"), "letter": s["letter"], "accepted": bool(r["accepted"]),
                "amud": s["amud"], "tikkun_line": s["line"], "hw_line": r["hw_line"] + 1, "index": s["index"],
                "word": s["word_text"], "kind": r["kind"], "shem": s["shem"],
                "d_own": None if r["d_own"] is None else round(r["d_own"], 4),
                "d_other": None if r["d_other"] is None else round(r["d_other"], 4),
                "best_other": r["best_other"], "log_aspect": round(float(r["la"]), 4),
            })
    index = sorted(kept + index, key=lambda r: (r["amud"], r["index"]))
    out_dir.mkdir(parents=True, exist_ok=True)
    index_file.write_text(json.dumps(index, ensure_ascii=False, indent=1), encoding="utf-8")
    return index


def _font(size: int):
    from PIL import ImageFont
    for name in ("DejaVuSans.ttf", "arial.ttf", "Arial.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
                 "/System/Library/Fonts/Supplemental/Arial.ttf", "C:/Windows/Fonts/arial.ttf",
                 "/usr/share/fonts/truetype/freefont/FreeSans.ttf"):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            continue
    return None


def save_review(items: list, out_dir: Path, scale: float = 0.5):
    """Картинка на амуд: каждая строка рукописи с рамками, под ней — буквы тикуна. Красным — сомнительные."""
    from PIL import Image, ImageDraw
    out_dir.mkdir(parents=True, exist_ok=True)
    font, small = _font(40), _font(22)
    paths = []
    for it in items:
        seg = it["seg"]
        gray = seg["gray"]
        strips = []
        for li in range(len(seg["lines"])):
            rs = [r for r in it["result"] if r["hw_line"] == li and r["glyph"] is not None]
            if not rs:
                continue
            y0 = max(0, min(r["glyph"]["y0"] for r in rs) - 8)
            y1 = min(gray.shape[0], max(r["glyph"]["y1"] for r in rs) + 8)
            crop = cv2.cvtColor(gray[y0:y1], cv2.COLOR_GRAY2BGR)
            lab = Image.new("RGB", (crop.shape[1], 62), "white")
            dr = ImageDraw.Draw(lab)
            for k, r in enumerate(rs):
                g = r["glyph"]
                xa, xb = g.get("cut", (g["x0"], g["x1"]))
                bad = r["ref"] is None or not r.get("accepted", True)
                col = (0, 0, 230) if bad else ((0, 150, 0), (200, 90, 0))[k % 2]
                cv2.rectangle(crop, (int(xa), g["y0"] - y0), (int(xb), g["y1"] - y0), col, 3 if bad else 2)
                if r["ref"] is not None and font is not None:
                    dr.text(((xa + xb) / 2, 30), r["ref"]["letter"], font=font, anchor="mm",
                            fill=(220, 0, 0) if bad else (0, 0, 0))
            if small is not None:
                dr.text((6, 4), str(li + 1), font=small, fill=(0, 120, 0))
            strips.append(np.vstack([crop, cv2.cvtColor(np.array(lab), cv2.COLOR_RGB2BGR)]))
        img = cv2.resize(np.vstack(strips), None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
        p = out_dir / f"amud_{it['amud']}.jpg"
        ok, buf = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 85])
        p.write_bytes(buf.tobytes())
        paths.append(p)
    return paths


def save_sheet(ktav_dir: Path, out_path: Path, per_letter: int = 36, cell: int = 56):
    """Лист базы: по строке на букву, первые per_letter образцов."""
    from PIL import Image, ImageDraw
    font = _font(34)
    rows = []
    for letter in kc.HEBREW_LETTERS:
        d = ktav_dir / letter
        files = sorted(d.glob("*.png")) if d.exists() else []
        row = np.full((cell, cell * (per_letter + 2), 3), 255, np.uint8)
        head = Image.new("RGB", (cell * 2, cell), (238, 238, 238))
        if font is not None:
            dr = ImageDraw.Draw(head)
            dr.text((cell * 0.55, cell / 2), letter, font=font, fill=(0, 0, 0), anchor="mm")
            dr.text((cell * 1.45, cell / 2), str(len(files)), font=_font(18), fill=(90, 90, 90), anchor="mm")
        row[:, cell * per_letter:] = cv2.cvtColor(np.array(head), cv2.COLOR_RGB2BGR)
        step = max(1, len(files) // per_letter)
        for k, p in enumerate(files[::step][:per_letter]):
            img = cv2.imdecode(np.fromfile(str(p), np.uint8), cv2.IMREAD_GRAYSCALE)
            f = (cell - 6) / max(img.shape)
            img = cv2.resize(img, None, fx=f, fy=f, interpolation=cv2.INTER_AREA)
            x = cell * (per_letter - 1 - k) + (cell - img.shape[1]) // 2   # справа налево
            y = (cell - img.shape[0]) // 2
            row[y:y + img.shape[0], x:x + img.shape[1]] = img[:, :, None]
        rows.append(row)
    sheet = np.vstack(rows)
    ok, buf = cv2.imencode(".jpg", sheet, [cv2.IMWRITE_JPEG_QUALITY, 88])
    out_path.write_bytes(buf.tobytes())


def describe_findings(items: list, rejected: list) -> list:
    """Человеческое описание подозрительных мест: возможные ошибки письма, слипшиеся и нечёткие буквы."""
    out = []
    for it in items:
        for r in it["result"]:
            if r["glyph"] is None and r["ref"] is not None:
                s = r["ref"]
                out.append(f"амуд {s['amud']}, строка рукописи {r['hw_line'] + 1}: НЕ НАЙДЕНА буква «{s['letter']}» "
                           f"слова «{s['word_text']}» — возможно, пропущена")
            elif r["ref"] is None and r["glyph"] is not None:
                out.append(f"амуд {it['amud']}, строка рукописи {r['hw_line'] + 1}: лишний знак, которого нет в тикуне")
    cut_words = {}
    for r in rejected:
        s = r["ref"]
        where = f"амуд {s['amud']}, строка рукописи {r['hw_line'] + 1}, слово «{s['word_text']}»"
        if r["kind"] == "cut":
            cut_words.setdefault(where, []).append(s["letter"])
        elif r["d_other"] is not None and r["d_other"] <= 0.04 and r["d_own"] > kc.WRONG_RATIO * r["d_other"]:
            # выглядит как типичная ДРУГАЯ буква (0.04 — это 99 % разброса «своих» образцов)
            out.append(f"{where}: ВОЗМОЖНАЯ ОШИБКА — на месте «{s['letter']}» написано похожее на «{r['best_other']}» "
                       f"(до «{r['best_other']}» {r['d_other']:.3f}, до «{s['letter']}» {r['d_own']:.3f})")
        else:
            out.append(f"{where}: буква «{s['letter']}» нечёткая, похожа и на «{r['best_other']}» "
                       f"({r['d_other']:.3f} против {r['d_own']:.3f})")
    for where, letters in cut_words.items():
        out.append(f"{where}: буквы {' и '.join('«' + l + '»' for l in letters)} на фото слились — "
                   f"проверьте, не касаются ли они")
    return out


def main():
    console()
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("reference")
    ap.add_argument("photos", nargs="+", help="фото амуда; можно фото.jpg=124")
    ap.add_argument("-o", "--out", default="my_ktav")
    ap.add_argument("--review", default="review")
    args = ap.parse_args()

    ref = load_reference(args.reference)
    photos = []
    for p in args.photos:
        path, _, amud = p.partition("=")
        photos.append((path, int(amud) if amud else None))

    out_dir = Path(args.out)
    items = build(ref, photos, ktav_dir=out_dir)
    recs = loo_check(items)
    save_db(items, out_dir)
    review = save_review(items, Path(args.review))
    save_sheet(out_dir, Path(args.review) / "ktav_sheet.jpg")
    db_counts = Counter(l for l, _, _, _ in kc.load_samples(out_dir))   # заодно обновляет кэш признаков

    acc = [r for r in recs if r["accepted"]]
    rej = [r for r in recs if not r["accepted"]]
    total = sum(1 for it in items for r in it["result"] if r["ref"] is not None)
    print(f"\nбукв в тикуне: {total}; найдено на фото: {len(recs)}; принято в базу: {len(acc)}; "
          f"на ручную проверку (_review): {len(rej)}; всего в базе теперь: {sum(db_counts.values())}")
    cnt = db_counts
    print("образцов по буквам:", "  ".join(f"{l}:{cnt.get(l, 0)}" for l in kc.HEBREW_LETTERS))
    few = [l for l in kc.HEBREW_LETTERS if cnt.get(l, 0) < 5]
    if few:
        print("МАЛО ОБРАЗЦОВ (<5):", " ".join(few), "— для них проверка будет ненадёжной, нужны ещё амуды")
    own = np.array([r["d_own"] for r in acc if r["d_own"] is not None])
    oth = np.array([r["d_other"] for r in acc if r["d_other"] is not None])
    if len(own):
        print(f"расстояние до своих:  медиана {np.median(own):.3f}, 95% {np.percentile(own, 95):.3f}, "
              f"99% {np.percentile(own, 99):.3f}")
        print(f"расстояние до чужих:  медиана {np.median(oth):.3f}, 5% {np.percentile(oth, 5):.3f}, "
              f"1% {np.percentile(oth, 1):.3f}")
    findings = describe_findings(items, rej)
    if findings:
        print("\nЧТО ПОСМОТРЕТЬ НА ПЕРГАМЕНТЕ (в рукописи возможны ошибки; эти буквы в базу не вошли):")
        for line in findings:
            print("   " + line)
        (Path(args.review) / "findings.txt").write_text("\n".join(findings) + "\n", encoding="utf-8")
    print("просмотр разметки:", ", ".join(str(p) for p in review), "и", Path(args.review) / "ktav_sheet.jpg")


if __name__ == "__main__":
    sys.exit(main())
