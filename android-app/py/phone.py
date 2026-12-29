"""
Проверка по фото внутри приложения «Кабинет софера».

Телефон выполняет тот же код, что и программа на компьютере (check_photo.py, ktav_core.py, build_ktav_db.py,
reference.py), — Python в WebAssembly (Pyodide). Этот файл — только связка: принимает байты снимка, отдаёт
результат словарём без слов (коды находок), чтобы приложение показало его на своём языке.
База почерка: встроенная (ktav.npz, собирается из my_ktav/ при сборке приложения) плюс буквы, которые софер
подтвердил в самом приложении (хранятся в телефоне, передаются сюда при запуске).
"""
import json
import os
import shutil

import cv2
import numpy as np

import check_photo as cp
import ktav_core as kc
from reference import load_reference

LEARN_DIR = "/learned"
MARK_SIDE = 2200            # размеченный снимок не шире и не выше этого
S = {"torah": None, "db": None, "res": None, "image": b"", "pngs": {}}


def _db(ktav_path: str, learned) -> kc.KtavDB:
    with np.load(ktav_path, allow_pickle=False) as z:
        if int(z["version"]) != kc.DESC_VERSION:
            raise RuntimeError("база почерка собрана другой версией программы")
        letters, V, LA = z["letters"].tolist(), z["V"].astype(np.float32), z["LA"].astype(np.float32)
    db = kc.KtavDB.from_samples(list(zip(letters, V, LA)))
    for letter, png, *rest in learned:
        img = cv2.imdecode(np.frombuffer(bytes(png), np.uint8), cv2.IMREAD_GRAYSCALE)
        if img is not None and letter in kc.HEBREW_LETTERS:
            v, la = kc.descriptor(kc.ink_from_gray(img))
            db.add(letter, v, la)
            if rest and rest[0]:           # большая буква — запоминается ещё и отдельно
                cp.add_large(db, letter, v, la)
    return db


def init(ref_path: str, ktav_path: str, learned=()) -> str:
    """
    learned: [(буква, PNG)] или [(буква, PNG, большая?)] — образцы, добавленные софером в приложении (хранятся в телефоне, IndexedDB).
    Файлы в LEARN_DIR — только перевалочные: после перечитывания базы их не остаётся, иначе повторное обучение
    тем же снимком (та же метка, те же имена файлов) не дало бы «новых» файлов. Последний разбор (res) остаётся
    на экране, но его буквы снова можно добавить.
    """
    if S["torah"] is None:
        S["torah"] = load_reference(ref_path)
    S["db"] = _db(ktav_path, [tuple(x) for x in learned])
    shutil.rmtree(LEARN_DIR, ignore_errors=True)
    os.makedirs(LEARN_DIR, exist_ok=True)
    if S["res"] is not None:
        S["res"].pop("learned", None)
    return coverage()


def coverage() -> str:
    return json.dumps({"coverage": cp.coverage(S["db"]), "target": cp.TARGET_SAMPLES, "total": len(S["db"])})


def check(data, what: str = "") -> str:
    """data — байты снимка (JPEG/PNG); what: "" — определить, "mezuzah" или номер амуда."""
    bgr = cv2.imdecode(np.frombuffer(bytes(data), np.uint8), cv2.IMREAD_COLOR)
    if bgr is None:
        raise ValueError("not an image")
    res = cp.run_check(bgr, S["torah"], S["db"], "mezuzah" if what == "mezuzah" else int(what) if what else None,
                       log=lambda *a: None)
    S["res"] = res
    seg = res["item"]["seg"]
    gray = seg["gray"]
    k = min(1.0, MARK_SIDE / max(gray.shape))
    small = cv2.resize(gray, None, fx=k, fy=k, interpolation=cv2.INTER_AREA) if k < 1 else gray
    S["image"] = cv2.imencode(".jpg", small, [cv2.IMWRITE_JPEG_QUALITY, 82])[1].tobytes()
    marks = []
    for r in res["recs"]:
        g = r["glyph"]
        if g is None:
            continue
        xa, xb = g.get("cut", (g["x0"], g["x1"]))
        v = r["verdict"] if r["ref"] is not None else "extra"
        marks.append([round(float(xa) * k), round(g["y0"] * k), round(float(xb) * k), round(g["y1"] * k),
                      "ok" if v == "ok" and r.get("accepted", True) else "bad" if v in ("wrong", "extra") or
                      not r.get("accepted", True) and v == "ok" else "unsure",
                      r["ref"]["letter"] if r["ref"] is not None else ""])
    doubt = cp.doubtful(res)
    for d in doubt:        # рамка буквы на уменьшенном снимке — чтобы показать её в слове, а не только вырезкой
        g = res["recs"][d["i"]]["glyph"]
        xa, xb = g.get("cut", (g["x0"], g["x1"]))
        d["box"] = [round(float(xa) * k), round(g["y0"] * k), round(float(xb) * k), round(g["y1"] * k)]
    S["pngs"] = {d["i"]: d.pop("png") for d in doubt}
    sm = res["summary"]
    mez = res["name"] == "мезуза"
    return json.dumps({
        "kind": "mezuzah" if mez else "amud", "amud": None if mez else int(res["item"]["amud"]),
        "lines": len(seg["lines"]), "letters": sm["letters"], "ok": sm["ok"], "poor": bool(res["poor"]),
        "seen": sm["found"],        # букв эталона, найденных на фото (остальные — пропущены или слились)
        "found": res["found"], "marks": marks, "w": int(small.shape[1]), "h": int(small.shape[0]),
        "doubtful": doubt,
        "n_ok": len(cp.confirmed(res)),     # столько букв добавит «Добавить подтверждённые буквы в базу»
    }, ensure_ascii=False)


def image() -> bytes:
    return S["image"]


def glyph(i: int) -> bytes:
    return S["pngs"][int(i)]


SHEET_W, CELL_H, CELL_GAP = 720, 64, 6
SHEET_ORDER = "אבגדהוזחטיכךלמםנןסעפףצץקרשת"
SHEET_COLOR = {"unsure": (0, 138, 224), "bad": (32, 45, 217)}   # BGR: оранжевая и красная рамки


def _verdict(r) -> str:
    v = r["verdict"] if r["ref"] is not None else "extra"
    if v == "ok" and r.get("accepted", True):
        return "ok"
    return "bad" if v in ("wrong", "extra") or (not r.get("accepted", True) and v == "ok") else "unsure"


def _sheet(cells) -> bytes:
    """Вырезки букв одной высоты, уложенные строками справа налево (как читается текст). -> JPEG."""
    rows, row, w = [], [], CELL_GAP
    for c in cells:
        if row and w + c.shape[1] + CELL_GAP > SHEET_W:
            rows.append(row)
            row, w = [], CELL_GAP
        row.append(c)
        w += c.shape[1] + CELL_GAP
    if row:
        rows.append(row)
    img = np.full((len(rows) * (CELL_H + CELL_GAP) + CELL_GAP, SHEET_W, 3), 255, np.uint8)
    for i, row in enumerate(rows):
        x, y = SHEET_W - CELL_GAP, CELL_GAP + i * (CELL_H + CELL_GAP)
        for c in row:
            x -= c.shape[1]
            img[y:y + CELL_H, x:x + c.shape[1]] = c
            x -= CELL_GAP
    return cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 85])[1].tobytes()


def sheets() -> str:
    """
    Полный отчёт: все буквы последней проверки, разложенные по алфавиту, — листом вырезок на каждую букву
    (по порядку текста). Сомнительные обведены оранжевым, с возможной ошибкой — красным. Лишние знаки — лист "".
    -> [{"letter", "n", "unsure", "bad"}]; сами листы (JPEG) — sheet(letter).
    """
    res = S["res"]
    if res is None:
        raise ValueError("no check")
    seg = res["item"]["seg"]
    by = {}
    for r in res["recs"]:
        g = r["glyph"]
        if g is None:
            continue
        clean, _ = kc.glyph_patch(seg["gray"], seg["lab"], g)
        h, w = clean.shape[:2]
        if h < 2 or w < 2:
            continue
        k = (CELL_H - 8) / h
        cw = int(max(8, min(SHEET_W - 4 * CELL_GAP, round(w * k))))
        cell = np.full((CELL_H, cw + 8, 3), 255, np.uint8)
        cell[4:CELL_H - 4, 4:cw + 4] = cv2.cvtColor(cv2.resize(clean, (cw, CELL_H - 8), interpolation=cv2.INTER_AREA),
                                                    cv2.COLOR_GRAY2BGR)
        v = _verdict(r)
        cv2.rectangle(cell, (0, 0), (cell.shape[1] - 1, CELL_H - 1), SHEET_COLOR.get(v, (225, 225, 225)),
                      1 if v == "ok" else 3)
        o = by.setdefault(r["ref"]["letter"] if r["ref"] is not None else "", {"cells": [], "unsure": 0, "bad": 0})
        o["cells"].append(cell)
        if v != "ok":
            o[v] += 1
    S["sheets"] = {l: _sheet(o["cells"]) for l, o in by.items()}
    order = [l for l in SHEET_ORDER if l in by] + [l for l in by if l and l not in SHEET_ORDER] + ([""] if "" in by else [])
    missing = sum(1 for r in res["recs"] if r["glyph"] is None and r["ref"] is not None)
    return json.dumps({"missing": missing, "letters": [{"letter": l, "n": len(by[l]["cells"]), "unsure": by[l]["unsure"],
                                                        "bad": by[l]["bad"]} for l in order]}, ensure_ascii=False)


def sheet(letter: str) -> bytes:
    return S["sheets"][letter]


SETUP_MIN = 500             # из настроечной мезузы (713 букв) должно набраться не меньше стольких образцов
SETUP_BROKEN = 6            # и не больше стольких несошедшихся слов — иначе снимок или мезуза не годятся


def aligned(res: dict) -> list:
    """
    Буквы, которые встали на место тикуна однозначно: в слове столько же знаков, сколько букв, буква не
    разрезана и не склеена. Метка берётся из тикуна, а не из сверки с базой, — поэтому так можно выучить и
    почерк, совсем не похожий на встроенный. Годится только для проверенной мезузы без ошибок.
    """
    return [i for i, r in enumerate(res["recs"]) if r["glyph"] is not None and r["ref"] is not None
            and r["kind"] == "plain" and r["n_glyphs"] == r["n_letters"]]


def setup_fit() -> str:
    """Годится ли последний снимок для настройки почерка. -> {"ok", "why", "n"}; why: kind / poor / broken / few."""
    res = S["res"]
    n = len(aligned(res))
    why = ("kind" if res["name"] != "мезуза" else "poor" if res["poor"] else
           "broken" if res["summary"]["broken"] > SETUP_BROKEN else "few" if n < SETUP_MIN else "")
    return json.dumps({"ok": not why, "why": why, "n": n})


def learn(which, tag: str) -> str:
    """
    which: JSON-список номеров букв, "ok" (подтверждённые программой) или "aligned" (все буквы, вставшие на место
    тикуна, — настройка почерка по проверенной мезузе). -> [{"letter", "path"}] — новые образцы (PNG лежат по path).
    """
    which = which if which == "ok" else aligned(S["res"]) if which == "aligned" else [int(i) for i in json.loads(which)]
    if S["res"] is None:
        raise ValueError("no check")
    cp.forget(LEARN_DIR, tag)      # тот же снимок второй раз: старые файлы этой метки — прочь, иначе их не видно как новые
    before = {os.path.join(d, f) for d, _, fs in os.walk(LEARN_DIR) for f in fs}
    n = cp.learn(S["res"], S["db"], LEARN_DIR, which, tag)
    new = sorted({os.path.join(d, f) for d, _, fs in os.walk(LEARN_DIR) for f in fs} - before)
    return json.dumps({"added": n, "files": [{"letter": os.path.basename(os.path.dirname(p)), "path": p,
                                              "large": p.endswith("L.png")} for p in new]}, ensure_ascii=False)
