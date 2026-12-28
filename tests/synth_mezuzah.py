"""
Пробная мезуза для автотестов: «фото», собранное из образцов почерка my_ktav/ в 22 строки тикуна.
В текст можно внести ошибки софера — проверка должна найти каждую.

    errors: [("swap", слово, буква, на_что), ("drop", слово, буква), ("add", слово, перед_буквой, что),
             ("dropword", слово, 0), ("dupword", слово, 0)]      # слово — номер слова в мезузе с нуля
"""
import json
import random
from pathlib import Path

import cv2
import numpy as np

import check_photo as cp
import ktav_core as kc
from reference import load_reference

ROOT = Path(__file__).resolve().parent.parent
KTAV = ROOT / "my_ktav"


def _index():
    return [r for r in json.loads((KTAV / "index.json").read_text(encoding="utf-8")) if r["accepted"]]


def db_without(amud: int, drop_letters: str = "") -> kc.KtavDB:
    """База почерка без образцов одного амуда (из них собрана пробная мезуза) и без указанных букв."""
    samples = []
    for r in _index():
        if r["amud"] == amud or r["letter"] in drop_letters:
            continue
        img = cv2.imdecode(np.fromfile(str(KTAV / r["file"]), np.uint8), cv2.IMREAD_GRAYSCALE)
        v, la = kc.descriptor(kc.ink_from_gray(img))
        samples.append((r["letter"], v, la))
    return kc.KtavDB.from_samples(samples)


def compose(src_amud: int = 126, errors=(), seed: int = 1, shrink: float = 0.33, margin: int = 0):
    """-> (изображение BGR, список внесённых ошибок словами)."""
    rng = random.Random(seed)
    mez = cp.mezuzah_reference(load_reference(ROOT / "reference.json"))
    plain = [r for r in _index() if r["kind"] == "plain"]
    by: dict = {}
    for r in [r for r in plain if r["amud"] == src_amud] + plain:      # буквы, которых нет в этом амуде, — из других
        by.setdefault(r["letter"], []).append(r["file"])

    def glyph(letter):
        g = cv2.imdecode(np.fromfile(str(KTAV / rng.choice(by[letter][:40])), np.uint8), cv2.IMREAD_GRAYSCALE)
        return g[4:-4, 4:-4]

    words = [[it["letter"] for it in w] for w in mez.words(1)]
    log = []
    for kind, wi, li, *rest in errors:
        w = words[wi]
        if kind == "swap":
            log.append(f"{''.join(w)}: {w[li]} -> {rest[0]}")
            w[li] = rest[0]
        elif kind == "drop":
            log.append(f"{''.join(w)}: пропущена {w[li]}")
            del w[li]
        elif kind == "add":
            log.append(f"{''.join(w)}: лишняя {rest[0]}")
            w.insert(li, rest[0])
        elif kind == "dropword":
            log.append(f"пропущено слово {''.join(w)}")
            words[wi] = None
        elif kind == "dupword":
            log.append(f"дважды слово {''.join(w)}")
            words[wi] = w + [None] + w
    hs = [cv2.imdecode(np.fromfile(str(KTAV / f), np.uint8), cv2.IMREAD_GRAYSCALE).shape[0] - 8 for f in by["ב"][:20]]
    body = int(np.median(hs))
    pitch, gap_l, gap_w = int(body * 2.6), int(body * 0.10), int(body * 0.55)
    lines, k = [], 0
    for cnt in cp.MEZUZAH_LINES:
        ln = []
        for w in words[k:k + cnt]:
            if w is None:
                continue
            cur = []
            for letter in w:
                if letter is None:
                    ln.append(cur)
                    cur = []
                else:
                    cur.append(letter)
            ln.append(cur)
        lines.append(ln)
        k += cnt
    glyphs = [[[glyph(l) for l in w] for w in ln] for ln in lines]
    natural = lambda gl: sum(g.shape[1] + gap_l + 1 for w in gl for g in w)
    width = max(natural(gl) + gap_w * (len(gl) - 1) for gl in glyphs)
    W, H = int(46 * body * 1.45) + 400, pitch * (len(lines) + 3)
    img = np.full((H, W), 255, np.uint8)
    for k, (ln, gl) in enumerate(zip(lines, glyphs)):
        indent = int(body * 7) if k == 6 else 0                      # סתומה перед «והיה אם שמע»
        gw = gap_w if k in (5, 21) else max(gap_w, (width - indent - natural(gl)) // max(1, len(gl) - 1))
        x, y = W - 200 - indent, pitch * (k + 1) + pitch // 2
        for w, wl in zip(gl, ln):
            for g, letter in zip(w, wl):
                h, wd = g.shape
                yy = y + body - h if letter == "ל" else y + rng.randint(-2, 2)
                x -= wd
                reg = img[yy:yy + h, x:x + wd]
                np.minimum(reg, g, out=reg)
                x -= gap_l + rng.randint(0, 3)
            x -= gw
    if margin:
        img = cv2.copyMakeBorder(img, margin, margin, margin, margin, cv2.BORDER_CONSTANT, value=255)
        H, W = img.shape
    bg = np.full((H, W, 3), (196, 214, 226), np.float32)
    yy, xx = np.mgrid[0:H, 0:W]
    bg *= (0.92 + 0.08 * np.cos(xx / W * 2.1) * np.cos(yy / H * 1.7))[..., None]
    a = (img.astype(np.float32) / 255)[..., None]
    out = bg * a + np.array((30, 28, 26), np.float32) * (1 - a)
    out += np.random.default_rng(seed).normal(0, 3, out.shape)
    out = np.clip(out, 0, 255).astype(np.uint8)
    if shrink != 1.0:
        out = cv2.resize(out, None, fx=shrink, fy=shrink, interpolation=cv2.INTER_AREA)
    return cv2.GaussianBlur(out, (0, 0), 0.7), log
