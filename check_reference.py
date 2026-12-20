#!/usr/bin/env python3
"""
Независимая сверка эталона с масоретским текстом (MAM, папка mam/ — см. mam.py).

    python check_reference.py reference.json          # итог и всё, что не сошлось
    python check_reference.py reference.json --all    # ещё и подробности раскладки по строкам

Сверяется всё, что софер должен написать: каждая буква, деление на слова, главы פתוחה/סתומה,
пробелы в песнях, большие и малые буквы, перевёрнутые нуны, а также деление на столбцы и строки
(с независимой раскладкой свитка на 245 столбцов по 42 строки). Эталон может быть неполным.

Текст для сверки — чтение сефардских и ашкеназских свитков. В девяти местах, где йеменские
свитки пишут иначе, программа сообщает, какому чтению следует тикун.
"""
import argparse
import bisect
import sys
from array import array
from collections import Counter
from pathlib import Path

from mam import BOOKS, MAM_DIR, Mam, load_layout
from reference import DOTTED, KTIA, LARGE, NUN_HAFUKHA, SMALL, console, load_reference


# ------------------------------------------------------------------------------------------------
# Выравнивание двух строк букв
# ------------------------------------------------------------------------------------------------
def _common(a: str, i: int, b: str, j: int) -> int:
    n = min(len(a) - i, len(b) - j)
    k, step = 0, 4096
    while k < n:
        s = min(step, n - k)
        if a[i + k:i + k + s] == b[j + k:j + k + s]:
            k += s
        elif s == 1:
            break
        else:
            step = s // 2
    return k


def _resync(a: str, i: int, b: str, j: int, K: int = 12, D: int = 900):
    """Ближайшее место после расхождения, где тексты снова совпадают K букв подряд: (di, dj)."""
    grams = {}
    for dj in range(min(D, len(b) - j - K + 1)):
        grams.setdefault(b[j + dj:j + dj + K], dj)
    best = None
    for di in range(min(D, len(a) - i - K + 1)):
        if best is not None and di >= best[0]:
            break
        dj = grams.get(a[i + di:i + di + K])
        if dj is not None and (best is None or di + dj < best[0]):
            best = (di + dj, di, dj)
    if best is not None:
        return best[1], best[2]
    for off in range(0, 8000, 40):                 # крупная потеря (страница): ищем дальше по всему тексту
        g = a[i + off:i + off + 40]
        if len(g) < 40:
            break
        p = b.find(g, j)
        if p >= 0:
            return off, p - j
    if len(a) - i <= K:                            # хвост короче K букв
        return len(a) - i, min(len(b) - j, len(a) - i)
    return None


def align(a: str, b: str, j0: int):
    """[("eq", i, j, n) | ("diff", i, di, j, dj) | ("lost", i, j)] для a[0:] против b[j0:]."""
    segs, i, j = [], 0, j0
    while i < len(a) and j < len(b):
        k = _common(a, i, b, j)
        if k:
            segs.append(("eq", i, j, k))
            i += k
            j += k
            continue
        r = _resync(a, i, b, j)
        if r is None:
            segs.append(("lost", i, j))
            return segs
        segs.append(("diff", i, r[0], j, r[1]))
        i += r[0]
        j += r[1]
    if i < len(a):
        segs.append(("lost", i, j))
    return segs


def find_start(a: str, b: str, hint: int = 0):
    for off in range(0, min(len(a), 2000), 20):
        g = a[off:off + 30]
        if len(g) < 12:
            break
        p = b.find(g, max(0, hint))
        if p < 0:
            p = b.find(g)
        if p >= off:
            return p - off
    return None


# ------------------------------------------------------------------------------------------------
# Сверка
# ------------------------------------------------------------------------------------------------
class Check:
    def __init__(self, ref, mam: Mam, layout: dict = None):
        self.ref, self.mam, self.layout = ref, mam, layout
        self.keep = [i for i, ch in enumerate(ref.letters) if ch != NUN_HAFUKHA]
        self.a = "".join(ref.letters[i] for i in self.keep)
        self.r2m = array("i", [-1]) * len(ref)        # буква эталона -> буква MAM
        self.m2r = array("i", [-1]) * len(mam.letters)
        self.diffs, self.lost, self.runs = [], [], []
        self._align()

    def _align(self):
        ref, keep, a, b = self.ref, self.keep, self.a, self.mam.letters
        am, start, hint = ref.amudim, 0, 0
        for k in range(1, len(am) + 1):
            if k < len(am) and am[k] == am[k - 1] + 1:
                continue
            lo = bisect.bisect_left(keep, ref.amud_span(am[start])[0])
            hi = bisect.bisect_left(keep, ref.amud_span(am[k - 1])[1])
            part = a[lo:hi]
            j0 = find_start(part, b, hint)
            if j0 is None:
                self.lost.append(f"амуды {am[start]}–{am[k - 1]}: начало не найдено в тексте Торы")
                start = k
                continue
            j_end = j0
            for seg in align(part, b, j0):
                if seg[0] == "eq":
                    _, i, j, n = seg
                    for x in range(n):
                        self.r2m[keep[lo + i + x]] = j + x
                        self.m2r[j + x] = keep[lo + i + x]
                    j_end = j + n
                elif seg[0] == "diff":
                    _, i, di, j, dj = seg
                    self.diffs.append((keep[min(lo + i, len(keep) - 1)], part[i:i + di], j, b[j:j + dj]))
                    j_end = j + dj
                else:
                    it = ref[keep[min(lo + seg[1], len(keep) - 1)]]
                    self.lost.append(f"{self.place(it)}: дальше тексты не сходятся — "
                                     f"тикун [{part[seg[1]:seg[1] + 14]}], должно быть [{b[seg[2]:seg[2] + 14]}]")
            self.runs.append((am[start], am[k - 1], j0, j_end))
            hint, start = j_end, k

    # --- вспомогательное ----------------------------------------------------------------------
    def place(self, it: dict, j: int = None) -> str:
        j = self.r2m[it["index"]] if j is None else j
        verse = f" ({self.mam.verse(self.mam.token_at(j)[0])})" if j is not None and j >= 0 else ""
        return f"амуд {it['amud']} стр. {it['line']} «{it['word_text']}»{verse}"

    def matched(self) -> int:
        return sum(1 for x in self.r2m if x >= 0)

    # --- буквы и слова ------------------------------------------------------------------------
    def letters(self) -> tuple:
        """(ошибки, варианты общин): строки для печати."""
        errors, variants = [], []
        for ri, r, j, w in self.diffs:
            it = self.ref[ri]
            tok = self.mam.tokens[self.mam.token_at(j)[0]]
            if tok["alt"] and it["word_text"] == tok["alt"]:
                variants.append(f"{self.place(it, j)}: как в йеменских свитках и Кетер; в сефардских и "
                                f"большинстве ашкеназских «{tok['w']}»")
                continue
            cut = lambda s: s if len(s) <= 40 else s[:40] + f"… (всего {len(s)} букв)"
            if len(r) == 1 and len(w) == 1:
                errors.append(f"{self.place(it, j)}: в тикуне «{r}», должно быть «{w}»")
            elif r and not w:
                errors.append(f"{self.place(it, j)}: в тикуне лишнее [{cut(r)}]")
            elif w and not r:
                errors.append(f"{self.place(it, j)}: в тикуне не хватает [{cut(w)}]")
            else:
                errors.append(f"{self.place(it, j)}: в тикуне [{cut(r)}], должно быть [{cut(w)}]")
        for k, tok in enumerate(self.mam.tokens):                 # где тикун следует сефардско-ашкеназскому чтению
            if tok["alt"] and tok["w"] != NUN_HAFUKHA:
                pos = self.mam.tok_start[bisect.bisect_left(self.mam.tok_of, k)]
                ri = self.m2r[pos]
                if ri >= 0 and self.ref[ri]["word_text"] == tok["w"]:
                    variants.append(f"{self.place(self.ref[ri], pos)}: как в сефардских и ашкеназских свитках "
                                    f"(в йеменских «{tok['alt']}»)")
        return errors, variants

    def words(self) -> list:
        out = []
        ref_ws = bytearray(len(self.ref))
        for i in self.ref._ws:
            ref_ws[i] = 1
        mam_ws = bytearray(len(self.mam.letters))
        for p in self.mam.tok_start:
            mam_ws[p] = 1
        for ri, j in enumerate(self.r2m):
            if j >= 0 and ref_ws[ri] != mam_ws[j]:
                it = self.ref[ri]
                side = "в тикуне здесь начинается слово, а должно быть слитно" if ref_ws[ri] else \
                       "в тикуне слитно, а должно начинаться новое слово"
                out.append(f"{self.place(it, j)}: {side}")
        return out

    # --- главы, пробелы песен, особые буквы -----------------------------------------------------
    def break_issues(self) -> list:
        """
        Расхождения в главах и пробелах песен: [{"ri", "j", "kind", "tikkun", "masora", "form"}].
        kind "type" — в тикуне не та глава (или её нет); kind "form" — глава та, но пропуск стоит не там,
        где ему положено: פתוחה — до конца строки, סתומה — в середине строки.
        """
        ref, mam = self.ref, self.mam
        forms_all = ref.break_forms()
        mine, forms = {}, {}
        for i, typ in ref.breaks().items():           # разрыв перед перевёрнутым нуном относим к следующей букве
            f = forms_all.get(i)
            while i < len(ref) and ref.letters[i] == NUN_HAFUKHA:
                i += 1
            mine[i], forms[i] = typ, f
        # Главы — из текста. Пробелы песен — из раскладки свитка: в сефардских и ашкеназских свитках Аазину
        # пишется в 70 строк, а пометки пробелов в самом тексте MAM следуют 67 строкам Кетер.
        song_gap, optional = None, set()
        if self.layout:
            song_gap = {a for ln in self.layout.values() if ln["song"] for a, _ in ln["frags"][1:]}
            k = mam.by_addr.get((2, 15, 19, 19))      # последнее «הים» Песни моря: в части свитков перед ним пробел
            if k is not None:
                optional.add(mam.tok_start[bisect.bisect_left(mam.tok_of, k)])
        want, carry = {}, None
        for k, tok in enumerate(mam.tokens):
            gap = (k in song_gap) if song_gap is not None else tok["shira"]
            typ = tok["brk"] or ("gap" if gap else None) or carry
            carry = None
            if tok["w"] == NUN_HAFUKHA:
                carry = typ
                continue
            if typ:
                want[mam.tok_start[bisect.bisect_left(mam.tok_of, k)]] = typ
        out = []
        for ri, j in enumerate(self.r2m):
            if j < 0:
                continue
            a, b, f = mine.get(ri), want.get(j), forms.get(ri)
            if a == "book":
                a = b                                   # между книгами глава по масоре — פתוחה; у нас 4 пустые строки
                f = "blank"
            if a != b:
                if a == "gap" and b is None and j in optional:
                    continue
                out.append({"ri": ri, "j": j, "kind": "type", "tikkun": a, "masora": b, "form": f})
            elif (b == "petucha" and f in ("mid", "start")) or (b == "setuma" and f in ("end", "blank", "start")):
                out.append({"ri": ri, "j": j, "kind": "form", "tikkun": a, "masora": b, "form": f})
        return out

    def describe_break(self, d: dict) -> str:
        names = {"petucha": "פתוחה", "setuma": "סתומה", "gap": "вставка контуром (как пробел песни)", None: "пропуска нет"}
        forms = {"mid": "пропуск в середине строки, текст продолжается на той же строке",
                 "start": "пропуск — отступ в начале строки", "end": "пропуск до конца строки",
                 "blank": "пустая строка", None: ""}
        where = self.place(self.ref[d["ri"]], d["j"])
        if d["kind"] == "type":
            form = f" ({forms[d['form']]})" if d["form"] and d["tikkun"] else ""
            return f"{where}: перед словом в тикуне {names.get(d['tikkun'], d['tikkun'])}{form}, по масоре {names.get(d['masora'], d['masora'])}"
        usual = "до конца строки" if d["masora"] == "petucha" else "в середине строки"
        return f"{where}: {names[d['masora']]}, но в тикуне {forms[d['form']]} (обычно — {usual})"

    def special(self) -> list:
        ref, mam, out = self.ref, self.mam, []
        want = {}
        for k, tok in enumerate(mam.tokens):
            if tok["w"] == NUN_HAFUKHA:
                continue
            pos = mam.tok_start[bisect.bisect_left(mam.tok_of, k)]
            for key, bit in (("large", LARGE), ("small", SMALL), ("ktia", KTIA)):
                for p in tok[key]:
                    want[pos + p] = bit
        names = {LARGE: "большая", SMALL: "малая", KTIA: "ואו קטיעא", 0: "обычная"}
        for ri, j in enumerate(self.r2m):
            if j < 0:
                continue
            a = ref._flags[ri] & (LARGE | SMALL | KTIA)
            b = want.get(j, 0)
            if a != b:
                out.append(f"{self.place(ref[ri], j)}: буква «{ref.letters[ri]}» в тикуне {names.get(a, a)}, "
                           f"должна быть {names.get(b, b)}")
        # перевёрнутые нуны: перед каким словом стоят
        mine = [self.r2m[i + 1] if i + 1 < len(ref) else -1 for i, ch in enumerate(ref.letters) if ch == NUN_HAFUKHA]
        theirs = []
        for k, tok in enumerate(mam.tokens):
            if tok["w"] == NUN_HAFUKHA:
                x = bisect.bisect_right(mam.tok_of, k)
                theirs.append(mam.tok_start[x] if x < len(mam.tok_start) else -1)
        covered = [j for j in theirs if j < 0 or self.m2r[j] >= 0 or j >= len(mam.letters)]
        if sorted(mine) != sorted(covered):
            out.append(f"перевёрнутые нуны: в тикуне {len(mine)}, в этой части текста должно быть {len(covered)} "
                       f"(или стоят не на тех местах)")
        return out

    # --- Имена, не выделенные в тикуне ----------------------------------------------------------
    # «אֵל» с цере и «אֲדֹנָי» с камацем по огласовке — Имена; ниже места, где такое же написание Именем не является.
    NOT_NAMES = {
        (1, 19, 8), (1, 19, 25), (1, 26, 3), (1, 26, 4), (3, 18, 27), (5, 4, 42), (5, 7, 22), (5, 19, 11),  # הָאֵל = «эти»
        (1, 31, 29), (5, 28, 32),       # לְאֵל יָדִי — «в силах»
        (2, 34, 14), (5, 32, 12),       # אֵל אַחֵר, אֵל נֵכָר — чужой бог
        (4, 3, 24),                     # לָאֵל — имя человека
    }

    def unmarked_names(self) -> list:
        """[(номер буквы эталона, слово)] — «אל» и «אדני», которые по огласовке Имена, а в тикуне не выделены."""
        import re
        v = "[\u05b0-\u05c7]*"
        pre = "(?:[והלכבמ]" + v + "){0,2}"
        el = re.compile(pre + "א\u05b5" + v + "ל" + v + "$")
        adonai = re.compile(pre + "א" + v + "ד" + v + "נ\u05b8" + v + "י" + v + "$")
        out = []
        for k, tok in enumerate(self.mam.tokens):
            if not (el.match(tok["p"]) or adonai.match(tok["p"])) or (tok["b"], tok["c"], tok["v"]) in self.NOT_NAMES:
                continue
            ri = self.m2r[self.mam.tok_start[bisect.bisect_left(self.mam.tok_of, k)]]
            if ri >= 0 and not any(self.ref._flags[i] & 1 for i in range(ri, ri + len(tok["w"]))):
                out.append((ri, tok["w"]))
        return out

    # --- раскладка ------------------------------------------------------------------------------
    def lines(self) -> dict:
        """Сравнение деления на столбцы и строки с независимой раскладкой."""
        if not self.layout:
            return {}
        mam, ref = self.mam, self.ref
        starts = sorted((fr[0][0], key) for key, fr in ((k, v["frags"]) for k, v in self.layout.items()) if fr)
        tok_keys = [s[0] for s in starts]
        res = {"same": 0, "moved": 0, "total": 0, "columns_bad": [], "shift": {}, "blank": []}
        for amud in ref.amudim:
            first = True
            for ln in ref.lines(amud):
                i = ref.find(amud, ln["n"])
                if not ln.get("t"):
                    if self.layout.get((amud, ln["n"]), {}).get("frags"):
                        res["blank"].append((amud, ln["n"]))
                    continue
                while i < len(ref) and ref.letters[i] == NUN_HAFUKHA:
                    i += 1
                j = self.r2m[i] if i < len(ref) else -1
                if j < 0:
                    continue
                tok, pos = mam.token_at(j)
                col, line = starts[bisect.bisect_right(tok_keys, tok) - 1][1]
                res["total"] += 1
                exact = pos == 0 and self.layout[(col, line)]["frags"][0][0] == tok
                if first:
                    first = False
                    if (col, line) != (amud, 1 if ln["n"] == 1 else line) or not exact:
                        res["columns_bad"].append(amud)
                d = (col - amud) * 42 + line - ln["n"]
                if exact and d == 0:
                    res["same"] += 1
                else:
                    res["moved"] += 1
                if d:
                    res["shift"].setdefault(amud, Counter())[d] += 1
        return res


def main():
    console()
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("reference")
    ap.add_argument("--mam", default=str(MAM_DIR), help="папка с текстом MAM (Gen.json ... Deut.json, breaks.json)")
    ap.add_argument("--all", action="store_true", help="подробности раскладки по амудам")
    args = ap.parse_args()

    ref = load_reference(args.reference)
    mam = Mam(Path(args.mam))
    if not mam.tokens:
        print(f"В папке {args.mam} нет текста MAM (Gen.json, Exod.json, Lev.json, Num.json, Deut.json).")
        return 2
    try:
        layout = load_layout(mam, Path(args.mam) / "breaks.json")
    except (OSError, ValueError) as e:
        layout = None
        print("раскладка свитка не прочитана, строки не сверяются:", e)
    c = Check(ref, mam, layout)
    am = ref.amudim
    nuns = len(ref) - ref.letter_count
    print(f"эталон: амудов {len(am)} (с {am[0]} по {am[-1]}), букв {ref.letter_count}"
          + (f", перевёрнутых нунов {nuns}" if nuns else ""))
    for a0, a1, j0, j1 in c.runs:
        print(f"   амуды {a0}–{a1}: {mam.verse(mam.token_at(j0)[0])} — {mam.verse(mam.token_at(max(j0, j1 - 1))[0])}")
    whole = len(c.runs) == 1 and c.runs[0][2] == 0 and c.runs[0][3] == len(mam.letters)
    if whole:
        per = Counter()
        for tok in mam.tokens:
            if tok["w"] != NUN_HAFUKHA:
                per[tok["b"]] += len(tok["w"])
        print("   вся Тора: должно быть " + ", ".join(f"{name} {per[k]}" for k, (_, name) in enumerate(BOOKS, 1))
              + f" — всего {len(mam.letters)}")

    problems = 0
    for msg in c.lost:
        print("НЕ СОШЛОСЬ:", msg)
        problems += 1
    errors, variants = c.letters()
    words, spec = c.words(), c.special()
    issues = c.break_issues()
    brk = [c.describe_break(d) for d in issues if d["kind"] == "type"]
    forms = [c.describe_break(d) for d in issues if d["kind"] == "form"]
    for title, items in (("БУКВЫ", errors), ("ДЕЛЕНИЕ НА СЛОВА", words),
                         ("ОСОБЫЕ БУКВЫ (большие, малые, קטיעא, нуны)", spec),
                         ("ГЛАВЫ И ПРОБЕЛЫ ПЕСЕН — в тикуне не то, что по масоре", brk),
                         ("ГЛАВЫ — та же глава, но пропуск стоит необычно", forms)):
        if title == "БУКВЫ":
            print(f"\n{title}: сверено {c.matched()} из {len(c.a)}; расхождений {len(items)}")
        else:
            print(f"{title}: расхождений {len(items)}")
        for t in items[:60]:
            print("   " + t)
        if len(items) > 60:
            print(f"   … и ещё {len(items) - 60}")
        problems += len(items)
    names = c.unmarked_names()
    print(f"ИМЕНА «אל» и «אדני», которые в тикуне не выделены плашкой: {len(names)}")
    for ri, w in names:
        print("   " + c.place(ref[ri]))
    if variants:
        print("ГДЕ СВИТКИ ОБЩИН ПИШУТ ПО-РАЗНОМУ — чему следует тикун:")
        for t in variants:
            print("   " + t)
    br = Counter(ref.breaks().values())
    print(f"всего в эталоне: פתוחה {br.get('petucha', 0)}, סתומה {br.get('setuma', 0)}, пробелов песен и вставок "
          f"контуром {br.get('gap', 0)}, переходов между книгами {br.get('book', 0)}; букв с точкой сверху "
          f"{ref.count_flag(DOTTED)} (точки по масоре здесь не сверяются)")

    res = c.lines()
    if res:
        print(f"\nРАСКЛАДКА: строк {res['total']}; начинаются с того же слова, что в независимой раскладке, — "
              f"{res['same']}; делятся иначе — {res['moved']}")
        if res["columns_bad"]:
            print("   амуды, которые начинаются не с того слова: " + ", ".join(map(str, res["columns_bad"])))
            problems += len(res["columns_bad"])
        else:
            print("   все амуды начинаются с тех же слов")
        far = {a: cnt for a, cnt in res["shift"].items() if any(abs(d) > 1 for d in cnt) or sum(cnt.values()) > 30}
        if far and args.all:
            print("   амуды, где текст сдвинут на строку и больше: " + ", ".join(
                f"{a} ({'/'.join(f'{d:+d}×{n}' for d, n in sorted(cnt.items()))})" for a, cnt in sorted(far.items())))
        if res["blank"]:
            print("   пустые строки там, где в раскладке текст: " + ", ".join(f"амуд {a} стр. {n}" for a, n in res["blank"]))
        if args.all:
            for a, cnt in sorted(res["shift"].items()):
                print(f"      амуд {a}: " + ", ".join(f"сдвиг {d:+d} строк — {n}" for d, n in sorted(cnt.items())))

    text_bad = len(c.lost) + len(errors) + len(words) + len(spec)
    if text_bad:
        print(f"\nИТОГ: в тексте не сошлось мест: {text_bad}. Пока они не разобраны, эталоном пользоваться нельзя.")
        return 1
    if issues or names:
        print(f"\nИТОГ: буквы, слова и особые буквы сходятся с масоретским текстом полностью. "
              f"В пометках тикуна есть расхождения: главы — {len(issues)} мест, невыделенные Имена — {len(names)} "
              f"(см. выше). Покажите их соферу; суфлёр в этих местах предупреждает голосом.")
        return 0
    print("\nИТОГ: эталон сходится с масоретским текстом: буквы, слова, главы и особые буквы — без расхождений.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
