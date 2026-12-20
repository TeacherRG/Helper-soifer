#!/usr/bin/env python3
"""
Вставка для амудов, набранных в PDF кривыми (Песнь моря — 78, Аазину — 242 и 243).

    python make_special.py тикун.pdf reference.json      # -> special_amudim.json

В таких страницах нет текстового слоя, поэтому:
  * буквы берутся из масоретского текста (mam/), от конца предыдущего амуда до начала следующего;
  * деление на строки — из независимой раскладки свитка (mam/breaks.json): строки песен каноничны;
    отличия этого тикуна, прочитанные со страницы, записаны ниже в LINE_FIXES;
  * Имена и их вид (שם קודש / ספק קודש) — по плашкам, нарисованным на странице;
  * большие и малые буквы, главы и пробелы песен — по масоретскому тексту.
reference.json должен быть собран без этой вставки (по остальным 242 страницам).
Запускать заново нужно, только если изменился PDF; результат проверяется check_reference.py.
"""
import json
import sys
from pathlib import Path

import pymupdf

from check_reference import Check
from mam import Mam, load_layout
from reference import console, load_reference, make_line

# Отличия раскладки этого тикуна от обычной (прочитано со страницы):
#   амуд 78: Имя стоит в конце 2-й строки (а не в начале 3-й) и в начале 5-й (а не в конце 4-й);
#            последняя строка песни (36) разбита на три части; строки 41 и 42 начинаются словом раньше.
LINE_FIXES = {
    78: {"move_first_word_up": [3], "move_last_word_down": [4, 40, 41], "split_last_word": [36]},
}
PREFIX = "והבכלמש"
STEMS = ("יהוה", "אלהי", "אלוה", "אלה", "אלי", "אל", "אדני", "שדי", "יה")


def name_start(word: str):
    """С какой буквы слова начинается Имя (None — это не Имя)."""
    for p in range(0, 3):
        rest = word[p:]
        if all(ch in PREFIX for ch in word[:p]) and any(
                rest == s or (s in ("יהוה", "אלהי", "אלוה", "אדני") and rest.startswith(s)) for s in STEMS):
            return p
    return None


def page_names(page) -> dict:
    """{строка: [(x правого края, вид)]} — плашки Имён на странице, справа налево."""
    nums = {}
    for b in page.get_text("rawdict")["blocks"]:
        if b["type"] != 0:
            continue
        for ln in b["lines"]:
            for s in ln["spans"]:
                t = "".join(c["c"] for c in s["chars"]).strip()
                if t.isdigit() and 1 <= int(t) <= 42 and s["size"] < 16 and s["font"].startswith("Stam") and s["bbox"][0] > 440:
                    nums.setdefault(int(t), (s["bbox"][1] + s["bbox"][3]) / 2)
    def nearest(y):
        return min(nums, key=lambda k: abs(nums[k] - y))

    out, bars = {}, {}
    for d in page.get_drawings():
        col, w, r = d.get("color"), d.get("width") or 0, d["rect"]
        if d["type"] != "s" or col is None or max(col) > 0.05 or r.height > 3:
            continue
        n = nearest((r.y0 + r.y1) / 2)
        if w >= 12:                                    # сплошная чёрная плашка: שם קודש
            out.setdefault(n, []).append((r.x1, 1))
        elif 4.5 <= w <= 7:                            # две полосы с одним и тем же x: ספק קודש (строка — по верхней)
            key = (round(r.x0), round(r.x1))
            bars[key] = min(bars.get(key, n), n)
    for (x0, x1), n in bars.items():
        out.setdefault(n, []).append((float(x1), 2))
    return {n: sorted(v, reverse=True) for n, v in out.items()}


def build(pdf_path: str, ref_path: str) -> dict:
    doc = pymupdf.open(pdf_path)
    mam = Mam()
    layout = load_layout(mam)
    ref = load_reference(ref_path)
    c = Check(ref, mam, None)
    have = set(ref.amudim)
    missing = [a for a in range(min(have), max(have) + 1) if a not in have]
    out = {}
    for amud in missing:
        prev_i, next_i = ref.amud_span(amud - 1)[1] - 1, ref.amud_span(amud + 1)[0]
        lo = mam.token_at(c.r2m[prev_i])[0] + 1 if (amud - 1) in have else layout[(amud, 1)]["frags"][0][0]
        hi = mam.token_at(c.r2m[next_i])[0] if (amud + 1) in have else layout[(amud + 1, 1)]["frags"][0][0]
        frags = {n: [list(range(a, b)) for a, b in layout[(amud, n)]["frags"]] for n in range(1, 43)}
        fix = LINE_FIXES.get(amud, {})
        for n in fix.get("move_first_word_up", []):
            frags[n - 1][-1].append(frags[n][0].pop(0))
        for n in fix.get("move_last_word_down", []):
            frags[n + 1][0].insert(0, frags[n][-1].pop())
        for n in fix.get("split_last_word", []):
            frags[n].append([frags[n][-1].pop()])
        flat = [k for n in range(1, 43) for f in frags[n] for k in f]
        if flat != list(range(lo, hi)):
            raise SystemExit(f"амуд {amud}: строки раскладки не покрывают текст между соседними амудами")
        names = page_names(doc[amud - 1])
        lines, used = [], 0
        for n in range(1, 43):
            words, gaps = [], {}
            cands = []
            for fi, f in enumerate(frags[n]):
                for k in f:
                    tok = mam.tokens[k]
                    if k == f[0] and (fi > 0 or tok["brk"]):
                        typ = tok["brk"] or "gap"
                        if fi == 0 and lines and not lines[-1]["t"]:
                            lines[-1].setdefault("gaps", {})["0"] = typ      # перед главой — пустая строка
                        elif fi == 0 and lines:
                            lines[-1].setdefault("gaps", {})[str(len(lines[-1]["t"].split()))] = typ
                        else:
                            gaps[len(words)] = typ
                    word = [{"letter": ch, "large": i in tok["large"], "small": i in tok["small"]}
                            for i, ch in enumerate(tok["w"])]
                    if name_start(tok["w"]) is not None:
                        cands.append(word)
                    words.append(word)
            marks = names.get(n, [])
            if len(marks) > len(cands):
                raise SystemExit(f"амуд {amud} стр. {n}: плашек Имён больше, чем подходящих слов")
            if len(marks) < len(cands):                # не каждое «אל» — Имя: Четырёхбуквенное выделено всегда
                tetra = [w for w in cands if "יהוה" in "".join(l["letter"] for l in w)]
                rest = [w for w in cands if w not in tetra]
                keep = (tetra + rest)[:len(marks)]
                cands = [w for w in cands if w in keep]
            for word, (_, kind) in zip(cands, marks):
                p = name_start("".join(l["letter"] for l in word))
                for l in word[p:]:
                    l["shem"] = True
                    l["shem_b"] = kind == 2
            used += len(marks)
            lines.append(make_line(n, words, gaps))
        if used != sum(len(v) for v in names.values()):
            raise SystemExit(f"амуд {amud}: не все плашки Имён привязаны к словам")
        out[str(amud)] = {"lines": lines}
    return {"about": "Амуды, набранные в PDF тикуна кривыми: текст — масоретский (mam/), строки — по раскладке "
                     "свитка и по странице, Имена — по плашкам на странице. Собрано make_special.py.",
            "amudim": out, "patches": []}


def main():
    console()
    if len(sys.argv) < 3:
        print(__doc__)
        return 2
    data = build(sys.argv[1], sys.argv[2])
    path = Path(sys.argv[3] if len(sys.argv) > 3 else Path(__file__).with_name("special_amudim.json"))
    path.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    for amud, a in data["amudim"].items():
        n_names = sum(len(l.get("shem", [])) for l in a["lines"])
        print(f"амуд {amud}: строк {len(a['lines'])}, слов {sum(len(l['t'].split()) for l in a['lines'])}, Имён {n_names}")
    print("записано:", path)
    return 0


if __name__ == "__main__":
    sys.exit(main())
