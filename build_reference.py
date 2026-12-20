#!/usr/bin/env python3
"""
Шаг 1. Разбор PDF тикуна -> reference.json (эталон: текст всех амудов построчно).

    python build_reference.py тикун.pdf                 # весь свиток одним файлом
    python build_reference.py часть1.pdf часть2.pdf     # или несколькими (и/или папкой с PDF)
    python build_reference.py тикун.pdf --print 124     # показать разобранные строки амуда

Что делает (по координатам символов, а не по порядку текста в PDF):
  * находит колонку номеров строк 1..42 и по ней привязывает каждый символ к строке;
  * восстанавливает порядок чтения справа налево (в PDF слова внутри строки перепутаны);
  * выбрасывает служебные вставки (אשריאשרי...), но запоминает пропуск на их месте:
    розовая = סתומה, голубая = פתוחה, контурная (без заливки) = gap, «пропуск» (как в песнях);
  * Имена: белые буквы на плашке -> shem; лигатуры шрифта (د, #, [י]ו) = יהוה. Три вида, как в тикуне:
    שם קודש (чёрная плашка с белой чертой), ספק קודש (буквы контуром: белое с чёрным двойником)
    -> shem_b, ספק לחומרא (плашка с голубыми полосами) -> shem_c;
  * большие и малые буквы — по размеру шрифта; красные — буквы с точкой сверху;
    «×» — перевёрнутый нун (в эталоне знак ׆); белая ו не на плашке — ואו קטיעא;
  * страницы, набранные кривыми (Песнь моря, Аазину), и буква, нарисованная картинкой
    (ב в בראשית), берутся из выверенной вставки special_amudim.json.

После сборки обязательно запустите сверку:  python check_reference.py reference.json
"""
import argparse
import json
import re
import statistics
import sys
from collections import Counter
from pathlib import Path

import pymupdf  # pip install pymupdf

from reference import FORMAT, NUN_HAFUKHA, Reference, console, make_line, save_reference

HEBREW = set("אבגדהוזחטיכלמנסעפצקרשתךםןףץ")
WHITE = 0xFFFFFF
# Лигатуры и подстановки шрифта тикуна -> настоящие буквы (только в белом тексте, то есть в Именах)
NAME_GLYPHS = {"\u062f": "יהוה", "#": "יהוה", "[": "ה", "]": "ה"}
NUN_GLYPH = "\u00d7"       # × — так в шрифте тикуна набран перевёрнутый нун
DOT_GLYPH = "\u05c2"       # точка над буквой (у десяти масоретских мест буквы ещё и красные)
TEXT_FONTS = ("Stam", "alterebbi")
SPECIAL_FILE = Path(__file__).with_name("special_amudim.json")


def _rgb(c: int):
    return (c >> 16) & 255, (c >> 8) & 255, c & 255


def _is_dark(c: int) -> bool:
    return max(_rgb(c)) < 90


def _is_red(c: int) -> bool:
    r, g, b = _rgb(c)
    return r > 150 and g < 90 and b < 90


def _is_light_fill(c: int) -> bool:
    r, g, b = _rgb(c)
    return c != WHITE and min(r, g, b) > 150


def _break_type(c: int) -> str:
    r, g, b = _rgb(c)
    return "setuma" if r > b else "petucha"


def _overlap(a, b) -> float:
    """Доля площади a, накрытая b."""
    x0, y0, x1, y1 = max(a[0], b[0]), max(a[1], b[1]), min(a[2], b[2]), min(a[3], b[3])
    if x1 <= x0 or y1 <= y0:
        return 0.0
    area = (a[2] - a[0]) * (a[3] - a[1])
    return (x1 - x0) * (y1 - y0) / area if area > 0 else 0.0


def _period(t: str) -> int:
    """Наименьший период строки (0, если строка не периодическая)."""
    for p in range(1, len(t) // 2 + 1):
        if all(t[i] == t[i + p] for i in range(len(t) - p)):
            return p
    return 0


def _is_filler_text(t: str) -> bool:
    """Служебная вставка: повторяющееся אשרי (в любом сдвиге), не короче двух повторов."""
    return len(t) >= 8 and _period(t) == 4 and sorted(t[:4]) == sorted("אשרי")


def _dark_boxes(page) -> list:
    """
    Плашки под белыми буквами: в этом тикуне это толстые линии. Чисто чёрная линия — плашка Имени
    (у Имён «с контуром» она из трёх полос); тёмно-серая — подложка особой буквы (ואו קטיעא).
    Возвращает [(x0, y0, x1, y1, "name" | "other")].
    """
    boxes = []
    for d in page.get_drawings():
        stroke, w = d.get("color"), d.get("width") or 0
        if d["type"] != "s" or stroke is None or max(stroke) > 0.3 or w < 5:
            continue
        r = d["rect"]
        boxes.append((r.x0 - 1, r.y0 - w / 2, r.x1 + 1, r.y1 + w / 2, "name" if max(stroke) < 0.05 else "other"))
    return boxes


class Notes:
    """Замечания разбора. Одинаковые собираются вместе, чтобы 245 страниц не дали тысячи строк."""

    def __init__(self):
        self.items = []            # (ключ, место, текст)

    def add(self, key: str, where: str, text: str = ""):
        self.items.append((key, where, text))

    def lines(self) -> list:
        groups = {}
        for key, where, text in self.items:
            groups.setdefault(key, []).append(f"{where}{' ' + text if text else ''}")
        out = []
        for key, places in groups.items():
            shown = "; ".join(places[:12]) + (f"; … и ещё {len(places) - 12}" if len(places) > 12 else "")
            out.append(f"{key} ({len(places)}): {shown}")
        return out


def parse_page(page, page_index: int, notes: Notes, prev_amud=None):
    """
    Одна страница PDF -> {"amud", "yeriah", "page", "lines": [...]}; строки в формате reference.make_line.
    None — страница не похожа на амуд. {"outline": True} — амуд есть, но его текст набран кривыми.
    """
    raw = page.get_text("rawdict")
    spans = []
    for block in raw["blocks"]:
        if block["type"] != 0:
            continue
        for line in block["lines"]:
            if tuple(round(v) for v in line["dir"]) != (1, 0):
                continue  # вертикальные надписи на полях
            for s in line["spans"]:
                s = dict(s)
                s["text"] = "".join(c["c"] for c in s["chars"])
                spans.append(s)

    # --- колонка номеров строк ----------------------------------------------
    nums = []
    for s in spans:
        t = s["text"].strip()
        if t.isdigit() and 1 <= int(t) <= 60 and s["size"] < 16 and s["font"].startswith("Stam"):
            x0, y0, x1, y1 = s["bbox"]
            nums.append((int(t), (x0 + x1) / 2, (y0 + y1) / 2, x0, s["origin"][1]))
    if len(nums) < 10:
        return None
    xmed = statistics.median(n[1] for n in nums)
    nums = sorted((n for n in nums if abs(n[1] - xmed) < 10), key=lambda n: n[2])
    line_y, num_base = {}, {}
    for n, _, cy, _, oy in nums:
        line_y.setdefault(n, cy)
        num_base.setdefault(n, oy)
    n_lines = max(line_y)

    # --- номер амуда и йериа из шапки ---------------------------------------
    amud = yeriah = None
    for s in spans:
        if "עמודה" in s["text"]:
            cy = (s["bbox"][1] + s["bbox"][3]) / 2
            for t in spans:
                m = re.fullmatch(r"\s*(\d{1,3})\s*", t["text"])
                if m and abs((t["bbox"][1] + t["bbox"][3]) / 2 - cy) < 12:
                    amud = int(m.group(1))
    for s in spans:
        if s["size"] > 24 and s["text"].strip().isdigit() and s["bbox"][1] < 200:
            yeriah = int(s["text"].strip())
    if amud is None:
        amud = prev_amud + 1 if prev_amud is not None else page_index + 1
        notes.add("номер амуда в шапке не прочитан — взят по порядку", f"стр. {page_index + 1} -> амуд {amud}")
    head = {"amud": amud, "page": page_index + 1}
    if yeriah is not None:
        head["yeriah"] = yeriah
    if sorted(line_y) != list(range(1, n_lines + 1)):
        notes.add("номера строк идут не подряд", f"амуд {amud}")
    ys = [line_y[k] for k in sorted(line_y)]
    pitch = statistics.median(b - a for a, b in zip(ys, ys[1:]))
    num_left = min(n[3] for n in nums)

    def where(n):
        return f"амуд {amud} стр. {n}"

    # --- текстовая колонка ---------------------------------------------------
    cand = [
        s for s in spans
        if s["font"].startswith(TEXT_FONTS)
        and s["bbox"][2] <= num_left + 1
        and ys[0] - pitch < (s["bbox"][1] + s["bbox"][3]) / 2 < ys[-1] + pitch
    ]
    if sum(1 for s in cand for ch in s["text"] if ch in HEBREW) < 50:
        return dict(head, outline=True, n_lines=n_lines)       # текст набран кривыми
    wide = [s for s in cand if s["bbox"][2] - s["bbox"][0] > 120] or cand
    col_x0 = min(s["bbox"][0] for s in wide) - 3
    col_x1 = max(s["bbox"][2] for s in wide) + 3
    cand = [s for s in cand if s["bbox"][0] >= col_x0 and s["bbox"][2] <= col_x1]

    # Строка спана — по базовой линии: она у всего текста строки общая, а у номеров строк своя
    # (сдвиг постоянен в пределах страницы). Так отсекаются надписи, наехавшие на первую строку.
    def nearest(oy):
        n = min(num_base, key=lambda k: abs(num_base[k] - oy))
        return n, oy - num_base[n]

    long_spans = [s for s in cand if len(s["text"].strip()) > 6] or cand
    shift = statistics.median(nearest(s["origin"][1])[1] for s in long_spans)
    usual = statistics.median(s["size"] for s in long_spans)
    text_spans = []
    for s in cand:
        n, d = nearest(s["origin"][1] - shift)
        odd_size = s["size"] < 0.8 * usual or s["size"] > 1.25 * usual      # большие и малые буквы стоят иначе
        if abs(d) <= (6.0 if odd_size else 1.5):
            s["line"] = n
            text_spans.append(s)
        elif s["text"].strip():
            notes.add("надпись в колонке стоит не на строке — в текст не взята", f"амуд {amud} у стр. {n}",
                      f"«{s['text'].strip()}»")

    # --- служебные вставки: заливка светлым (или белым) + тёмный двойник-контур ----------------
    fillers = []  # [x0, x1, строка, тип пропуска, текст]
    for s in text_spans:
        t = s["text"].strip()
        if not t:
            continue
        if _is_light_fill(s["color"]):
            typ = _break_type(s["color"])
        elif s["color"] == WHITE and _is_filler_text(t):
            typ = "gap"                                    # контурная вставка: пропуск без названия
        else:
            continue
        xs = [c["bbox"] for c in s["chars"] if not c["c"].isspace()]
        fillers.append([min(b[0] for b in xs), max(b[2] for b in xs), s["line"], typ, t])
        s["filler"] = True

    def in_filler(n, x0, x1):
        cx = (x0 + x1) / 2
        return any(f[2] == n and f[0] - 0.5 <= cx <= f[1] + 0.5 for f in fillers)

    drop = {i for i, s in enumerate(text_spans) if s.get("filler") or _is_light_fill(s["color"])}

    # --- двойники: белый текст + чистый чёрный в том же месте (буквы с контуром) --------------
    whites = [(i, s) for i, s in enumerate(text_spans) if s["color"] == WHITE and i not in drop]
    twinned = set()             # номера белых спанов, у которых есть чёрный двойник
    for i, s in enumerate(text_spans):
        if i in drop or s["color"] != 0 or not s["text"].strip():
            continue
        for wi, w in whites:
            if _overlap(s["bbox"], w["bbox"]) > 0.8 and s["text"].strip() == w["text"].strip():
                drop.add(i)
                twinned.add(wi)
                break
    plaques = _dark_boxes(page) if whites else []

    per_line = {n: [] for n in line_y}
    for i, s in enumerate(text_spans):
        if i in drop:
            continue
        n = s["line"]
        white, red = s["color"] == WHITE, _is_red(s["color"])
        if not white and not red and not _is_dark(s["color"]):
            notes.add("текст неизвестного цвета (разобран как обычный)", where(n), f"{s['color']:#08x} «{s['text'].strip()}»")
        for c in s["chars"]:
            ch = c["c"]
            x0, y0, x1, y1 = c["bbox"]
            if in_filler(n, x0, x1):
                continue                                   # тёмный контур-двойник служебной вставки
            item = {"white": white, "size": s["size"], "twin": i in twinned, "dotted": red}
            if white:
                cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
                kinds = {b[4] for b in plaques if b[0] <= cx <= b[2] and b[1] <= cy <= b[3]}
                item["plaque"] = "name" if "name" in kinds else ("other" if kinds else None)
            if white and ch in NAME_GLYPHS:
                letters = NAME_GLYPHS[ch]
                w = (x1 - x0) / len(letters)
                for k, real in enumerate(letters):  # справа налево
                    per_line[n].append(dict(item, x0=x1 - w * (k + 1), x1=x1 - w * k, ch=real))
            elif ch in HEBREW:
                per_line[n].append(dict(item, x0=x0, x1=x1, ch=ch))
            elif ch == NUN_GLYPH and not white:
                per_line[n].append(dict(item, x0=x0, x1=x1, ch=NUN_HAFUKHA))
            elif ch == DOT_GLYPH:
                if not red:
                    per_line[n].append({"x0": x0, "x1": x1, "ch": "^"})   # чёрная точка над буквой — см. ниже
            elif not ch.isspace():
                notes.add(f"неизвестный знак {ch!r} (U+{ord(ch):04X}) пропущен", where(n))

    lines_out = []
    for n in sorted(per_line):
        chars = per_line[n]
        # Вставка — целое число повторов אשרי. Если в цвете она оборвана (…אשריאשר), а вплотную к ней стоит
        # обычная чёрная буква, продолжающая узор (י), — это хвост вставки, а не буква текста.
        for f in fillers:
            while f[2] == n and len(f[4]) % 4:
                lim = 0.3 * 12
                tail = next((c for c in chars if c["ch"] in HEBREW and not c["white"]
                             and ((-0.5 <= f[0] - c["x1"] < lim and _period(f[4] + c["ch"]) == 4)
                                  or (-0.5 <= c["x0"] - f[1] < lim and _period(c["ch"] + f[4]) == 4))), None)
                if tail is None:
                    notes.add("служебная вставка неполная (не целое число «אשרי»)", where(n), f"«{f[4]}»")
                    break
                if tail["x1"] <= f[0] + 0.5:
                    f[0], f[4] = tail["x0"], f[4] + tail["ch"]
                else:
                    f[1], f[4] = tail["x1"], tail["ch"] + f[4]
                chars.remove(tail)
                notes.add("чёрная буква вплотную к оборванной вставке принята за её хвост и отброшена",
                          where(n), f"«{tail['ch']}»")
        for f in fillers:
            if f[2] == n:
                chars.append({"x0": (f[0] + f[1]) / 2, "x1": (f[0] + f[1]) / 2, "ch": "|", "break": f[3]})
        chars.sort(key=lambda c: -(c["x0"] + c["x1"]) / 2)
        sizes = [c["size"] for c in chars if c["ch"] in HEBREW and not c["white"]]
        base = statistics.median(sizes) if sizes else 12.0
        min_gap = 0.3 * base  # в этом тикуне: внутри слова <= 2.0pt, между словами >= 5.7pt

        words, cur, prev = [], [], None
        gaps = {}       # номер слова, перед которым пропуск -> тип
        dots = []       # x чёрных точек

        def flush():
            nonlocal cur
            if cur:
                words.append(cur)
                cur = []

        for c in chars:
            if c["ch"] == "|":
                flush()
                prev = None
                gaps[len(words)] = c["break"]
                continue
            if c["ch"] == "^":
                dots.append(c["x0"])
                continue
            # граница слова — по реальному зазору между буквами (пробелы в PDF ненадёжны)
            if prev is not None and prev["x0"] - c["x1"] >= min_gap:
                flush()
            large = c["size"] > base * 1.2
            small = c["size"] < base * 0.85
            white = c["white"]
            marked = white and not large and not small
            shem = marked and c["plaque"] is not None
            if marked and not shem:
                notes.add("белая буква не на плашке (разобрана как обычная)", where(n), f"«{c['ch']}»")
            cur.append({"letter": c["ch"], "shem": shem, "shem_b": shem and c["twin"],
                        "shem_c": shem and c["plaque"] == "other", "large": large, "small": small,
                        "dotted": c["dotted"], "ktia": False, "x0": c["x0"], "x1": c["x1"]})
            prev = c
        flush()
        for w in words:
            # одна белая ו на цветной подложке посреди обычного слова — ואו קטיעא (в слове שלום), а не Имя
            marked = [l for l in w if l["shem_c"]]
            if len(marked) == 1 and len(w) > 1 and marked[0]["letter"] == "ו":
                marked[0].update(shem=False, shem_c=False, ktia=True)
        for x in sorted(set(round(d, 1) for d in dots)):
            near = min((l for w in words for l in w), key=lambda l: min(abs(l["x0"] - x), abs(l["x1"] - x)), default=None)
            word = next(("".join(l["letter"] for l in w) for w in words if near in w), "")
            notes.add("чёрная точка над буквой (не из десяти масоретских; в эталон не внесена)",
                      where(n), f"«{word}» у буквы «{near['letter'] if near else '?'}»")
        lines_out.append(make_line(n, words, gaps))
    return dict(head, lines=lines_out)


# ------------------------------------------------------------------------------------------------
# Сборка всего свитка
# ------------------------------------------------------------------------------------------------
def _pdf_files(inputs: list) -> list:
    files = []
    for p in inputs:
        p = Path(p)
        if p.is_dir():
            files += sorted(q for q in p.iterdir() if q.suffix.lower() == ".pdf")
        else:
            files.append(p)
    return files


def _apply_special(amudim: dict, outlines: list, notes: Notes, special_path: Path):
    """Страницы, набранные кривыми, и буквы-картинки берутся из выверенной вставки."""
    special = {}
    if special_path.exists():
        special = json.loads(special_path.read_text(encoding="utf-8"))
    for head in outlines:
        entry = special.get("amudim", {}).get(str(head["amud"]))
        if entry is None:
            notes.add("страница набрана кривыми, текста нет — АМУД ПРОПУЩЕН (нужна вставка в special_amudim.json)",
                      f"амуд {head['amud']}")
            continue
        amudim[head["amud"]] = {**{k: v for k, v in head.items() if k not in ("outline", "n_lines")},
                                "special": True, "lines": entry["lines"]}
    for p in special.get("patches", []):
        a = amudim.get(p["amud"])
        if a is None or a.get("special"):
            continue
        ln = next((l for l in a["lines"] if l["n"] == p["line"]), None)
        if ln is None or not ln["t"].startswith(p["expect"]):
            notes.add("вставка буквы-картинки не подошла к тексту — проверьте special_amudim.json",
                      f"амуд {p['amud']} стр. {p['line']}")
            continue
        k = len(p["prepend"])
        ln["t"] = p["prepend"] + ln["t"]
        for key in ("shem", "shem_b", "shem_c"):
            if key in ln:
                ln[key] = [[x + k, y + k] for x, y in ln[key]]
        for key in ("large", "small", "dotted", "ktia"):
            if key in ln:
                ln[key] = [x + k for x in ln[key]]
        if p.get("large"):
            ln["large"] = sorted(set(ln.get("large", [])) | set(range(k)))


def build_reference(inputs: list, log=print, special_path: Path = SPECIAL_FILE) -> dict:
    notes = Notes()
    amudim, outlines, sources = {}, [], []
    for path in _pdf_files(inputs):
        doc = pymupdf.open(path)
        sources.append(Path(path).name)
        prev = None
        for i, page in enumerate(doc):
            a = parse_page(page, i, notes, prev)
            if a is None:
                notes.add("страница не похожа на амуд — пропущена", f"{Path(path).name} стр. {i + 1}")
                continue
            prev = a["amud"]
            if a["amud"] in amudim or any(o["amud"] == a["amud"] for o in outlines):
                notes.add("амуд встретился дважды — оставлен первый", f"амуд {a['amud']} ({Path(path).name} стр. {i + 1})")
                continue
            if a.get("outline"):
                outlines.append(a)
            else:
                amudim[a["amud"]] = a
            if len(doc) > 20 and (i + 1) % 50 == 0:
                log(f"   {Path(path).name}: разобрано страниц {i + 1} из {len(doc)}")
    _apply_special(amudim, outlines, notes, special_path)
    order = sorted(amudim)
    for a, b in zip(order, order[1:]):
        if b != a + 1:
            notes.add("между амудами пропуск — эталон неполный", f"после {a} идёт {b}")
    counts = Counter(len(amudim[a]["lines"]) for a in order)
    if len(counts) > 1:
        usual = counts.most_common(1)[0][0]
        for a in order:
            if len(amudim[a]["lines"]) != usual:
                notes.add(f"число строк отличается от обычного ({usual})", f"амуд {a}: {len(amudim[a]['lines'])}")
    data = {"format": FORMAT, "sources": sources, "amudim": [amudim[a] for a in order], "warnings": notes.lines()}
    data["alerts"] = find_alerts(data, log)
    return data


def find_alerts(data: dict, log=print) -> list:
    """
    Места, где пометки тикуна расходятся с масоретским текстом (нужна папка mam/): не та глава, глава набрана
    не по правилу, Имя не выделено. Буквы эталона при этом не меняются; суфлёр в таких местах предупреждает.
    """
    try:
        from check_reference import Check
        from mam import Mam, load_layout
        mam = Mam()
        if not mam.tokens:
            return []
        ref = Reference(dict(data, alerts=[]))
        c = Check(ref, mam, load_layout(mam))
    except (ImportError, OSError, ValueError) as e:
        log(f"   сверка с масорой при сборке пропущена: {e}")
        return []
    out = []
    for d in c.break_issues():
        it = ref[d["ri"]]
        out.append({"amud": it["amud"], "line": it["line"], "pos": it["pos_in_line"], "kind": d["kind"],
                    "tikkun": d["tikkun"], "masora": d["masora"], "form": d["form"], "text": c.describe_break(d)})
    for ri, word in c.unmarked_names():
        it = ref[ri]
        out.append({"amud": it["amud"], "line": it["line"], "pos": it["pos_in_line"], "kind": "name",
                    "text": f"{c.place(it)}: Имя, в тикуне не выделено плашкой"})
    return sorted(out, key=lambda al: (al["amud"], al["line"], al["pos"]))


def summary(ref: Reference) -> list:
    from reference import DOTTED, KTIA, LARGE, SHEM, SMALL
    out = []
    am = ref.amudim
    if not am:
        return ["эталон пуст"]
    out.append(f"амудов: {len(am)} (с {am[0]} по {am[-1]}); букв: {ref.letter_count}"
               + (f"; перевёрнутых нунов: {len(ref) - ref.letter_count}" if len(ref) != ref.letter_count else ""))
    br = Counter(ref.breaks().values())
    out.append("пропуски: " + ", ".join(f"{name} {br.get(key, 0)}" for key, name in
                                         (("petucha", "פתוחה"), ("setuma", "סתומה"), ("gap", "набранные контуром (песни и особые)"),
                                          ("book", "между книгами"))))
    names = Counter()
    for i in ref.flagged(SHEM):
        it = ref[i]
        if i == 0 or not ref[i - 1]["shem"] or it["word_start"]:
            names[it["shem_kind"]] += 1
    out.append(f"Имён: {sum(names.values())} (букв {ref.count_flag(SHEM)}): שם קודש {names[1]}, "
               f"ספק קודש {names[2]}, ספק לחומרא {names[3]}")

    def places(bit):
        return ", ".join(f"«{it['letter']}» в {it['word_text']} (амуд {it['amud']}, стр. {it['line']})"
                         for it in (ref[i] for i in ref.flagged(bit)))
    for bit, name in ((LARGE, "большие буквы"), (SMALL, "малые буквы"), (KTIA, "ואו קטיעא")):
        n = ref.count_flag(bit)
        out.append(f"{name}: {n}" + (f" — {places(bit)}" if n else ""))
    dotted = ref.flagged(DOTTED)
    words = []
    for i in dotted:
        it = ref[i]
        key = (it["amud"], it["line"], it["word_text"])
        if key not in words:
            words.append(key)
    out.append(f"буквы с точкой сверху: {len(dotted)} в {len(words)} словах — "
               + ", ".join(f"{w} (амуд {a}, стр. {l})" for a, l, w in words))
    return out


def main():
    console()
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("pdf", nargs="+", help="PDF тикуна: один файл, несколько файлов или папка")
    ap.add_argument("-o", "--out", default="reference.json")
    ap.add_argument("--print", type=int, nargs="*", metavar="АМУД", help="напечатать разобранные строки амудов")
    ap.add_argument("--special", default=str(SPECIAL_FILE), help="вставка для страниц, набранных кривыми")
    args = ap.parse_args()

    data = build_reference(args.pdf, special_path=Path(args.special))
    if not data["amudim"]:
        print("В этих файлах не нашлось ни одного амуда (нужна колонка номеров строк 1..42).", file=sys.stderr)
        return 2
    save_reference(data, args.out)
    ref = Reference(data)
    for line in summary(ref):
        print(line)
    if args.print is not None:
        for amud in (args.print or ref.amudim):
            print(f"--- амуд {amud}")
            for ln in ref.lines(amud):
                print(f"  {ln['n']:2d} {ln['t']}")
    for w in data["warnings"]:
        print("ЗАМЕЧАНИЕ:", w, file=sys.stderr)
    if data.get("alerts"):
        print(f"пометки тикуна расходятся с масорой в {len(data['alerts'])} местах (суфлёр там предупреждает):")
        for al in data["alerts"]:
            print("   " + al["text"])
    print(f"записан {args.out}; теперь сверка: python check_reference.py {args.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
