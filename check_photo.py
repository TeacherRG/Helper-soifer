#!/usr/bin/env python3
"""
Проверка готовой работы по одному фото: мезуза или амуд свитка целиком, сверка с эталоном по базе почерка.

    python check_photo.py мезуза.jpg                # что на фото — мезуза или какой амуд — программа находит сама
    python check_photo.py мезуза.jpg --mezuzah      # это мезуза
    python check_photo.py амуд.jpg --amud 124       # это амуд 124
    python check_photo.py фото.jpg --reference свой_эталон.json

На фото — вся мезуза (или один амуд) целиком, снято сверху, резко, без бликов; исходный файл камеры.
Почерк должен быть уже разобран (папка my_ktav/, см. build_ktav_db.py): буквы сравниваются с образцами
этого софера.

Что получается: папка check/ с размеченным фото и списком мест, которые надо посмотреть на пергаменте:
не та буква, пропущенная буква, лишний знак, слипшиеся буквы, сомнительный пробел.

Программа сверяет, ТЕ ЛИ буквы написаны и все ли на месте. Кашерность формы (ножки, таги, пропорции),
порядок письма и оборот мезузы она не оценивает и проверку магиа не заменяет.

Эталон мезузы — Дварим 6:4–9 и 11:13–21 (713 букв) — берётся из эталона свитка reference.json; деление
на 22 строки — по тикуну мезузы. Если строки на фото начинаются не с тех слов, это будет в отчёте.
"""
import argparse
import sys
from collections import Counter
from pathlib import Path

import cv2
import numpy as np

import build_ktav_db as bk
import ktav_core as kc
from reference import FORMAT, Reference, console, load_reference, make_line

MEZUZAH_LETTERS = 713
_SHEMA = ("שמעישראליהוהאלהינויהוהאחד", "ובשעריך")
_VEHAYA = ("והיהאםשמעתשמעו", "כימיהשמיםעלהארץ")
# Сколько слов в каждой из 22 строк мезузы по тикуну (строка 1 — «שמע … ואהבת את», строка 22 — «על הארץ»);
# строка 7 «והיה אם שמע» начинается после пропуска פרשה סתומה.
MEZUZAH_LINES = (8, 9, 9, 7, 8, 7, 8, 8, 8, 7, 7, 7, 8, 9, 9, 9, 9, 8, 7, 8, 8, 2)
TARGET_SAMPLES = 30        # столько образцов каждой буквы — и точность сверки дальше почти не растёт (см. README)
MIN_SAMPLES = 5            # меньше образцов буквы в базе — её сверка ненадёжна
NOISE_H = 0.45             # «лишний знак» ниже этой доли высоты буквы — точка или соринка, в отчёт не идёт


# ----------------------------------------------------------------------------
# Эталон мезузы
# ----------------------------------------------------------------------------
def mezuzah_reference(torah: Reference) -> Reference:
    """Текст мезузы как эталон из одного «амуда» в 22 строки тикуна; перед «והיה אם שמע» — סתומה."""
    s = torah.letters
    spans = []
    for head, tail in (_SHEMA, _VEHAYA):
        a = s.find(head)
        b = s.find(tail, a)
        if a < 0 or b < 0:
            raise RuntimeError("в эталоне свитка не найден текст мезузы (Дварим 6:4–9 и 11:13–21)")
        spans.append((a, b + len(tail)))
    if sum(b - a for a, b in spans) != MEZUZAH_LETTERS:
        raise RuntimeError("текст мезузы в эталоне свитка не сходится по числу букв (должно быть 713)")
    words = []
    for a, b in spans:
        for i in range(a, b):
            it = torah[i]
            if it["word_start"]:
                words.append([])
            k = it["shem_kind"]
            words[-1].append({"letter": it["letter"], "shem": it["shem"], "shem_b": k == 2, "shem_c": k == 3,
                              "large": it["large"], "small": it["small"], "dotted": it["dotted"], "ktia": it["ktia"]})
    if len(words) != sum(MEZUZAH_LINES):
        raise RuntimeError("текст мезузы в эталоне свитка не сходится по числу слов (должно быть 170)")
    lines, k = [], 0
    for n, cnt in enumerate(MEZUZAH_LINES, 1):
        lines.append(make_line(n, words[k:k + cnt], {0: "setuma"} if n == 7 else {}))
        k += cnt
    return Reference({"format": FORMAT, "sources": ["мезуза: " + ", ".join(torah.sources)],
                      "amudim": [{"amud": 1, "lines": lines}]})


# ----------------------------------------------------------------------------
# Сверка
# ----------------------------------------------------------------------------
def _letterlike(g: dict, body_h: float) -> bool:
    h, w = g["y1"] - g["y0"], g["x1"] - g["x0"]
    return h <= 2.5 * body_h and w <= 6 * body_h      # мелкое не трогаем: это י и обломки букв


def segment(bgr: np.ndarray) -> dict:
    """
    Как kc.segment_column, но для фото, где вокруг текста есть посторонее (край листа, стол, ткань, тень):
      * из двух «строк» ближе 0.6 шага остаётся та, что длиннее (большая буква и высокие таги дают ложную строку);
      * строка, в которой почти нет знаков размером с букву, — не текст (край листа, фактура фона);
      * знаки, не похожие размером на букву (длинная тень, линия разметки), и знаки далеко от строки убираются.
    """
    gray, bw, box, scale = kc.prepare_column(bgr)
    lines, pitch = kc.find_lines(bw)
    ys = [float(np.mean(l["ys"])) for l in lines]
    keep = []
    for i in sorted(range(len(lines)), key=lambda i: -len(lines[i]["xs"])):
        if all(abs(ys[i] - ys[j]) > 0.6 * pitch for j in keep):
            keep.append(i)
    lines = [lines[i] for i in sorted(keep)]
    bw = kc.split_tall_components(bw, lines, pitch)
    lab, comps = kc.components(bw)
    big = [c["h"] for c in comps if c["area"] > 80]
    body_h = float(np.median(big)) if big else pitch / 2

    def glyphs_of(lines_):
        out = []
        for ln, lc in zip(lines_, kc.assign_to_lines(comps, lines_, pitch)):
            # до склейки частей буквы: длинная тонкая черта (тень края, линия разметки) и пятна далеко от строки
            # иначе «склеивают» соседние буквы в один знак
            lc = [c for c in lc if not (c["w"] > 3 * body_h and c["h"] < 0.35 * body_h)
                  and c["h"] <= 2.5 * body_h and c["w"] <= 7 * body_h
                  and abs(c["cy"] - kc.line_y_at(ln, c["cx"])) < 0.75 * pitch]
            gl = [g for g in kc.group_glyphs(lc, body_h) if _letterlike(g, body_h) and
                  abs((g["y0"] + g["y1"]) / 2 - kc.line_y_at(ln, (g["x0"] + g["x1"]) / 2)) < 0.6 * pitch]
            out.append(gl)
        return out

    first = glyphs_of(lines)
    body = [g["y1"] - g["y0"] for gl in first for g in gl]
    if body:
        body_h = float(np.median(body))
    typical = lambda gl: [g for g in gl if 0.6 * body_h <= g["y1"] - g["y0"] <= 2.2 * body_h]
    # поля столбца — по полным строкам (текст выровнен по обоим краям); что за полями — не текст
    full = [gl for gl in first if len(typical(gl)) >= 0.6 * float(np.median([len(typical(x)) for x in first]))]
    H, W = bw.shape
    edge_l = edge_r = None

    def fit_edge(pts):
        """
        Прямая x(y) по краям строк (кадр бывает с наклоном, поле — не вертикаль): та, на которую ложится больше
        всего строк. Короткие строки и отступы (внутрь), край листа и пятна за полем (наружу) в расчёт не идут.
        """
        ys_, xs_ = np.array([p[0] for p in pts], float), np.array([p[1] for p in pts], float)
        best, best_in = None, None
        for i in range(len(pts)):
            for j in range(i + 1, len(pts)):
                if abs(ys_[j] - ys_[i]) < 3 * pitch:
                    continue
                k = (xs_[j] - xs_[i]) / (ys_[j] - ys_[i])
                near = np.abs(xs_ - (xs_[i] + k * (ys_ - ys_[i]))) < 0.4 * body_h
                if best_in is None or near.sum() > best_in.sum():
                    best, best_in = (k, xs_[i] - k * ys_[i]), near
        if best_in is None or best_in.sum() < 3:
            return (0.0, float(np.median(xs_)))
        # лист бывает выгнут, и поле идёт дугой: по строкам рядом с найденной прямой — плавная кривая
        k, b0 = best
        close = np.abs(xs_ - (k * ys_ + b0)) < 0.9 * body_h
        return tuple(np.polyfit(ys_[close], xs_[close], 2 if close.sum() >= 8 else 1))

    if len(full) >= 4:
        cy = lambda gl: float(np.median([(g["y0"] + g["y1"]) / 2 for g in gl]))
        edge_l = fit_edge([(cy(gl), min(g["x0"] for g in gl)) for gl in full])
        edge_r = fit_edge([(cy(gl), max(g["x1"] for g in gl)) for gl in full])
        # за полями — край листа и его тень: стираем, чтобы они не срастались с крайними буквами строк
        rows = np.arange(H, dtype=np.float32)[:, None]
        cols = np.arange(W, dtype=np.float32)[None, :]
        bw[(cols < np.polyval(edge_l, rows) - 0.7 * body_h) | (cols > np.polyval(edge_r, rows) + 0.7 * body_h)] = 0
        lab, comps = kc.components(bw)
        first = glyphs_of(lines)
    xa = 0.0 if edge_l is None else float(np.polyval(edge_l, H / 2))
    xb = float(W) if edge_r is None else float(np.polyval(edge_r, H / 2))
    inside = lambda gl: gl
    good = []
    for ln, lc, gl in zip(lines, kc.assign_to_lines(comps, lines, pitch), first):
        raw = inside(kc.group_glyphs(lc, body_h))
        ok = typical(inside(gl))
        # строка пишется от правого поля: кучка пятен у левого края — не строка
        from_right = max((g["x1"] for g in ok), default=0) >= xa + 0.5 * (xb - xa)
        # буквы в строке стоят плотно; редкие пятна по всей ширине — фактура фона
        span = max((g["x1"] for g in ok), default=0) - min((g["x0"] for g in ok), default=0)
        dense = sum(g["x1"] - g["x0"] for g in ok) >= 0.3 * max(span, 1)
        if len(ok) >= 4 and len(ok) >= 0.6 * len(raw) and from_right and dense:
            good.append(ln)
    if good:
        lines = good
    glyph_lines = [inside(gl) for gl in glyphs_of(lines)]
    return {"gray": gray, "bw": bw, "lab": lab, "box": box, "scale": scale, "lines": lines, "pitch": pitch,
            "body_h": body_h, "glyph_lines": glyph_lines}


def crop_text_block(bgr: np.ndarray) -> np.ndarray:
    """
    Обрезает фото до блока текста с полями. Мезузу часто снимают с большим запасом стола вокруг; поиск столбца
    рассчитан на амуд во весь кадр и при широких полях срезает края строк.
    """
    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY) if bgr.ndim == 3 else bgr
    h, w = gray.shape
    f = 1000.0 / max(h, w)
    small = cv2.resize(gray, None, fx=f, fy=f, interpolation=cv2.INTER_AREA) if f < 1 else gray
    f = small.shape[0] / h
    bw = (kc.binarize(kc.normalize_gray(small)) > 0).astype(np.float32)
    k = max(15, int(0.04 * max(small.shape))) | 1
    dens = cv2.blur(bw, (k, k))
    n, lab, stats, _ = cv2.connectedComponentsWithStats((dens > 0.06).astype(np.uint8))
    if n < 2:
        return bgr
    areas = stats[1:, cv2.CC_STAT_AREA]
    keep = [1 + i for i in range(n - 1) if areas[i] >= 0.1 * areas.max()]      # куски одного текста, не соринки
    x = min(stats[i, cv2.CC_STAT_LEFT] for i in keep)
    y = min(stats[i, cv2.CC_STAT_TOP] for i in keep)
    bw_ = max(stats[i, cv2.CC_STAT_LEFT] + stats[i, cv2.CC_STAT_WIDTH] for i in keep) - x
    bh = max(stats[i, cv2.CC_STAT_TOP] + stats[i, cv2.CC_STAT_HEIGHT] for i in keep) - y
    if bw_ * bh < 0.03 * small.shape[0] * small.shape[1]:
        return bgr
    mx, my = int(0.06 * bw_), int(0.08 * bh)
    x0, y0 = int(max(0, x - mx) / f), int(max(0, y - my) / f)
    x1, y1 = int(min(small.shape[1], x + bw_ + mx) / f), int(min(small.shape[0], y + bh + my) / f)
    return np.ascontiguousarray(bgr[y0:y1, x0:x1])


def locate(seg: dict, torah: Reference, what):
    """Что на фото. what: "mezuzah", номер амуда или None (выбрать самому). -> (item, эталон, название)."""
    if what == "mezuzah" or what is None:
        mez = mezuzah_reference(torah)
        it_m = bk.match_photo(seg, mez, 1)
        if what == "mezuzah":
            return it_m, mez, "мезуза"
    it_t = bk.match_photo(seg, torah, what)
    if what is None and it_m["cost"] <= it_t["cost"]:
        return it_m, mez, "мезуза"
    return it_t, torah, f"амуд {it_t['amud']}"


SAME_ABS, SAME_RATIO = 0.05, 2.0


def same_as_sample(db: kc.KtavDB, v, la, letter: str) -> bool:
    """
    Буква почти совпала с одним из образцов этой буквы и вдвое дальше от любого образца других букв.
    Обычная сверка усредняет три ближайших образца, поэтому редкую форму (большая ד, растянутая буква),
    которую софер подтвердил один-два раза, она бы не признала.
    """
    if letter not in db.V:
        return False
    own = float((1.0 - db.V[letter] @ v + kc.ALPHA * (db.LA[letter] - la) ** 2).min())
    if own > SAME_ABS:
        return False
    other = min((float((1.0 - db.V[l] @ v + kc.ALPHA * (db.LA[l] - la) ** 2).min()) for l in db.V if l != letter),
                default=1.0)
    return own * SAME_RATIO < other


LARGE_ABS = 0.12           # большая буква (ע в «שמע», ד в «אחד») узнаётся по своим, отдельно запомненным образцам


def same_as_large(db: kc.KtavDB, v, la, letter: str) -> bool:
    """
    Большие буквы запоминаются отдельно (db.large): с обычными образцами они не сходятся из-за пропорций и тагов,
    и без этого каждая проверка просила бы смотреть их глазами. Буква принята, если она близка к запомненной
    большой букве софера и ближе к ней, чем к любому образцу другой буквы.
    """
    big = getattr(db, "large", {}).get(letter)
    if not big:
        return False
    own = min(float(1.0 - bv @ v + kc.ALPHA * (bla - la) ** 2) for bv, bla in big)
    if own > LARGE_ABS:
        return False
    other = min((float((1.0 - db.V[l] @ v + kc.ALPHA * (db.LA[l] - la) ** 2).min()) for l in db.V if l != letter),
                default=1.0)
    return own < other


def add_large(db: kc.KtavDB, letter: str, v, la) -> None:
    if not hasattr(db, "large"):
        db.large = {}
    db.large.setdefault(letter, []).append((np.asarray(v, np.float32), float(la)))


def check(seg: dict, item: dict, db: kc.KtavDB) -> list:
    """Буква за буквой: глиф фото <-> буква эталона и вердикт базы почерка. -> записи в порядке письма."""
    counts = db.counts()
    out = []
    for bi, ((a, b, c, d), (line, gl, ls)) in enumerate(zip(item["blocks"], bk.block_items(item))):
        res, _ = bk.align_block(seg, db, gl, ls)
        spacing = None
        if gl and ls and (b - a) != (d - c):
            spacing = "split" if (b - a) > (d - c) else "joined"
        for g, s, cost, kind in res:
            r = {"glyph": g, "ref": s, "kind": kind, "hw_line": line, "spacing": spacing, "accepted": True,
                 "block": bi, "n_glyphs": len(gl), "n_letters": len(ls)}
            if g is not None:
                r["hw_line"] = line_of(seg, g, line)
            if g is None:
                r["verdict"] = "missing"
            elif s is None:
                small = (g["y1"] - g["y0"]) < NOISE_H * seg["body_h"]
                r["verdict"] = "speck" if small else "extra"
                r["accepted"] = small
            else:
                v, la = bk.feat_of(seg, g)
                ck = db.check(v, la, s["letter"])
                # растянутая буква (ими выравнивают строку; большая ד в «אחד»): пропорции не как в базе,
                # сравниваем только форму — так, будто буква обычной ширины
                wide = la - db.la_median(s["letter"])
                if ck["verdict"] != "ok" and wide > 0.35:
                    ck2 = db.check(v, la, s["letter"], la_bias=wide)
                    if ck2["verdict"] == "ok":
                        ck = ck2
                if ck["verdict"] != "ok" and same_as_sample(db, v, la, s["letter"]):
                    ck = dict(ck, verdict="ok")
                if ck["verdict"] != "ok" and s["large"] and same_as_large(db, v, la, s["letter"]):
                    ck = dict(ck, verdict="ok")
                r.update(ck)
                r["few"] = counts.get(s["letter"], 0) < MIN_SAMPLES
                r["accepted"] = ck["verdict"] == "ok"
            out.append(r)
    return out


def line_of(seg: dict, glyph: dict, default: int) -> int:
    """Строка рукописи, в которой стоит глиф (блок выравнивания может захватывать две строки)."""
    cy, cx = (glyph["y0"] + glyph["y1"]) / 2, (glyph["x0"] + glyph["x1"]) / 2
    best, bd = default, float("inf")
    for li, ln in enumerate(seg["lines"]):
        d = abs(kc.line_y_at(ln, cx) - cy)
        if d < bd:
            best, bd = li, d
    return best


def find(recs: list) -> list:
    """
    Места для проверки на пергаменте — списком записей {"level", "code", ...}, без слов: по ним отчёт пишется
    на любом языке (по-русски — say(); в приложении для телефона — на языке приложения).
    level: hard — возможная ошибка, soft — проверить глазами, gap — пробелы. Номера строк — с единицы.
    """
    hard, soft, gaps = [], [], []
    cut, spaced, few, stuck = {}, {}, {}, set()
    # Слово (блок выравнивания), где знаков на фото не столько, сколько букв в эталоне, и при этом буквы не
    # узнаются: по отдельным буквам тут судить нельзя — пропущена или лишняя буква либо слово, буквы слились.
    broken = {}
    for r in recs:
        if r["n_glyphs"] != r["n_letters"] and r["verdict"] not in ("ok", "speck"):
            broken.setdefault(r["block"], None)
    for r in recs:
        if r["block"] in broken and broken[r["block"]] is None:
            mine = [x for x in recs if x["block"] == r["block"]]
            words = list(dict.fromkeys((x["ref"]["amud"], x["ref"]["line"], x["ref"]["word"], x["ref"]["word_text"])
                                       for x in mine if x["ref"] is not None))
            lines_ = [x["hw_line"] for x in mine if x["glyph"] is not None] or [r["hw_line"]]
            broken[r["block"]] = True
            hard.append({"code": "broken", "lines": _nums(lines_), "words": [w[3] for w in words],
                         "glyphs": r["n_glyphs"], "letters": r["n_letters"]})
    for r in recs:
        s, v = r["ref"], r["verdict"]
        line = r["hw_line"] + 1
        if r["block"] in broken:
            r["accepted"] = r["accepted"] and v in ("ok", "speck")
            continue
        if s is not None and r["kind"] == "cut":
            key = (r["hw_line"], s["word_text"], (s["amud"], s["line"], s["word"]))
            cut.setdefault(key, []).append(s["letter"])
            if v != "ok":
                stuck.add(key)          # куски не узнаются: по ним нельзя сказать «не та буква»
            continue
        if v == "missing":
            hard.append({"code": "missing", "lines": [line], "word": s["word_text"], "letter": s["letter"]})
        elif v == "extra":
            hard.append({"code": "extra", "lines": [line]})
        elif v == "wrong":
            hard.append({"code": "wrong", "lines": [line], "word": s["word_text"], "letter": s["letter"],
                         "other": r["best_other"]})
        elif v == "unsure" and s["large"]:
            soft.append({"code": "large", "lines": [line], "word": s["word_text"], "letter": s["letter"]})
        elif v == "unsure" and r["few"]:
            few.setdefault(s["letter"], []).append(r["hw_line"])
        elif v == "unsure":
            like = r["best_other"] if r["best_other"] and r["d_other"] < r["d_expected"] else None
            soft.append({"code": "unsure", "lines": [line], "word": s["word_text"], "letter": s["letter"],
                         "other": like})
        if s is not None and r["spacing"] and s["word_start"]:
            spaced.setdefault((r["hw_line"], r["spacing"]), []).append(s["word_text"])
    for letter, where in few.items():
        soft.append({"code": "few", "letter": letter, "count": len(where), "lines": _nums(where)})
    for key, letters in cut.items():
        li, word, _ = key
        (hard if key in stuck else soft).append({"code": "stuck" if key in stuck else "touch", "lines": [li + 1],
                                                 "word": word, "letters": letters})
    for (li, kind), words in sorted(spaced.items()):
        gaps.append({"code": "close" if kind == "joined" else "wide", "lines": [li + 1],
                     "words": list(dict.fromkeys(words))})
    return [dict(f, level=lv) for lv, fs in (("hard", hard), ("soft", soft), ("gap", gaps)) for f in fs]


def _nums(lines0) -> list:
    return [n + 1 for n in sorted(set(lines0))]


def say(f: dict) -> str:
    """Одна запись find() / layout_find() / предупреждение — по-русски."""
    c = f["code"]
    ls = f.get("lines") or []
    line = ("строка " if len(ls) == 1 else "строки ") + ", ".join(map(str, ls))
    q = lambda ws: " ".join("«" + w + "»" for w in ws)
    if c == "broken":
        guess = "возможно, пропущена буква или слово, либо буквы слились" if f["glyphs"] < f["letters"] else \
            "возможно, лишняя буква или слово, либо буква распалась на части"
        return (f"{line}, {q(f['words']) or 'лишний текст'}: НЕ СХОДИТСЯ с эталоном — на фото знаков {f['glyphs']}, "
                f"в эталоне букв {f['letters']}; {guess}")
    if c == "missing":
        return f"{line}, слово «{f['word']}»: НЕ НАЙДЕНА буква «{f['letter']}» — возможно, пропущена"
    if c == "extra":
        return f"{line}: ЛИШНИЙ знак, которого нет в тексте"
    if c == "wrong":
        return (f"{line}, слово «{f['word']}»: на месте «{f['letter']}» написано похожее на «{f['other']}» — "
                f"ВОЗМОЖНАЯ ОШИБКА")
    if c == "large":
        return (f"{line}, слово «{f['word']}»: большая буква «{f['letter']}» — с образцами почерка не сравнивается, "
                f"проверьте глазами")
    if c == "unsure":
        why = f"похожа и на «{f['other']}»" if f["other"] else "не похожа на образцы"
        return f"{line}, слово «{f['word']}»: буква «{f['letter']}» — проверьте глазами ({why})"
    if c == "few":
        return (f"буква «{f['letter']}», {f['count']} шт. ({line}): в базе почерка мало её образцов — "
                f"проверьте глазами")
    if c in ("stuck", "touch"):
        names = " и ".join("«" + l + "»" for l in f["letters"])
        if c == "stuck":
            return (f"{line}, слово «{f['word']}»: буквы {names} на фото СЛИЛИСЬ и не разделяются — проверьте, "
                    f"не касаются ли они и те ли это буквы")
        return f"{line}, слово «{f['word']}»: буквы {names} на фото слились — проверьте, не касаются ли они"
    if c == "close":
        return f"{line}: {q(f['words'])} — слова стоят близко"
    if c == "wide":
        return f"{line}: {q(f['words'])} — большой промежуток внутри слова"
    if c == "line_count":
        return f"на фото {f['found']} строк, в тикуне мезузы — {f['need']}"
    if c == "line_start":
        return (f"строка {f['tikkun_line']} тикуна начинается со слова «{f['word']}» — на фото оно не в начале "
                f"строки (строка {f['lines'][0]})")
    if c == "poor":
        return ("текст на фото плохо ложится на эталон — проверьте, что работа видна целиком, снята сверху "
                "и резко; список ниже может быть неверным")
    if c == "amud_unsure":
        return "амуд определён неуверенно — укажите его явно: --amud НОМЕР"
    if c == "few_samples":
        return "в базе почерка мало образцов букв " + " ".join(f["letters"]) + " — их сверка ненадёжна"
    raise KeyError(c)


def findings(recs: list):
    """Места для проверки на пергаменте, по-русски. -> (ошибки, сомнения, пробелы)."""
    fs = find(recs)
    return tuple([say(f) for f in fs if f["level"] == lv] for lv in ("hard", "soft", "gap"))


def layout_find(seg: dict, recs: list, ref: Reference) -> list:
    """Мезуза: 22 ли строки и с тех ли слов они начинаются (по тикуну)."""
    out = []
    used = sorted({r["hw_line"] for r in recs if r["glyph"] is not None and r["ref"] is not None})
    n_tik = len(MEZUZAH_LINES)
    if len(used) != n_tik:
        out.append({"code": "line_count", "found": len(used), "need": n_tik})
    first = {}
    for r in recs:
        if r["glyph"] is not None and r["ref"] is not None and r["hw_line"] not in first:
            first[r["hw_line"]] = r["ref"]
    starts = {s["index"] for s in first.values()}
    for r in recs:
        s = r["ref"]
        if s is not None and s["line_start"] and r["glyph"] is not None and s["index"] not in starts:
            out.append({"code": "line_start", "tikkun_line": s["line"], "word": s["word_text"],
                        "lines": [r["hw_line"] + 1]})
    return [dict(f, level="layout") for f in out]


def summary(recs: list) -> Counter:
    c = Counter(r["verdict"] for r in recs)
    c["broken"] = len({r["block"] for r in recs if r["n_glyphs"] != r["n_letters"]
                       and r["verdict"] not in ("ok", "speck")})
    c["letters"] = sum(1 for r in recs if r["ref"] is not None)
    c["cut"] = sum(1 for r in recs if r["kind"] == "cut")
    c["found"] = sum(1 for r in recs if r["ref"] is not None and r["glyph"] is not None)   # букв эталона, найденных на фото
    return c


def run_check(bgr: np.ndarray, torah: Reference, db: kc.KtavDB, what=None, log=print) -> dict:
    """Вся проверка одного фото. -> {"name", "item", "recs", "hard", "soft", "summary", "warnings"}."""
    if not len(db):
        raise RuntimeError("база почерка пуста — сначала разберите почерк: python build_ktav_db.py reference.json фото.jpg")
    seg = segment(crop_text_block(bgr))
    item, ref, name = locate(seg, torah, what)
    item.update(seg=seg)
    n_ref = sum(len(w) for w in item["words"])
    n_gl = sum(len(g) for g in seg["glyph_lines"])
    warn = []
    poor = item["cost"] > 0.15 * n_ref
    if poor:
        warn.append({"code": "poor"})
    if what is None and name != "мезуза" and item["second"] is not None:
        warn.append({"code": "amud_unsure"})
    few = sorted(l for l, n in db.counts().items() if n < MIN_SAMPLES)
    absent = sorted(set(kc.HEBREW_LETTERS) - set(db.counts()))
    if absent or few:
        warn.append({"code": "few_samples", "letters": absent + few})
    log(f"{name}: строк на фото {len(seg['lines'])}, знаков на фото {n_gl}, букв в эталоне {n_ref}")
    recs = check(seg, item, db)
    item["result"] = recs
    found = find(recs)
    layout = layout_find(seg, recs, ref) if name == "мезуза" else []
    warn = [dict(w, level="warning") for w in warn]
    of = lambda lv: [say(f) for f in found if f["level"] == lv]
    return {"name": name, "item": item, "recs": recs, "hard": of("hard"), "soft": of("soft"), "gaps": of("gap"),
            "layout": [say(f) for f in layout], "summary": summary(recs), "warnings": [say(w) for w in warn],
            "ref": ref, "poor": poor, "found": warn + layout + found}


def report_text(res: dict, photo: str = "") -> str:
    c = res["summary"]
    out = [f"Проверка по фото: {res['name']}" + (f" ({photo})" if photo else ""), ""]
    out += [f"ВНИМАНИЕ: {w}" for w in res["warnings"]]
    out.append(f"Букв в эталоне: {c['letters']}. Найдено на фото: {c['found']}"
               + (f" (не найдено: {c['letters'] - c['found']})" if c['found'] != c['letters'] else "")
               + f". Подтверждено: {c['ok']}. Мест с возможной ошибкой: "
               f"{len(res['hard'])}. Проверить глазами: {len(res['soft'])}.")
    out.append("")
    if res["hard"]:
        out.append("ВОЗМОЖНЫЕ ОШИБКИ — посмотрите на пергаменте:")
        out += ["  " + x for x in res["hard"]]
    else:
        out.append("Пропущенных, лишних и неправильных букв программа не нашла.")
    if res["soft"]:
        out += ["", "ПРОВЕРИТЬ ГЛАЗАМИ:"] + ["  " + x for x in res["soft"]]
    if res["layout"]:
        out += ["", "СТРОКИ (сравнение с тикуном мезузы):"] + ["  " + x for x in res["layout"]]
    if res["gaps"]:
        out += ["", "ПРОБЕЛЫ (по фото судить трудно — посмотрите, если сомневаетесь):"] + ["  " + x for x in res["gaps"]]
    out += ["", "Программа сверяет, те ли буквы написаны и все ли на месте. Кашерность формы букв, порядок письма",
            "и оборот мезузы она не оценивает. Проверку магиа это не заменяет."]
    return "\n".join(out) + "\n"


# ----------------------------------------------------------------------------
# Дообучение: буквы проверенной работы -> образцы почерка
# ----------------------------------------------------------------------------
def coverage(db: kc.KtavDB) -> list:
    """Сколько образцов каждой буквы в базе. -> [{"letter", "n", "level"}], level: none / few / some / enough."""
    c = db.counts()
    out = []
    for l in kc.HEBREW_LETTERS:
        n = c.get(l, 0)
        out.append({"letter": l, "n": n, "level": "none" if n == 0 else "few" if n < MIN_SAMPLES else
                    "some" if n < TARGET_SAMPLES else "enough"})
    return out


def _png(res: dict, r: dict) -> bytes:
    seg = res["item"]["seg"]
    clean, _ = kc.glyph_patch(seg["gray"], seg["lab"], r["glyph"])
    return cv2.imencode(".png", clean)[1].tobytes()


def doubtful(res: dict) -> list:
    """Буквы, которые программа не подтвердила, но которые можно показать соферу по одной: «правильная?»."""
    out = []
    for i, r in enumerate(res["recs"]):
        if r["glyph"] is None or r["ref"] is None or r["verdict"] not in ("unsure", "wrong"):
            continue
        if r["kind"] == "cut" or r["n_glyphs"] != r["n_letters"]:
            continue                       # кусок слипшихся букв или несошедшееся слово — не образец
        s = r["ref"]
        out.append({"i": i, "letter": s["letter"], "word": s["word_text"], "line": r["hw_line"] + 1,
                    "verdict": r["verdict"], "best_other": r.get("best_other"), "large": s["large"],
                    "png": _png(res, r)})
    return out


def confirmed(res: dict) -> list:
    """Номера букв, которые программа подтвердила сама и которые годятся в образцы: не слипшиеся, слово сошлось."""
    return [i for i, r in enumerate(res["recs"]) if r["verdict"] == "ok" and r["kind"] == "plain"
            and r["glyph"] is not None and r["ref"] is not None and r["n_glyphs"] == r["n_letters"]]


def learn(res: dict, db: kc.KtavDB, ktav_dir, which, tag: str) -> int:
    """
    Добавляет буквы проверенной работы в базу почерка: файлы my_ktav/<буква>/t<tag>_<номер>.png и сразу в db.
    which: список номеров записей (софер посмотрел на пергамент и подтвердил) или "ok" — все буквы, которые
    программа и так подтвердила (база растёт, сверка редких букв становится надёжнее).
    Повторно одна и та же буква не добавляется. -> сколько добавлено.
    """
    done = res.setdefault("learned", set())
    if which == "ok":
        which = confirmed(res)
    root, n = Path(ktav_dir), 0
    for i in which:
        if i in done or not 0 <= i < len(res["recs"]):
            continue
        r = res["recs"][i]
        if r["glyph"] is None or r["ref"] is None or r["kind"] == "cut":
            continue
        letter = r["ref"]["letter"]
        if letter not in kc.HEBREW_LETTERS:
            continue
        png = _png(res, r)
        (root / letter).mkdir(parents=True, exist_ok=True)
        big = bool(r["ref"].get("large"))                     # большая буква: имя файла с «L», образец — ещё и в db.large
        (root / letter / f"t{tag}_{i:04d}{'L' if big else ''}.png").write_bytes(png)
        img = cv2.imdecode(np.frombuffer(png, np.uint8), cv2.IMREAD_GRAYSCALE)
        v, la = kc.descriptor(kc.ink_from_gray(img))          # как при чтении базы с диска
        db.add(letter, v, la)
        if big:
            add_large(db, letter, v, la)
        done.add(i)
        n += 1
    return n


def forget(ktav_dir, tag: str) -> int:
    """Удаляет образцы, добавленные проверкой tag (софер передумал). Базу после этого надо перечитать."""
    n = 0
    root = Path(ktav_dir)
    for letter in kc.HEBREW_LETTERS:
        d = root / letter
        if d.is_dir():
            for p in d.glob(f"t{tag}_*.png"):
                p.unlink()
                n += 1
    return n


def marked_jpeg(res: dict) -> bytes:
    """Размеченное фото: строки рукописи с рамками, под каждой буквой — буква эталона; красным — что проверить."""
    import tempfile
    with tempfile.TemporaryDirectory() as tmp:
        return bk.save_review([res["item"]], Path(tmp))[0].read_bytes()


def save_marked(res: dict, path: Path) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(marked_jpeg(res))
    return path


def main():
    console()
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("photos", nargs="+", help="фото мезузы или амуда целиком")
    ap.add_argument("--reference", default=str(Path(__file__).resolve().parent / "reference.json"),
                    help="эталон свитка (по умолчанию reference.json рядом с программой)")
    ap.add_argument("--mezuzah", action="store_true", help="на фото мезуза")
    ap.add_argument("--amud", type=int, help="на фото этот амуд свитка")
    ap.add_argument("--ktav", default="my_ktav", help="база почерка")
    ap.add_argument("-o", "--out", default="check", help="куда положить разметку и отчёт")
    ap.add_argument("--learn-ok", action="store_true",
                    help="добавить подтверждённые буквы этой работы в базу почерка (сначала проверьте отчёт!)")
    args = ap.parse_args()

    torah = load_reference(args.reference)
    db = kc.KtavDB.load(args.ktav)
    what = "mezuzah" if args.mezuzah else args.amud
    out = Path(args.out)
    bad = 0
    for photo in args.photos:
        try:
            res = run_check(bk.load_image(photo), torah, db, what)
        except RuntimeError as e:
            print(f"{photo}: {e}")
            bad += 1
            continue
        stem = Path(photo).stem
        marked = save_marked(res, out / f"{stem}_marked.jpg")
        text = report_text(res, Path(photo).name)
        (out / f"{stem}_report.txt").write_text(text, encoding="utf-8")
        print(text)
        print(f"разметка: {marked}\nотчёт: {out / (stem + '_report.txt')}\n")
        if args.learn_ok:
            import time
            n = learn(res, db, args.ktav, "ok", time.strftime("%Y%m%d%H%M%S"))
            print(f"в базу почерка добавлено образцов: {n}\n")
        bad += bool(res["hard"])
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
