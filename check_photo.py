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


def _lines(nums) -> str:
    nums = sorted(set(nums))
    return ("строка " if len(nums) == 1 else "строки ") + ", ".join(str(n + 1) for n in nums)


def findings(recs: list):
    """Места для проверки на пергаменте. -> (ошибки, сомнения, пробелы)."""
    hard, soft, gaps = [], [], []
    cut, spaced, few = {}, {}, {}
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
            n_g, n_l = r["n_glyphs"], r["n_letters"]
            guess = "возможно, пропущена буква или слово, либо буквы слились" if n_g < n_l else \
                "возможно, лишняя буква или слово, либо буква распалась на части"
            broken[r["block"]] = True
            hard.append(f"{_lines(lines_)}, {' '.join('«' + w[3] + '»' for w in words) or 'лишний текст'}: НЕ СХОДИТСЯ "
                        f"с эталоном — на фото знаков {n_g}, в эталоне букв {n_l}; {guess}")
    for r in recs:
        s, v = r["ref"], r["verdict"]
        line = f"строка {r['hw_line'] + 1}"
        if r["block"] in broken:
            r["accepted"] = r["accepted"] and v in ("ok", "speck")
            continue
        if v == "missing":
            hard.append(f"{line}, слово «{s['word_text']}»: НЕ НАЙДЕНА буква «{s['letter']}» — возможно, пропущена")
        elif v == "extra":
            hard.append(f"{line}: ЛИШНИЙ знак, которого нет в тексте")
        elif v == "wrong":
            hard.append(f"{line}, слово «{s['word_text']}»: на месте «{s['letter']}» написано похожее на "
                        f"«{r['best_other']}» — ВОЗМОЖНАЯ ОШИБКА")
        elif v == "unsure" and r["few"]:
            few.setdefault(s["letter"], []).append(r["hw_line"])
        elif v == "unsure":
            why = f"похожа и на «{r['best_other']}»" if r["best_other"] and r["d_other"] < r["d_expected"] else \
                "не похожа на образцы"
            soft.append(f"{line}, слово «{s['word_text']}»: буква «{s['letter']}» — проверьте глазами ({why})")
        if s is not None and r["kind"] == "cut":
            cut.setdefault((r["hw_line"], s["word_text"], (s["amud"], s["line"], s["word"])), []).append(s["letter"])
        if s is not None and r["spacing"] and s["word_start"]:
            spaced.setdefault((r["hw_line"], r["spacing"]), []).append(s["word_text"])
    for letter, where in few.items():
        soft.append(f"буква «{letter}», {len(where)} шт. ({_lines(where)}): в базе почерка мало её образцов — "
                    f"проверьте глазами")
    for (li, word, _), letters in cut.items():
        soft.append(f"строка {li + 1}, слово «{word}»: буквы {' и '.join('«' + l + '»' for l in letters)} на фото "
                    f"слились — проверьте, не касаются ли они")
    for (li, kind), words in sorted(spaced.items()):
        words = list(dict.fromkeys(words))
        if kind == "joined":
            gaps.append(f"строка {li + 1}: {' '.join('«' + w + '»' for w in words)} — слова стоят близко")
        else:
            gaps.append(f"строка {li + 1}: {' '.join('«' + w + '»' for w in words)} — большой промежуток внутри слова")
    return hard, soft, gaps


def layout_notes(seg: dict, recs: list, ref: Reference) -> list:
    """Мезуза: 22 ли строки и с тех ли слов они начинаются (по тикуну)."""
    out = []
    used = sorted({r["hw_line"] for r in recs if r["glyph"] is not None and r["ref"] is not None})
    n_tik = len(MEZUZAH_LINES)
    if len(used) != n_tik:
        out.append(f"на фото {len(used)} строк, в тикуне мезузы — {n_tik}")
    first = {}
    for r in recs:
        if r["glyph"] is not None and r["ref"] is not None and r["hw_line"] not in first:
            first[r["hw_line"]] = r["ref"]
    starts = {s["index"] for s in first.values()}
    for r in recs:
        s = r["ref"]
        if s is not None and s["line_start"] and r["glyph"] is not None and s["index"] not in starts:
            out.append(f"строка {s['line']} тикуна начинается со слова «{s['word_text']}» — на фото оно не в начале "
                       f"строки (строка {r['hw_line'] + 1})")
    return out


def summary(recs: list) -> Counter:
    c = Counter(r["verdict"] for r in recs)
    c["broken"] = len({r["block"] for r in recs if r["n_glyphs"] != r["n_letters"]
                       and r["verdict"] not in ("ok", "speck")})
    c["letters"] = sum(1 for r in recs if r["ref"] is not None)
    c["cut"] = sum(1 for r in recs if r["kind"] == "cut")
    return c


def run_check(bgr: np.ndarray, torah: Reference, db: kc.KtavDB, what=None, log=print) -> dict:
    """Вся проверка одного фото. -> {"name", "item", "recs", "hard", "soft", "summary", "warnings"}."""
    if not len(db):
        raise RuntimeError("база почерка пуста — сначала разберите почерк: python build_ktav_db.py reference.json фото.jpg")
    seg = kc.segment_column(crop_text_block(bgr))
    item, ref, name = locate(seg, torah, what)
    item.update(seg=seg)
    n_ref = sum(len(w) for w in item["words"])
    n_gl = sum(len(g) for g in seg["glyph_lines"])
    warnings = []
    if item["cost"] > 0.15 * n_ref:
        warnings.append("текст на фото плохо ложится на эталон — проверьте, что работа видна целиком, снята сверху "
                        "и резко; список ниже может быть неверным")
    if what is None and name != "мезуза" and item["second"] is not None:
        warnings.append("амуд определён неуверенно — укажите его явно: --amud НОМЕР")
    few = sorted(l for l, n in db.counts().items() if n < MIN_SAMPLES)
    absent = sorted(set(kc.HEBREW_LETTERS) - set(db.counts()))
    if absent or few:
        warnings.append("в базе почерка мало образцов букв " + " ".join(absent + few) + " — их сверка ненадёжна")
    log(f"{name}: строк на фото {len(seg['lines'])}, знаков на фото {n_gl}, букв в эталоне {n_ref}")
    recs = check(seg, item, db)
    item["result"] = recs
    hard, soft, gaps = findings(recs)
    layout = layout_notes(seg, recs, ref) if name == "мезуза" else []
    return {"name": name, "item": item, "recs": recs, "hard": hard, "soft": soft, "gaps": gaps, "layout": layout,
            "summary": summary(recs), "warnings": warnings, "ref": ref}


def report_text(res: dict, photo: str = "") -> str:
    c = res["summary"]
    out = [f"Проверка по фото: {res['name']}" + (f" ({photo})" if photo else ""), ""]
    out += [f"ВНИМАНИЕ: {w}" for w in res["warnings"]]
    out.append(f"Букв в эталоне: {c['letters']}. Подтверждено: {c['ok']}. Мест с возможной ошибкой: "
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
        bad += bool(res["hard"])
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
