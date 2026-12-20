#!/usr/bin/env python3
"""
Независимый текст Торы для сверки эталона: «Микра аль пи ха-Масора» (MAM), папка mam/.

MAM — выверенное издание масоретского текста (по Кетер Арам-Цова). В нём отмечены все места, где свитки
разных общин расходятся; здесь берётся чтение сефардских и ашкеназских свитков (так, в Берешит 4:13
«מנשוא», а не «מנשא», и нет открытой главы перед Ваикра 7:22). Получается ровно тот текст, который
должен стоять в тикуне: буквы, деление на слова, главы פ/ס, пробелы в песнях, большие и малые буквы.

К тексту приложена раскладка свитка на 245 столбцов по 42 строки (mam/breaks.json) — по ней сверяется
деление на строки и берётся раскладка столбцов, которые в PDF тикуна набраны кривыми (песни).

Источник: https://github.com/bdenckla/MAM-basics (MAM-simple и Torah-breaks), лицензия CC BY-SA 4.0,
атрибуция — «Hebrew Wikisource», https://en.wikisource.org/wiki/User:Dovi/Miqra_according_to_the_Masorah
"""
from __future__ import annotations

import bisect
import json
from pathlib import Path

from reference import NUN_HAFUKHA

HEBREW = set("אבגדהוזחטיכלמנסעפצקרשתךםןףץ")
MAQAF = "\u05be"
BOOKS = (("Gen", "Берешит"), ("Exod", "Шмот"), ("Lev", "Ваикра"), ("Num", "Бемидбар"), ("Deut", "Дварим"))
MAM_DIR = Path(__file__).with_name("mam")


def _letters(s: str) -> str:
    return "".join(ch for ch in s if ch in HEBREW)


def _plain(node) -> str:
    """Текст примечания как строка (слова с особыми буквами — в обычном написании)."""
    if "text" in node:
        return node["text"]
    out = []
    for c in node.get("contents", []):
        out.append(c["slhw-desc-0"] if c.get("type") == "slh-word" else _plain(c))
    return "".join(out)


def _events(node, notes: list, osis: str):
    """Узел MAM-simple -> события: ("t", текст, вид буквы), ("brk", тип), ("shira",), ("nun",), ("sep",)."""
    t = node.get("type")
    if t in ("verse", "sdt-target", "cant-bet", "kq-k"):
        if "text" in node:
            yield ("t", node["text"], None)
        for c in node.get("contents", []):
            yield from _events(c, notes, osis)
    elif t in ("text", "kq-trivial"):
        yield ("t", node["text"], None)
    elif t == "slh-word":                       # слово с большой или малой буквой: части одного слова
        for c in node["contents"]:
            kind = {"letter-large": "large", "letter-small": "small", "text": None}[c["type"]]
            yield ("t", c["text"], kind)
    elif t == "kq":                             # в свитке пишется ктив; это всегда целое слово
        yield ("sep",)
        for c in node["contents"]:
            if c["type"] == "kq-k":
                yield from _events(c, notes, osis)
        yield ("sep",)
    elif t == "cant-all-three":                 # три расстановки знаков кантилляции, буквы одни и те же
        for c in node["contents"]:
            if c["type"] == "cant-bet":
                yield from _events(c, notes, osis)
    elif t == "scrdfftar":                      # место, где свитки разных общин расходятся
        target = next(c for c in node["contents"] if c["type"] == "sdt-target")
        note_node = next(c for c in node["contents"] if c["type"] == "sdt-note")
        note = _plain(note_node)
        ours = note.startswith("בספרי ספרד")    # примечание описывает сефардские и ашкеназские свитки
        if note.startswith("אין פרשה בספרי ספרד"):
            notes.append((osis, note, "в сефардских и ашкеназских свитках главы здесь нет"))
            return
        if ours and "קטיעא" in note:
            notes.append((osis, note, "ואו קטיעא"))
            for ev in _events(target, notes, osis):
                yield ("t", ev[1], "ktia") if ev[0] == "t" else ev
            return
        if ours:
            slh = next((c for c in note_node.get("contents", []) if c.get("type") == "slh-word"), None)
            if slh is not None:                 # «принято писать … с малой буквой»
                notes.append((osis, note, "особая буква, как в сефардских и ашкеназских свитках"))
                yield from _events(slh, notes, osis)
                return
            variant = note.split("אשכנז", 1)[1].strip()
            notes.append((osis, note, f"{_letters(_plain(target))} / {_letters(variant)}"))
            # оба чтения: первое — MAM (йеменские свитки и Кетер), второе — сефардские и ашкеназские
            yield ("var", _plain(target), variant)
            return
        notes.append((osis, note, None))
        yield from _events(target, notes, osis)
    elif t == "spi-pe2":
        yield ("brk", "petucha")
    elif t in ("spi-samekh2", "spi-samekh3"):
        # узкий пробел по сторонам перевёрнутого нуна — не глава
        yield ("sep",) if node.get("class") == "nu10-invnun-neighbor" else ("brk", "setuma")
    elif t == "shirah-space":
        yield ("shira",)
    elif t == "spi-invnun":
        yield ("nun",)
    elif t in ("lp-paseq", "lp-legarmeih"):
        yield ("sep",)
    else:
        raise ValueError(f"MAM: неизвестный элемент {t!r} в {osis}")


class Mam:
    """
    Текст Торы словами. tokens[k] = {"w": буквы, "alt": другое чтение или None, "b", "c", "v", "t": адрес,
    "p": слово с огласовкой, "brk": глава перед словом, "shira": пробел песни перед словом,
    "large"/"small": позиции букв, "ktia"}.
    В "w" стоит чтение сефардских и ашкеназских свитков, в "alt" — чтение MAM (йеменские свитки).
    """

    def __init__(self, folder: Path = MAM_DIR):
        self.tokens, self.notes, self.books = [], [], []
        self.by_addr = {}
        brk = shira = None
        for bno, (code, _) in enumerate(BOOKS, 1):
            path = Path(folder) / f"{code}.json"
            if not path.exists():
                continue
            self.books.append(code)
            book = json.loads(path.read_text(encoding="utf-8"))["contents"][0]
            for item in book["contents"]:
                for node in (item.get("contents", []) if item.get("type") == "chapter" else [item]):
                    osis = node.get("osisID", "")
                    ch, vs = (int(x) for x in osis.split(".")[1:3]) if osis else (0, 0)
                    cur, raw, n = [], [], 0

                    def flush(alt=None):
                        nonlocal cur, raw, n, brk, shira
                        if not cur:
                            raw = []
                            return
                        n += 1
                        tok = {"w": "".join(l for l, _ in cur), "p": "".join(raw), "alt": alt,
                               "b": bno, "c": ch, "v": vs, "t": n,
                               "brk": brk, "shira": bool(shira),
                               "large": [i for i, (_, k) in enumerate(cur) if k == "large"],
                               "small": [i for i, (_, k) in enumerate(cur) if k == "small"],
                               "ktia": [i for i, (l, k) in enumerate(cur) if k == "ktia" and l == "ו"]}
                        self.by_addr[(bno, ch, vs, n)] = len(self.tokens)
                        self.tokens.append(tok)
                        cur, raw, brk, shira = [], [], None, None

                    def feed(text, kind):
                        for chh in text:
                            if chh in HEBREW:
                                cur.append((chh, kind))
                                raw.append(chh)
                            elif chh.isspace() or chh == MAQAF:
                                flush()
                            elif "\u05b0" <= chh <= "\u05c7":      # огласовка (знаки кантилляции не нужны)
                                raw.append(chh)

                    for ev in _events(node, self.notes, osis):
                        if ev[0] == "t":
                            feed(ev[1], ev[2])
                        elif ev[0] == "var":
                            flush()
                            mam_words, our_words = ev[1].split(), ev[2].split()
                            for k, w in enumerate(our_words):
                                feed(w, None)
                                flush(alt=_letters(mam_words[k]) if len(mam_words) == len(our_words) else None)
                        elif ev[0] == "brk":
                            flush()
                            brk = ev[1]
                        elif ev[0] == "shira":
                            flush()
                            shira = True
                        elif ev[0] == "nun":
                            flush()
                            cur.append((NUN_HAFUKHA, None))
                            flush()
                        else:
                            flush()
                    flush()
        # буквы подряд (без перевёрнутых нунов) и обратные указатели
        self.letters, self.tok_start, self.tok_of = "", [], []
        parts, pos = [], 0
        for k, tok in enumerate(self.tokens):
            if tok["w"] == NUN_HAFUKHA:
                continue
            self.tok_start.append(pos)
            self.tok_of.append(k)
            parts.append(tok["w"])
            pos += len(tok["w"])
        self.letters = "".join(parts)

    def token_at(self, j: int) -> tuple:
        """(номер слова в tokens, позиция буквы в слове) для буквы j потока letters."""
        k = bisect.bisect_right(self.tok_start, min(j, len(self.letters) - 1)) - 1
        return self.tok_of[k], j - self.tok_start[k]

    def verse(self, k: int) -> str:
        tok = self.tokens[min(k, len(self.tokens) - 1)]
        return f"{BOOKS[tok['b'] - 1][1]} {tok['c']}:{tok['v']}"


def load_layout(mam: Mam, path: Path = None) -> dict:
    """
    Раскладка свитка: (столбец, строка) -> {"frags": [[номер первого слова, номер после последнего], ...],
    "song": bool}. Пустые строки дают {"frags": []}. Берётся сефардско-ашкеназский вариант (он же основной).
    """
    data = json.loads(Path(path or MAM_DIR / "breaks.json").read_text(encoding="utf-8"))
    starts, lines = [], {}
    for ci, col in enumerate(data["columns"], 1):
        for li, ln in enumerate(col, 1):
            fr = []
            for group in ln["groups"]:
                for anchor in group:
                    if anchor is None:
                        continue
                    nums = [x for x in anchor if isinstance(x, int)]
                    word = next(x for x in anchor if isinstance(x, str))
                    k = mam.by_addr.get(tuple(nums[:4]))
                    if k is None or mam.tokens[k]["w"] != word and mam.tokens[k]["alt"] != word:
                        raise ValueError(f"раскладка и текст MAM не сходятся: столбец {ci}, строка {li}, {anchor}")
                    fr.append(k)
                    starts.append(k)
            lines[(ci, li)] = {"starts": fr, "song": bool(ln.get("song"))}
    starts.sort()
    if starts != sorted(set(starts)) or (starts and starts[0] != 0):
        raise ValueError("раскладка: якоря идут не по порядку")
    nxt = {a: b for a, b in zip(starts, starts[1:] + [len(mam.tokens)])}
    for ln in lines.values():
        ln["frags"] = [[k, nxt[k]] for k in ln.pop("starts")]
    return lines
