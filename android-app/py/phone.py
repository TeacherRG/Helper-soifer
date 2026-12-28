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
    for letter, png in learned:
        img = cv2.imdecode(np.frombuffer(bytes(png), np.uint8), cv2.IMREAD_GRAYSCALE)
        if img is not None and letter in kc.HEBREW_LETTERS:
            db.add(letter, *kc.descriptor(kc.ink_from_gray(img)))
    return db


def init(ref_path: str, ktav_path: str, learned=()) -> str:
    """
    learned: [(буква, PNG)] — образцы, добавленные софером в приложении (хранятся в телефоне, IndexedDB).
    Файлы в LEARN_DIR — только перевалочные: после перечитывания базы их не остаётся, иначе повторное обучение
    тем же снимком (та же метка, те же имена файлов) не дало бы «новых» файлов. Последний разбор (res) остаётся
    на экране, но его буквы снова можно добавить.
    """
    if S["torah"] is None:
        S["torah"] = load_reference(ref_path)
    S["db"] = _db(ktav_path, [(l, p) for l, p in learned])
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
    S["pngs"] = {d["i"]: d.pop("png") for d in doubt}
    sm = res["summary"]
    mez = res["name"] == "мезуза"
    return json.dumps({
        "kind": "mezuzah" if mez else "amud", "amud": None if mez else int(res["item"]["amud"]),
        "lines": len(seg["lines"]), "letters": sm["letters"], "ok": sm["ok"], "poor": bool(res["poor"]),
        "found": res["found"], "marks": marks, "w": int(small.shape[1]), "h": int(small.shape[0]),
        "doubtful": doubt,
        "n_ok": sum(1 for r in res["recs"] if r["verdict"] == "ok" and r["kind"] == "plain"),
    }, ensure_ascii=False)


def image() -> bytes:
    return S["image"]


def glyph(i: int) -> bytes:
    return S["pngs"][int(i)]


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
    return json.dumps({"added": n, "files": [{"letter": os.path.basename(os.path.dirname(p)), "path": p}
                                             for p in new]}, ensure_ascii=False)
