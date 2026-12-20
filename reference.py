#!/usr/bin/env python3
"""
Эталон — текст тикуна построчно — и доступ к нему «буква за буквой».

Файл reference.json (формат 2) хранит амуды как строки текста с пометками, а не каждую букву
отдельной записью: весь свиток (245 амудов, ~305 тысяч букв) занимает около 1 МБ и читается
за доли секунды. Старый файл (формат 1, список letter_stream) тоже читается.

    ref = load_reference("reference.json")
    len(ref)            # сколько знаков писать (буквы + два перевёрнутых нуна)
    ref[i]              # запись о букве: amud, line, letter, word_text, shem, break_before, ...
    ref.find(124, 9)    # номер первой буквы 9-й строки 124-го амуда
    ref.words(124)      # слова амуда (списки записей о буквах)

Строка в файле:
    {"n": 9, "t": "слова через пробел",
     "shem": [[4, 8]],          # буквы Имён: полуинтервалы позиций букв в строке (пробелы не считаются)
     "shem_b": [[4, 8]],        # из них ספק קודש (в тикуне — буквы контуром, без белой черты)
     "shem_c": [[4, 8]],        # и ספק לחומרא (в тикуне — на плашке с голубыми полосами)
     "large": [0], "small": [3], "dotted": [5],   # большие, малые буквы и буквы с точкой сверху
     "ktia": [7],               # ואו קטיעא (разорванная вав в слове שלום)
     "gaps": {"2": "setuma"}}   # пропуск перед словом №2 (0 — в начале строки, число слов — в конце)
Типы пропусков: petucha, setuma, gap (вставка, набранная контуром: пробелы в песнях и особые места).
"""
from __future__ import annotations

import bisect
import json
import zlib
from array import array
from pathlib import Path

FORMAT = 2
HEBREW_LETTERS = "אבגדהוזחטיכלמנסעפצקרשתךםןףץ"
NUN_HAFUKHA = "\u05c6"          # ׆ перевёрнутый нун (Бемидбар 10:35–36): пишется, но буквой не считается
SHEM, SHEM_B, LARGE, SMALL, DOTTED, KTIA, SHEM_C = 1, 2, 4, 8, 16, 32, 64
_FLAG_KEYS = (("large", LARGE), ("small", SMALL), ("dotted", DOTTED), ("ktia", KTIA))
_RANGE_KEYS = (("shem", SHEM), ("shem_b", SHEM_B), ("shem_c", SHEM_C))
BREAKS = ("petucha", "setuma", "gap", "book")


class Reference:
    """Эталон как последовательность записей о буквах. Записи создаются по запросу, а не хранятся."""

    def __init__(self, data: dict):
        if data.get("format") != FORMAT:
            raise ValueError("ожидается эталон формата 2 (см. load_reference)")
        self.data = data
        self.sources = list(data.get("sources", []))
        self.warnings = list(data.get("warnings", []))
        self._index()

    # --- построение индексов ------------------------------------------------------------------
    def _index(self):
        letters = []
        flags = bytearray()
        self._ws = array("i")        # номер буквы, с которой начинается каждое слово
        self._ls = array("i")        # ... каждая непустая строка
        self._la = array("i")        # амуд непустой строки
        self._ln = array("i")        # её номер в амуде
        self._lw = array("i")        # номер её первого слова в _ws
        self._breaks = {}            # номер буквы -> тип разрыва перед ней
        self._forms = {}             # номер буквы -> где стоит пропуск: end / mid / start / blank
        self._alerts = {}            # номер буквы -> предупреждение (расхождение тикуна с масорой)
        self._line_at = {}           # (амуд, строка) -> номер первой буквы этой строки (или следующей за пустой)
        self._amud_span = {}         # амуд -> (первая буква, буква после последней)
        self.amudim = []
        prev_amud = None
        carry, form, empty_run = None, None, 0
        for a in self.data["amudim"]:
            amud = a["amud"]
            if prev_amud is None or amud != prev_amud + 1:
                carry, form, empty_run = None, None, 0   # между несоседними амудами разрывы не переносятся
            prev_amud = amud
            self.amudim.append(amud)
            start = len(letters)
            for ln in a["lines"]:
                words = ln.get("t", "").split()
                gaps = ln.get("gaps") or {}
                self._line_at[(amud, ln["n"])] = len(letters)
                if not words:
                    empty_run += 1
                    if gaps:
                        carry, form = next(iter(gaps.values())), "blank"
                    continue
                first = len(letters)
                self._ls.append(first)
                self._la.append(amud)
                self._ln.append(ln["n"])
                self._lw.append(len(self._ws))
                for wi, w in enumerate(words):
                    g = gaps.get(str(wi))
                    if g:
                        carry, form = g, ("mid" if wi else "start") if form != "blank" else "blank"
                    if empty_run >= 3:
                        carry, form = "book", "blank"   # четыре пустые строки между книгами
                    empty_run = 0
                    if carry:
                        self._breaks[len(letters)] = carry
                        self._forms[len(letters)] = form
                        carry = form = None
                    self._ws.append(len(letters))
                    letters.extend(w)
                g = gaps.get(str(len(words)))
                if g:
                    carry, form = g, "end"
                flags.extend(bytes(len(letters) - first))
                for key, bit in _RANGE_KEYS:
                    for p, q in ln.get(key, ()):
                        for k in range(first + p, first + q):
                            flags[k] |= bit
                for key, bit in _FLAG_KEYS:
                    for p in ln.get(key, ()):
                        flags[first + p] |= bit
            self._amud_span[amud] = (start, len(letters))
        self.letters = "".join(letters)
        self._flags = bytes(flags)
        self._n = len(self.letters)
        for al in self.data.get("alerts", []):
            i = self.find(al["amud"], al["line"], al.get("pos", 0))
            if i is not None:
                self._alerts[i] = al

    # --- последовательность -------------------------------------------------------------------
    def __len__(self) -> int:
        return self._n

    def __bool__(self) -> bool:
        return self._n > 0

    def __iter__(self):
        for i in range(self._n):
            yield self._item(i)

    def __getitem__(self, i):
        if isinstance(i, slice):
            return [self._item(k) for k in range(*i.indices(self._n))]
        if i < 0:
            i += self._n
        if not 0 <= i < self._n:
            raise IndexError(i)
        return self._item(i)

    def _item(self, i: int) -> dict:
        k = bisect.bisect_right(self._ls, i) - 1
        w = bisect.bisect_right(self._ws, i) - 1
        ws = self._ws[w]
        we = self._ws[w + 1] if w + 1 < len(self._ws) else self._n
        ls = self._ls[k]
        le = self._ls[k + 1] if k + 1 < len(self._ls) else self._n
        f = self._flags[i]
        return {
            "index": i, "amud": self._la[k], "line": self._ln[k], "word": w - self._lw[k], "pos_in_line": i - ls,
            "letter": self.letters[i], "word_start": i == ws, "word_end": i == we - 1,
            "line_start": i == ls, "line_end": i == le - 1,
            # shem_kind: 1 — שם קודש, 2 — ספק קודש, 3 — ספק לחומרא, 0 — не Имя
            "shem": bool(f & SHEM), "shem_kind": (2 if f & SHEM_B else 3 if f & SHEM_C else 1) if f & SHEM else 0,
            "large": bool(f & LARGE), "small": bool(f & SMALL),
            "dotted": bool(f & DOTTED), "ktia": bool(f & KTIA),
            "break_before": self._breaks.get(i), "alert": self._alerts.get(i), "word_text": self.letters[ws:we],
        }

    # --- поиск --------------------------------------------------------------------------------
    def find(self, amud: int, line: int = 1, pos: int = 0):
        """Номер буквы по координатам тикуна; None, если такого места нет."""
        i = self._line_at.get((amud, line))
        if i is None:
            return None
        if pos:
            k = bisect.bisect_right(self._ls, i) - 1
            if k < 0 or self._ls[k] != i:
                return None                                    # пустая строка: позиции в ней нет
            end = self._ls[k + 1] if k + 1 < len(self._ls) else self._n
            if i + pos >= end:
                return None
            i += pos
        return i if i < self._n else None

    def amud_span(self, amud: int):
        return self._amud_span.get(amud, (0, 0))

    def words(self, amud: int) -> list:
        a, b = self.amud_span(amud)
        out = []
        for i in range(a, b):
            it = self._item(i)
            if it["word_start"]:
                out.append([])
            out[-1].append(it)
        return out

    def lines(self, amud: int) -> list:
        for a in self.data["amudim"]:
            if a["amud"] == amud:
                return a["lines"]
        return []

    # --- сводка -------------------------------------------------------------------------------
    @property
    def letter_count(self) -> int:
        """Число букв без перевёрнутых нунов."""
        return self._n - self.letters.count(NUN_HAFUKHA)

    def count_flag(self, bit: int) -> int:
        return sum(1 for f in self._flags if f & bit)

    def flagged(self, bit: int) -> list:
        """Номера букв с данной пометкой (SHEM, LARGE, ...)."""
        return [i for i, f in enumerate(self._flags) if f & bit]

    def breaks(self) -> dict:
        return dict(self._breaks)

    def break_forms(self) -> dict:
        """Где на строке стоит пропуск перед буквой: end — до конца строки, mid — в середине, start — отступ в
        начале строки, blank — пустая строка."""
        return dict(self._forms)

    def alerts(self) -> dict:
        return dict(self._alerts)

    def fingerprint(self) -> str:
        """Меняется, если изменился текст эталона (по нему сервер понимает, что позиция устарела)."""
        return f"{self._n}-{zlib.crc32(self.letters.encode('utf-8')):08x}"


# ------------------------------------------------------------------------------------------------
# Чтение и запись
# ------------------------------------------------------------------------------------------------
def console():
    """Чтобы вывод с ивритом не обрывал программу там, где консоль или файл вывода не в UTF-8 (Windows)."""
    import sys
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(errors="replace")
        except (AttributeError, ValueError):
            pass


def _ranges(positions) -> list:
    """[3,4,5,9] -> [[3,6],[9,10]]"""
    out = []
    for p in sorted(positions):
        if out and out[-1][1] == p:
            out[-1][1] = p + 1
        else:
            out.append([p, p + 1])
    return out


def make_line(n: int, words: list, gaps: dict) -> dict:
    """
    Строка формата 2 из разобранных слов. words: [[{"letter", "shem", "shem_b", "shem_c", "large", "small", "dotted", "ktia"}, ...]];
    gaps: {номер слова, перед которым пропуск: тип}.
    """
    ln = {"n": n, "t": " ".join("".join(l["letter"] for l in w) for w in words)}
    flat = [l for w in words for l in w]
    for key, _ in _RANGE_KEYS:
        r = _ranges(i for i, l in enumerate(flat) if l.get(key))
        if r:
            ln[key] = r
    for key, _ in _FLAG_KEYS:
        r = [i for i, l in enumerate(flat) if l.get(key)]
        if r:
            ln[key] = r
    if gaps:
        ln["gaps"] = {str(k): v for k, v in sorted(gaps.items())}
    return ln


def _from_v1(data: dict) -> dict:
    """Старый файл со списком letter_stream -> формат 2."""
    amudim, cur_a, cur_l = [], None, None
    for s in data["letter_stream"]:
        if cur_a is None or cur_a["amud"] != s["amud"]:
            cur_a = {"amud": s["amud"], "lines": []}
            amudim.append(cur_a)
            cur_l = None
        if cur_l is None or cur_l["n"] != s["line"]:
            cur_l = {"n": s["line"], "words": [], "gaps": {}}
            cur_a["lines"].append(cur_l)
        if s["word_start"]:
            if s.get("break_before"):
                cur_l["gaps"][len(cur_l["words"])] = s["break_before"]
            cur_l["words"].append([])
        cur_l["words"][-1].append(dict(s, shem_b=s.get("safek", False)))
    for a in amudim:
        a["lines"] = [make_line(l["n"], l["words"], l["gaps"]) for l in a["lines"]]
    return {"format": FORMAT, "sources": [data.get("source_pdf", "")], "amudim": amudim,
            "warnings": data.get("warnings", [])}


def load_reference(path) -> Reference:
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    if "format" not in data and "letter_stream" in data:
        data = _from_v1(data)
    return Reference(data)


def dump_reference(data: dict) -> str:
    """JSON, в котором каждая строка тикуна занимает одну строку файла — его удобно читать и править."""
    dj = lambda x: json.dumps(x, ensure_ascii=False)
    out = ["{", f' "format": {FORMAT},', f' "sources": {dj(data.get("sources", []))},']
    for key in sorted(k for k in data if k not in ("format", "sources", "amudim", "warnings", "alerts")):
        out.append(f" {dj(key)}: {dj(data[key])},")
    out.append(' "alerts": [')
    al = data.get("alerts", [])
    for i, item in enumerate(al):
        out.append("  " + dj(item) + ("," if i + 1 < len(al) else ""))
    out.append(" ],")
    out.append(' "amudim": [')
    amudim = data["amudim"]
    for ai, a in enumerate(amudim):
        head = {k: v for k, v in a.items() if k != "lines"}
        out.append("  " + dj(head)[:-1] + ', "lines": [')
        for li, ln in enumerate(a["lines"]):
            out.append("   " + dj(ln) + ("," if li + 1 < len(a["lines"]) else ""))
        out.append("  ]}" + ("," if ai + 1 < len(amudim) else ""))
    out.append(" ],")
    out.append(' "warnings": [')
    w = data.get("warnings", [])
    for i, x in enumerate(w):
        out.append("  " + dj(x) + ("," if i + 1 < len(w) else ""))
    out.append(" ]")
    out.append("}")
    return "\n".join(out) + "\n"


def save_reference(data: dict, path) -> None:
    Path(path).write_text(dump_reference(data), encoding="utf-8")
