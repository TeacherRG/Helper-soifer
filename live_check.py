"""
Проверка письма «вживую»: кадры с телефонов -> какие буквы только что написаны -> те ли они.

Идея. У каждой камеры есть «базовый кадр» — вид пергамента в момент, когда проверены все буквы
до некоторой позиции. В новом кадре ищем НОВЫЕ ЧЕРНИЛА (чего не было в базовом кадре), отбрасываем
руку и перо, режем новые чернила на буквы и по порядку письма (справа налево, сверху вниз)
сверяем с ожидаемыми буквами тикуна.

Две камеры независимы и страхуют друг друга от бликов и искажений: буква принята, если её
подтвердила хотя бы одна; тревога «не та буква» — только если ни одна из видящих камер её
не подтвердила.
"""
from __future__ import annotations

import threading
import time
from collections import deque
from typing import Dict, List, Optional, Set

import cv2
import numpy as np

import ktav_core as kc
import light_check as lc

# --- настройки (подбираются по реальной съёмке) -------------------------------------------------
HOLD_SEC = 2.5        # столько буква должна быть видна и «не подходить», чтобы это стало окончательным
FRESH_SEC = 1.3       # наблюдение считается непрерывным, если между кадрами не больше этого
FUSE_WAIT_SEC = 5.0   # сколько ждём вторую камеру, прежде чем поднять тревогу
ALIVE_SEC = 3.0       # камера считается работающей, если кадр был не позже этого
MAX_NEW_AT_ONCE = 14  # больше букв разом из-под руки не появляется -> это сдвиг камеры/пергамента
SKIP_BLOT = 0.40      # цена «это не буква, а пятно» при сопоставлении
SKIP_LETTERLIKE = 0.60  # то же для знака, похожего на букву (пропускать такое дорого — это ошибка письма)
SKIP_SEEN = 0.25      # цена пропуска буквы, которую уже подтвердила другая камера
SKIP_UNSEEN = 0.50    # цена пропуска буквы, которую никто не видел
LIGHT_REPEAT_SEC = 600.0  # голосом о свете — не чаще раза в десять минут на камеру, и только в начале строки

LETTER_NAMES = {
    "א": "אָלֶף", "ב": "בֵּית", "ג": "גִּימֶל", "ד": "דָּלֶת", "ה": "הֵא", "ו": "וָו", "ז": "זַיִן", "ח": "חֵית",
    "ט": "טֵית", "י": "יוֹד", "כ": "כָּף", "ל": "לָמֶד", "מ": "מֵם", "נ": "נוּן", "ס": "סָמֶךְ", "ע": "עַיִן",
    "פ": "פֵּא", "צ": "צָדִי", "ק": "קוֹף", "ר": "רֵישׁ", "ש": "שִׁין", "ת": "תָּו",
    "ך": "כָּף סוֹפִית", "ם": "מֵם סוֹפִית", "ן": "נוּן סוֹפִית", "ף": "פֵּא סוֹפִית", "ץ": "צָדִי סוֹפִית",
    "\u05c6": "נוּן הֲפוּכָה",
}
# на случай, если на устройстве нет ивритского голоса
LETTER_NAMES_RU = {
    "א": "алеф", "ב": "бет", "ג": "гимель", "ד": "далет", "ה": "хэй", "ו": "вав", "ז": "заин", "ח": "хэт",
    "ט": "тэт", "י": "йуд", "כ": "каф", "ל": "ламед", "מ": "мэм", "נ": "нун", "ס": "самех", "ע": "аин",
    "פ": "пэй", "צ": "цади", "ק": "куф", "ר": "рэйш", "ש": "шин", "ת": "тав",
    "ך": "каф софит", "ם": "мэм софит", "ן": "нун софит", "ף": "пэй софит", "ץ": "цади софит",
    "\u05c6": "перевёрнутый нун",
}
CUES = {
    "petucha": {"he": "פָּרָשָׁה פְּתוּחָה", "ru": "Открытая глава."},
    "setuma": {"he": "פָּרָשָׁה סְתוּמָה", "ru": "Закрытая глава, пропуск."},
    "gap": {"he": "רֶוַח", "ru": "Пропуск."},
    "book": {"he": "אַרְבַּע שִׁיטִין פְּנוּיוֹת", "ru": "Новая книга: четыре пустые строки."},
    "line": {"he": "שׁוּרָה חֲדָשָׁה", "ru": "Новая строка."},
    "amud": {"he": "עַמּוּד חָדָשׁ", "ru": "Новый столбец."},
    "shem": {"he": "שֵׁם קֹדֶשׁ", "ru": "Имя Всевышнего."},
    "shem2": {"he": "סְפֵק קֹדֶשׁ", "ru": "Сафек кодеш."},
    "shem3": {"he": "סָפֵק לְחֻמְרָא", "ru": "Сафек лехумра."},
    "large": {"he": "אוֹת רַבָּתִי", "ru": "Большая буква."},
    "small": {"he": "אוֹת זְעִירָא", "ru": "Малая буква."},
    "dotted": {"he": "נְקֻדָּה עַל הָאוֹת", "ru": "Точка над буквой."},
    "ktia": {"he": "וָו קְטִיעָא", "ru": "Вав кти́а, разорванная."},
}
_BREAK_RU = {"petucha": "открытая глава", "setuma": "закрытая глава", "gap": "вставка контуром", None: "пропуска нет"}


def alert_cue(al: dict) -> dict:
    """Голосовое предупреждение там, где пометка тикуна расходится с масоретским текстом."""
    if al.get("kind") == "name":
        return {"he": None, "ru": "Внимание: Имя Всевышнего. В тикуне оно не выделено."}
    if al.get("kind") == "form":
        return {"he": None, "ru": f"{_BREAK_RU.get(al.get('masora'), 'Глава').capitalize()}. Внимание: в тикуне пропуск "
                                  f"стоит необычно. Проверь."}
    return {"he": None, "ru": f"Внимание, глава. В тикуне {_BREAK_RU.get(al.get('tikkun'), 'пропуск')}, "
                              f"по масоре {_BREAK_RU.get(al.get('masora'), 'пропуска нет')}. Проверь."}


# ================================================================================================
# Общее состояние: курсор, наблюдения камер, тревога
# ================================================================================================
class Session:
    def __init__(self, stream: List[dict], cursor: int = 0):
        self.stream = stream
        self.cursor = max(0, min(len(stream) - 1, cursor)) if stream else 0
        self.lock = threading.RLock()
        self.verified: Dict[int, dict] = {}        # index -> {"by": камера | "manual" | "doubt"}
        self.obs: Dict[int, Dict[str, dict]] = {}  # index -> камера -> наблюдение
        self.doubts: List[dict] = []               # буквы «проверить глазами»
        self.alarm: Optional[dict] = None
        self.cam_seen: Dict[str, float] = {}
        self.cam_status: Dict[str, str] = {}
        self.log: deque = deque(maxlen=60)
        self.epoch = 0          # растёт при ручном переходе -> камеры переснимают базовый кадр
        self.say_seq = 0        # растёт, когда нужно что-то произнести
        self.say: List[dict] = []
        self.speaking = True
        self.ahead_since: Optional[float] = None   # с какого момента дальше курсора уже есть проверенные буквы
        self.light: Dict[str, dict] = {}           # камера -> оценка света (light_check)
        self.light_cue: Optional[dict] = None      # что сказать о свете в начале следующей строки
        self.light_said: Dict[str, float] = {}
        self._announce()

    # --- служебное ----------------------------------------------------------------------------
    def note(self, text: str):
        with self.lock:
            self.log.appendleft({"t": time.strftime("%H:%M:%S"), "text": text})

    def alive(self, now: float) -> List[str]:
        return [c for c, t in self.cam_seen.items() if now - t <= ALIVE_SEC]

    def _announce(self, extra: Optional[List[dict]] = None):
        """Что произнести для текущей позиции: служебные подсказки тикуна + имя буквы."""
        say = list(extra or [])
        if self.stream and self.cursor < len(self.stream):
            s = self.stream[self.cursor]
            if self.light_cue and s.get("line_start"):
                # о свете — между строками, а не посреди буквы
                say.append({"he": None, "ru": self.light_cue["ru"]})
                self.light_said[self.light_cue["cam"]] = time.time()
                self.light_cue = None
            prev = self.stream[self.cursor - 1] if self.cursor > 0 else None
            al = s.get("alert")
            new_amud = bool(prev) and s.get("line_start") and prev["amud"] != s["amud"]
            if new_amud:
                say.append(CUES["amud"])
            if al and al.get("kind") in ("type", "form"):
                say.append(alert_cue(al))           # глава: тикун расходится с масорой
            elif s.get("break_before") in CUES:
                say.append(CUES[s["break_before"]])
            elif s.get("line_start") and self.cursor > 0 and not new_amud:
                say.append(CUES["line"])
            if al and al.get("kind") == "name":
                say.append(alert_cue(al))           # Имя, которое в тикуне не выделено
            elif s.get("shem") and not (prev and prev.get("shem") and not s.get("word_start")):
                say.append(CUES[{2: "shem2", 3: "shem3"}.get(s.get("shem_kind"), "shem")])   # перед первой буквой Имени
            for key in ("large", "small", "dotted", "ktia"):
                if s.get(key):
                    say.append(CUES[key])
            say.append({"he": LETTER_NAMES.get(s["letter"], s["letter"]),
                        "ru": LETTER_NAMES_RU.get(s["letter"], s["letter"])})
        self.say = say
        self.say_seq += 1

    # --- ручное управление --------------------------------------------------------------------
    def step(self, delta: int):
        with self.lock:
            if delta > 0:
                for i in range(self.cursor, min(len(self.stream), self.cursor + delta)):
                    self.verified[i] = {"by": "manual"}
            target = max(0, min(len(self.stream) - 1, self.cursor + delta))
            self._goto(target, f"вручную: позиция {target + 1}")

    def jump(self, amud: int, line: int) -> bool:
        with self.lock:
            find = getattr(self.stream, "find", None)
            if find is not None:
                i = find(amud, line)
            else:
                i = next((s["index"] for s in self.stream if s["amud"] == amud and s["line"] == line), None)
            if i is None:
                return False
            self._goto(i, f"переход: амуд {amud}, строка {line}")
            return True

    def rebase(self):
        """Кнопка «переснять базовый кадр»: позиция та же, камеры начинают заново."""
        with self.lock:
            self._goto(self.cursor, "базовый кадр будет переснят")

    def _goto(self, index: int, note: str):
        for i in [k for k in self.verified if k >= index]:
            del self.verified[i]
        for i in [k for k in self.obs if k >= index]:
            del self.obs[i]
        self.cursor = index
        self.alarm = None
        self.ahead_since = None
        self.epoch += 1
        self.note(note)
        self._announce()

    def accept_alarm(self, now: Optional[float] = None):
        """Софер посмотрел и решил идти дальше."""
        with self.lock:
            if self.alarm is None:
                return
            i = self.alarm["index"]
            self.verified[i] = {"by": "manual"}
            self.note(f"принято вручную: буква {self.stream[i]['letter']} (позиция {i + 1})")
            self.alarm = None
            self._advance(now or time.time())

    # --- наблюдения камер ---------------------------------------------------------------------
    def report(self, cam: str, index: int, res: dict, now: float, superseded: bool):
        """Камера сообщает, как выглядит буква на позиции index."""
        with self.lock:
            if index >= len(self.stream):
                return
            per = self.obs.setdefault(index, {})
            old = per.get(cam)
            same = (old is not None and old["verdict"] == res["verdict"] and now - old["last"] <= FRESH_SEC
                    and abs(old["d_expected"] - res["d_expected"]) < 0.04)   # та же буква, тот же вид
            per[cam] = dict(res, first=old["first"] if same else now, last=now, superseded=superseded)
            if res["verdict"] == "ok" and index not in self.verified:
                self.verified[index] = {"by": cam, "d": res["d_expected"]}
            self._advance(now)

    def set_light(self, cam: str, rep: Optional[dict], now: float):
        """Камера сообщает оценку света. Новая проблема — в журнал сразу, голосом — в начале следующей строки."""
        if rep is None:
            return
        with self.lock:
            old = self.light.get(cam)
            self.light[cam] = rep
            bad = rep.get("ok") is False
            if not bad:
                if self.light_cue and self.light_cue["cam"] == cam:
                    self.light_cue = None
                if old and old.get("ok") is False:
                    self.note(f"[{cam}] свет: в порядке")
                return
            kinds = [p["kind"] for p in rep["problems"]]
            if not old or [p["kind"] for p in old.get("problems", [])] != kinds:
                self.note(f"[{cam}] свет: {rep['text']}")
            if now - self.light_said.get(cam, -1e9) >= LIGHT_REPEAT_SEC:
                self.light_cue = {"cam": cam, "ru": lc.voice(rep)}

    def sync_cam(self, cam: str, seen: Set[int], now: float):
        """Камера видит место письма чисто: её старые наблюдения, которых в кадре больше нет, устарели."""
        with self.lock:
            for idx in [i for i, per in self.obs.items() if i >= self.cursor and cam in per and i not in seen]:
                del self.obs[idx][cam]
            self._advance(now)

    def tick(self, now: Optional[float] = None):
        with self.lock:
            self._advance(now or time.time())

    def _advance(self, now: float):
        moved = False
        while self.cursor < len(self.stream) - 1 and self.cursor in self.verified:
            self.cursor += 1
            moved = True
        if moved:
            if self.alarm is not None and self.alarm["index"] < self.cursor:
                self.note("исправлено — идём дальше")
                self.alarm = None
            self.ahead_since = None
            if len(self.obs) > 400:            # за долгий день письма записи не должны копиться
                for k in [k for k in self.obs if k < self.cursor - 100]:
                    del self.obs[k]
            if len(self.verified) > 3000:
                for k in [k for k in self.verified if k < self.cursor - 1500]:
                    del self.verified[k]
            self._announce()
            return
        if self.alarm is not None:
            # букву переписали, но она снова не та — обновляем текст тревоги
            fresh = [o for o in self.obs.get(self.alarm["index"], {}).values()
                     if o["verdict"] == "wrong" and now - o["last"] <= FRESH_SEC]
            if fresh and self.alarm["index"] == self.cursor:
                o = min(fresh, key=lambda o: o["d_other"])
                if o["best_other"] != self.alarm["looks_like"]:
                    self.alarm.update(kind="wrong", looks_like=o["best_other"], text=self._alarm_text(o))
            return
        if self.cursor in self.verified:
            return
        # нужна ли тревога по текущей букве?
        alive = self.alive(now)
        seen = {c: o for c, o in self.obs.get(self.cursor, {}).items() if c in alive and o["verdict"] != "ok"}
        if not seen:
            # эту букву никто не видел, а следующие за ней камера уже подтвердила: похоже, она пропущена
            ahead = any(i > self.cursor and v.get("by") not in ("manual", "doubt") for i, v in self.verified.items())
            if not ahead:
                self.ahead_since = None
            elif self.ahead_since is None:
                self.ahead_since = now
            elif now - self.ahead_since >= FUSE_WAIT_SEC:
                s = self.stream[self.cursor]
                self.alarm = {"index": self.cursor, "kind": "missing", "expected": s["letter"], "looks_like": None,
                              "text": f"НЕ ВИЖУ БУКВУ «{s['letter']}» в слове «{s['word_text']}»: следующие за ней "
                                      f"уже написаны. Возможно, она пропущена"}
                self.note(f"ТРЕВОГА: позиция {self.cursor + 1}, слово «{s['word_text']}»: буква {s['letter']} "
                          f"не найдена, а следующие уже написаны")
                self._announce([{"he": None, "ru": "Стоп. Пропущена буква."}])
            return
        self.ahead_since = None
        final = {c: o for c, o in seen.items()
                 if o["superseded"] or (now - o["last"] <= FRESH_SEC and o["last"] - o["first"] >= HOLD_SEC)}
        if not final:
            return
        waited = now - min(o["first"] for o in seen.values())
        if len(final) < len(alive) and waited < FUSE_WAIT_SEC:
            return  # дадим второй камере шанс: у неё может не быть блика
        s = self.stream[self.cursor]
        wrong = [o for o in final.values() if o["verdict"] == "wrong"]
        if wrong:
            o = min(wrong, key=lambda o: o["d_other"])
            self.alarm = {"index": self.cursor, "kind": "wrong", "expected": s["letter"],
                          "looks_like": o["best_other"], "text": self._alarm_text(o)}
            self.note(f"ТРЕВОГА: позиция {self.cursor + 1}, слово «{s['word_text']}»: ожидалась {s['letter']}, "
                      f"похоже на {o['best_other']}")
            self._announce([{"he": None, "ru": "Стоп. Неправильная буква. Ожидалась"}])
        else:
            # не уверены: письмо не останавливаем, но просим посмотреть глазами
            self.doubts.append({"index": self.cursor, "letter": s["letter"], "amud": s["amud"], "line": s["line"],
                                "word": s["word_text"], "t": time.strftime("%H:%M:%S")})
            self.note(f"проверьте глазами: «{s['letter']}» в слове «{s['word_text']}» "
                      f"(амуд {s['amud']}, строка {s['line']})")
            self.verified[self.cursor] = {"by": "doubt"}
            while self.cursor < len(self.stream) - 1 and self.cursor in self.verified:
                self.cursor += 1
            self._announce([{"he": None, "ru": "Проверь предыдущую букву."}])

    # --- что должно пережить перезапуск программы -------------------------------------------------
    def review_record(self) -> dict:
        """Несделанная работа софера: тревога, которую он ещё не снял, и буквы «проверить глазами»."""
        with self.lock:
            return {"alarm": dict(self.alarm) if self.alarm else None, "doubts": [dict(d) for d in self.doubts[-200:]]}

    def restore_review(self, alarm: Optional[dict], doubts: Optional[List[dict]]):
        """После перезапуска: вернуть список «проверить глазами» и тревогу, если она стоит на текущей букве."""
        with self.lock:
            n = len(self.stream)
            for d in doubts or []:
                if (isinstance(d, dict) and isinstance(d.get("index"), int) and 0 <= d["index"] < n
                        and self.stream[d["index"]]["letter"] == d.get("letter")):
                    self.doubts.append(d)
            if (isinstance(alarm, dict) and alarm.get("index") == self.cursor and alarm.get("text")
                    and alarm.get("expected") == self.stream[self.cursor]["letter"]):
                self.alarm = {"index": self.cursor, "kind": alarm.get("kind", "wrong"), "expected": alarm["expected"],
                              "looks_like": alarm.get("looks_like"), "text": str(alarm["text"])}
                self.note("после перезапуска: тревога по этой букве не снята")
            if self.doubts:
                self.note(f"после перезапуска: букв «проверить глазами» — {len(self.doubts)}")

    def _alarm_text(self, o: dict) -> str:
        s = self.stream[self.cursor]
        text = f"НЕПРАВИЛЬНАЯ БУКВА: ожидалась «{s['letter']}», больше похоже на «{o['best_other']}»"
        nxt = self.stream[self.cursor + 1] if self.cursor + 1 < len(self.stream) else None
        if nxt and nxt["letter"] == o["best_other"] and nxt["letter"] != s["letter"]:
            text += f" — это следующая буква; возможно, «{s['letter']}» пропущена"
        return text

    # --- для интерфейса -----------------------------------------------------------------------
    def snapshot(self) -> dict:
        with self.lock:
            now = time.time()
            if not self.stream:
                return {"total": 0}
            s = self.stream[self.cursor]
            nxt = self.stream[self.cursor + 1] if self.cursor + 1 < len(self.stream) else None
            a, b = max(0, self.cursor - 16), min(len(self.stream), self.cursor + 17)
            ctx = [{"l": x["letter"], "ws": x["word_start"], "shem": x["shem"], "cur": x["index"] == self.cursor,
                    "done": x["index"] < self.cursor, "nl": x["line_start"],
                    "by": self.verified.get(x["index"], {}).get("by")} for x in self.stream[a:b]]
            return {
                "index": self.cursor, "total": len(self.stream), "amud": s["amud"], "line": s["line"],
                "current_letter": s["letter"], "current_name": LETTER_NAMES.get(s["letter"], ""),
                "next_letter": nxt["letter"] if nxt else None, "word": s["word_text"],
                "shem": s["shem"], "shem_kind": s.get("shem_kind", 1 if s["shem"] else 0), "large": s["large"],
                "small": s.get("small", False), "dotted": s.get("dotted", False), "ktia": s.get("ktia", False),
                "alert": (s.get("alert") or {}).get("text"), "break_before": s["break_before"],
                "line_start": s["line_start"], "context": ctx,
                "alarm": self.alarm, "doubts": self.doubts[-8:], "speaking": self.speaking,
                "say": self.say, "say_seq": self.say_seq,
                "cams": {c: {"alive": now - t <= ALIVE_SEC, "status": self.cam_status.get(c, ""),
                             "light": self.light.get(c)}
                         for c, t in sorted(self.cam_seen.items())},
                "log": list(self.log)[:12],
            }


# ================================================================================================
# Обработка кадров одной камеры
# ================================================================================================
SCALE = 4   # всё, что не требует деталей буквы (рука, сдвиг, фон), считается на кадре, уменьшенном вчетверо


def background_normalize(gray: np.ndarray, g4: np.ndarray, body_h: float) -> np.ndarray:
    """Выравнивание освещённости: фон (пергамент) оценивается на уменьшенном кадре и делит полный."""
    bg = lc.paper_background(g4, max(7, int(2.5 * body_h / SCALE)) | 1)
    bg = cv2.resize(bg, (gray.shape[1], gray.shape[0]), interpolation=cv2.INTER_LINEAR)
    return cv2.divide(gray, bg, scale=255)


def sharpness(g4: np.ndarray) -> float:
    """Резкость самых чётких краёв кадра. Не зависит от того, сколько в кадре текста и закрыт ли он рукой."""
    a = np.abs(cv2.Laplacian(g4, cv2.CV_16S, ksize=3)[::2, ::2]).ravel()
    k = int(0.995 * (len(a) - 1))
    return float(np.partition(a, k)[k])


def group_live(comps: List[dict], H: float) -> List[dict]:
    """
    Новые чернила -> буквы. Части одной буквы (ножка ה/ק под крышей, таги) перекрываются по X и лежат
    вплотную по высоте. Строка буквы определяется по центру масс чернил: он устойчив и у ל (шея вверх),
    и у ך ן ף ץ ק (хвост вниз), в отличие от верхнего или нижнего края.
    """
    comps = sorted(comps, key=lambda c: -c["area"])
    glyphs: List[dict] = []
    for c in comps:
        for g in glyphs:
            ov = min(g["x1"], c["x"] + c["w"]) - max(g["x0"], c["x"])
            vgap = max(g["y0"], c["y"]) - min(g["y1"], c["y"] + c["h"])   # < 0 — перекрываются по высоте
            if ov > 0.5 * min(g["x1"] - g["x0"], c["w"]) and vgap < 0.2 * H:
                g["parts"].append(c)
                g["x0"], g["x1"] = min(g["x0"], c["x"]), max(g["x1"], c["x"] + c["w"])
                g["y0"], g["y1"] = min(g["y0"], c["y"]), max(g["y1"], c["y"] + c["h"])
                break
        else:
            glyphs.append({"parts": [c], "x0": c["x"], "x1": c["x"] + c["w"], "y0": c["y"], "y1": c["y"] + c["h"]})
    out = []
    for g in glyphs:
        area = sum(p["area"] for p in g["parts"])
        if area < (0.22 * H) ** 2 or (g["y1"] - g["y0"]) < 0.25 * H:
            continue
        g["cy"] = sum(p["area"] * p["cy"] for p in g["parts"]) / area
        out.append(g)
    out.sort(key=lambda g: g["cy"])
    row, row_ref = -1, None
    for g in out:
        if row_ref is None or g["cy"] - row_ref > 0.8 * H:   # шаг строк не меньше ~1.6 высоты буквы
            row += 1
            row_ref = g["cy"]
        g["row"] = row
    return out


def _box(g: dict) -> dict:
    return {k: g[k] for k in ("x0", "x1", "y0", "y1", "cy")}


def _iou(a: dict, b: dict) -> float:
    x0, y0 = max(a["x0"], b["x0"]), max(a["y0"], b["y0"])
    x1, y1 = min(a["x1"], b["x1"]), min(a["y1"], b["y1"])
    if x1 <= x0 or y1 <= y0:
        return 0.0
    inter = (x1 - x0) * (y1 - y0)
    return inter / ((a["x1"] - a["x0"]) * (a["y1"] - a["y0"]) + (b["x1"] - b["x0"]) * (b["y1"] - b["y0"]) - inter)


class CameraTracker:
    def __init__(self, cam_id: str, db: kc.KtavDB):
        self.cam_id = cam_id
        self.db = db
        self.base: Optional[dict] = None
        self.epoch = -1
        self.prev: List[dict] = []
        self.la_bias = 0.0
        self.quiet = 0                    # сколько кадров подряд в кадре ничего не меняется
        self.stale = 0                    # сколько кадров подряд «рука» есть в базовом кадре, а не в текущем
        self.still = 0                    # сколько кадров подряд помеха неподвижна
        self.blurred = 0                  # сколько кадров подряд отброшено как нерезкие
        self.sharp: deque = deque(maxlen=40)
        self.prev_small: Optional[np.ndarray] = None
        self.assign: List[tuple] = []     # (рамка глифа, позиция в тикуне) по прошлому кадру
        self.extras: List[tuple] = []     # (рамка, когда впервые замечен) — знаки, не похожие на буквы
        self.debug_src: Optional[tuple] = None
        self._lab: Optional[np.ndarray] = None
        self._lab_roi = (0, 0, 0, 0)
        self.light = lc.LightWatch()      # свет на пергаменте: по спокойным кадрам и по тени руки
        self.lock = threading.Lock()

    # --- базовый кадр -------------------------------------------------------------------------
    @staticmethod
    def _small(img: np.ndarray) -> np.ndarray:
        return cv2.resize(img, (img.shape[1] // SCALE, img.shape[0] // SCALE), interpolation=cv2.INTER_AREA)

    @staticmethod
    def _crcb(b4: Optional[np.ndarray]) -> Optional[np.ndarray]:
        """Цветность: кожа руки цветная, пергамент и чернила — почти нет."""
        if b4 is None or b4.ndim != 3:
            return None
        return cv2.cvtColor(b4, cv2.COLOR_BGR2YCrCb)[:, :, 1:].astype(np.int16)

    @staticmethod
    def _is_paper(g4: np.ndarray, crcb: Optional[np.ndarray], sel: np.ndarray) -> bool:
        """Похожа ли область на чистый пергамент этого же кадра (по яркости и, если кадр цветной, по цвету)."""
        paper = float(np.median(g4[::2, ::2]))
        if abs(float(np.median(g4[sel])) - paper) > 0.10 * paper:
            return False
        if crcb is not None:
            ref = np.median(crcb[::4, ::4].reshape(-1, 2), axis=0)
            if float(np.abs(np.median(crcb[sel], axis=0) - ref).sum()) > 6.0:
                return False
        return True

    def _make_base(self, gray: np.ndarray, g4: np.ndarray, b4: Optional[np.ndarray], index: int,
                   last_box: Optional[dict] = None, calibrate: bool = False) -> dict:
        half = cv2.resize(gray, None, fx=0.5, fy=0.5, interpolation=cv2.INTER_AREA)
        thr0, bw0 = cv2.threshold(kc.normalize_gray(half), 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
        _, comps = kc.components(bw0)
        hs = [c["h"] * 2 for c in comps if c["area"] > 12]
        enough = len(hs) >= 8
        # на чистом листе высоту буквы взять неоткуда: берём прежнюю или грубую оценку, потом уточнится
        prev_h = self.base["body_h"] if self.base is not None and self.base["gray"].shape == gray.shape else None
        body_h = float(np.median(hs)) if enough else (prev_h or max(18.0, gray.shape[0] / 28))
        norm = background_normalize(gray, g4, body_h)
        thr = float(np.clip(thr0, 110, 190)) if enough else 150.0
        bw = (norm < thr).astype(np.uint8) * 255
        r = max(3, int(round(0.07 * body_h))) | 1
        bw_dil = cv2.dilate(bw, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (r, r)))
        base = {
            "gray": gray.copy(), "g4": g4.copy(), "bw": bw, "bw_inv": cv2.bitwise_not(bw_dil), "r": r,
            "thr": thr, "body_h": body_h, "index": index, "last_box": last_box,
            "ink4": (self._small(bw) > 30).astype(np.uint8),
            "g4f": g4.astype(np.float32), "hann": cv2.createHanningWindow((g4.shape[1], g4.shape[0]), cv2.CV_32F),
            "median": float(np.median(g4[::2, ::2])), "crcb": self._crcb(b4),
        }
        if calibrate and enough and len(self.db):
            self.la_bias = self._calibrate_bias(norm, bw, body_h)
        self.light.calm(lc.light_report(g4, body_h / SCALE))
        return base

    def _rebase(self, gray, g4, b4, index: int, calibrate: bool = False):
        self.base = self._make_base(gray, g4, b4, index, calibrate=calibrate)
        self.prev, self.assign, self.extras = [], [], []
        self.quiet = self.stale = self.still = 0
        self.light.hand_gone()

    def _calibrate_bias(self, norm: np.ndarray, bw: np.ndarray, H: float) -> float:
        """
        Камера сбоку «сплющивает» буквы. По уже написанному тексту в кадре находим поправку пропорций:
        для каждой буквы берём ближайший по форме образец из базы (форма от сплющивания не зависит)
        и смотрим, насколько отличаются пропорции. Медиана по буквам и есть поправка.
        """
        lab, comps = kc.components(bw)
        comps = [c for c in comps if (0.12 * H) ** 2 <= c["area"] and c["h"] <= 2.6 * H and c["w"] <= 4.5 * H]
        glyphs = [g for g in group_live(comps, H) if 0.6 * H <= g["y1"] - g["y0"] <= 2.2 * H]
        if len(glyphs) < 12:
            return self.la_bias
        diffs = []
        for g in glyphs[::max(1, len(glyphs) // 60)][:60]:
            v, la = kc.descriptor(kc.glyph_patch(norm, lab, g, pad=max(4, int(0.1 * H)))[1])
            d, la_nn = self.db.nearest_shape(v)
            if d < 0.06:
                diffs.append(la - la_nn)
        if len(diffs) < 8:
            return self.la_bias
        return float(np.clip(np.median(diffs), -0.5, 0.5))

    def _shift(self, g4: np.ndarray):
        """Сдвиг кадра относительно базового (дрожание штатива), в пикселях полного кадра."""
        (dx, dy), resp = cv2.phaseCorrelate(self.base["g4f"], g4.astype(np.float32), self.base["hann"])
        return dx * SCALE, dy * SCALE, resp

    def _occluder(self, g4: np.ndarray, b4: Optional[np.ndarray], bw: np.ndarray):
        """
        Рука и её тень: то, что изменилось относительно базового кадра, но чернилами не является
        (новые буквы — это изменения, целиком состоящие из чернил, сколько бы их ни было).
        Всё считается на кадре 1/4.
        -> (маска помехи 1/4, площадь изменений в пикселях полного кадра, чернила 1/4, «рука в базовом кадре»)
        """
        b = self.base
        H = b["body_h"]
        f2 = SCALE * SCALE
        gain = b["median"] / max(1.0, float(np.median(g4[::2, ::2])))
        d = cv2.absdiff(cv2.convertScaleAbs(g4, alpha=gain), b["g4"])
        m = (cv2.GaussianBlur(d, (0, 0), 1.2) > 28).astype(np.uint8)
        cc = self._crcb(b4)
        if cc is not None and b["crcb"] is not None:
            dc = np.abs(cc - b["crcb"]).sum(axis=2).astype(np.float32)
            m |= (cv2.GaussianBlur(dc, (0, 0), 1.2) > 14).astype(np.uint8)
        changed = int(cv2.countNonZero(m)) * f2
        ink4 = (self._small(bw) > 30).astype(np.uint8)
        nonink = m & (1 - cv2.dilate(ink4, np.ones((5, 5), np.uint8)))
        nonink = cv2.morphologyEx(nonink, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
        occ = np.zeros_like(m)
        stale = False
        if cv2.countNonZero(nonink):
            n, lab, stats, _ = cv2.connectedComponentsWithStats(nonink, connectivity=8)
            hh, ww = m.shape
            for i in range(1, n):
                x, y, w, h, a = stats[i]
                border = x <= 1 or y <= 1 or x + w >= ww - 1 or y + h >= hh - 1
                if a * f2 > 0.8 * H * H or (border and a * f2 > 0.3 * H * H):
                    occ[y:y + h, x:x + w][lab[y:y + h, x:x + w] == i] = 1
            if cv2.countNonZero(occ):
                # где помеха — в текущем кадре или в базовом? Если сейчас на этом месте обычный пергамент,
                # а в базовом кадре — нет, значит базовый кадр сняли с рукой (или с бликом) и он устарел
                sel = occ > 0
                stale = self._is_paper(g4, cc, sel) and not self._is_paper(b["g4"], b["crcb"], sel)
                k2 = max(3, int(1.2 * H / SCALE)) | 1
                occ = cv2.dilate(occ, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k2, k2)))
        return occ, changed, ink4, stale

    # --- новые буквы в кадре ------------------------------------------------------------------
    def _new_glyphs(self, norm: np.ndarray, bw: np.ndarray, occ: np.ndarray):
        """Новые чернила (которых нет в базовом кадре) -> буквы. Работает только в рамке, где они есть."""
        b = self.base
        H = b["body_h"]
        new = cv2.bitwise_and(bw, b["bw_inv"])
        if self._lab is None or self._lab.shape != bw.shape:
            self._lab = np.zeros(bw.shape, np.int32)
            self._lab_roi = (0, 0, 0, 0)
        px, py, pw, ph = self._lab_roi
        self._lab[py:py + ph, px:px + pw] = 0
        rx, ry, rw, rh = cv2.boundingRect(new)
        self._lab_roi = (rx, ry, rw, rh)
        if rw == 0 or rh == 0:
            return self._lab, [], occ
        roi = cv2.morphologyEx(new[ry:ry + rh, rx:rx + rw], cv2.MORPH_OPEN,
                               cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3)))
        n, lab, stats, cent = cv2.connectedComponentsWithStats(roi, connectivity=8)
        self._lab[ry:ry + rh, rx:rx + rw] = lab
        hh, ww = bw.shape
        keep, big = [], None
        min_area = (0.10 * H) ** 2
        for i in range(1, n):
            x, y, w, h, a = stats[i]
            if a < min_area:
                continue
            x, y = int(x) + rx, int(y) + ry
            edge = x <= 2 or y <= 2 or x + w >= ww - 2 or y + h >= hh - 2
            if edge and a < 0.5 * H * H and h <= 2.8 * H and w <= 4.5 * H:
                continue            # мелочь у самого края кадра — не буква и не рука
            if int(norm[y:y + h, x:x + w].min()) > b["thr"] - 40:
                continue            # бледное пятно на грани порога (не чернила): мерцает от кадра к кадру
            if h > 2.8 * H or w > 4.5 * H or edge:
                # не буква: перо, край рукава… рядом с этим тоже судить рано
                if big is None:
                    big = np.zeros_like(occ)
                sub = (lab[y - ry:y - ry + h:SCALE, x - rx:x - rx + w:SCALE] == i).astype(np.uint8)
                big[y // SCALE:y // SCALE + sub.shape[0], x // SCALE:x // SCALE + sub.shape[1]] |= \
                    sub[:big.shape[0] - y // SCALE, :big.shape[1] - x // SCALE]
                continue
            keep.append({"id": i, "x": x, "y": y, "w": int(w), "h": int(h), "area": int(a),
                         "cx": float(cent[i][0]) + rx, "cy": float(cent[i][1]) + ry})
        if big is not None:
            k = max(3, int(0.5 * H / SCALE)) | 1
            occ = occ | cv2.dilate(big, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k)))
        if cv2.countNonZero(occ):   # под рукой/пером или вплотную к ним — судить рано
            keep = [c for c in keep
                    if not occ[c["y"] // SCALE:(c["y"] + c["h"]) // SCALE + 1,
                               c["x"] // SCALE:(c["x"] + c["w"]) // SCALE + 1].any()]
        return self._lab, group_live(keep, H), occ

    @staticmethod
    def _reading_order(glyphs: List[dict]) -> List[dict]:
        return sorted(glyphs, key=lambda g: (g["row"], -g["x1"]))

    def _before_writing_point(self, g: dict) -> bool:
        """Глиф правее/выше места письма — это не новая буква (открылся старый текст из-под руки)."""
        lb = self.base["last_box"]
        if lb is None:
            return False
        H = self.base["body_h"]
        dy = g["cy"] - lb["cy"]
        if dy < -0.8 * H:
            return True                                           # строкой выше
        return abs(dy) <= 0.8 * H and (g["x0"] + g["x1"]) > (lb["x0"] + lb["x1"])   # та же строка, но правее

    # --- сопоставление новых букв с ожидаемыми ------------------------------------------------
    def _align(self, profs: List[dict], session: Session):
        """DP: новые глифы (по порядку письма) <-> буквы тикуна, начиная с позиции базового кадра."""
        stream, j0 = session.stream, self.base["index"]
        n = len(profs)
        # окно букв: с запасом, плюс всё, что успела подтвердить другая камера, пока эта не видела
        m = min(len(stream) - j0, n + 3 + max(0, session.cursor - j0))
        expected = [stream[j0 + j]["letter"] for j in range(m)]
        letterlike = [bool(p) and min(p.values()) < 0.15 for p in profs]
        with session.lock:
            by = [session.verified.get(j0 + j, {}).get("by") for j in range(m)]
        INF = float("inf")
        cost = [[INF] * (m + 1) for _ in range(n + 1)]
        back = {}
        cost[0][0] = 0.0
        for i in range(n + 1):
            for j in range(m + 1):
                c0 = cost[i][j]
                if c0 == INF:
                    continue
                if i < n and j < m:
                    # буквы нет в базе — сверить не с чем: не штрафуем, вердикт будет «проверьте глазами»
                    d = profs[i].get(expected[j])
                    d = 0.3 if d is None else min(0.5, d)
                    if c0 + d < cost[i + 1][j + 1]:
                        cost[i + 1][j + 1] = c0 + d
                        back[(i + 1, j + 1)] = (i, j, "match")
                if i < n:
                    sk = SKIP_LETTERLIKE if (letterlike[i] and j < m) else SKIP_BLOT
                    if c0 + sk < cost[i + 1][j]:
                        cost[i + 1][j] = c0 + sk
                        back[(i + 1, j)] = (i, j, "extra")
                if j < m:
                    other_cam = by[j] is not None and by[j] not in (self.cam_id, "manual", "doubt")
                    sk = SKIP_SEEN if other_cam else SKIP_UNSEEN
                    if c0 + sk < cost[i][j + 1]:
                        cost[i][j + 1] = c0 + sk
                        back[(i, j + 1)] = (i, j, "skip")
        steps = []
        i, j = n, min(range(m + 1), key=lambda jj: cost[n][jj])
        while (i, j) != (0, 0):
            pi, pj, kind = back[(i, j)]
            steps.append((kind, pi, pj))
            i, j = pi, pj
        steps = steps[::-1]
        while steps and steps[-1][0] == "skip":   # хвостовые «пропуски» — буквы просто ещё не написаны
            steps.pop()
        return steps

    # --- основной вход ------------------------------------------------------------------------
    def process(self, bgr: np.ndarray, session: Session, now: Optional[float] = None) -> dict:
        with self.lock:
            now = now or time.time()
            res = self._process(bgr, session, now)
            light = self.light.report
            session.set_light(self.cam_id, light, now)
            if light is not None:
                res["light"] = light
            return res

    def _hand_shadow(self, g4: np.ndarray, b4: Optional[np.ndarray], ink4: np.ndarray) -> Optional[float]:
        """Тень руки там, куда ложатся следующие буквы: окно в три буквы слева от последней принятой."""
        b = self.base
        box = b["last_box"]
        if not box:
            return None
        H = b["body_h"]
        gain = b["median"] / max(1.0, float(np.median(g4[::2, ::2])))
        win = (int((box["x0"] - 3 * H) / SCALE), int((box["y0"] - 0.3 * H) / SCALE),
               int(box["x0"] / SCALE), int((box["y1"] + 0.3 * H) / SCALE))
        return lc.hand_shadow(g4, b["g4"], self._crcb(b4), b["crcb"], gain, ink4, win)

    def _process(self, bgr: np.ndarray, session: Session, now: float) -> dict:
        cam = self.cam_id
        color = bgr.ndim == 3
        gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY) if color else bgr
        g4 = self._small(gray)
        b4 = self._small(bgr) if color else None
        with session.lock:
            session.cam_seen[cam] = now

        def status(text: str, **kw):
            with session.lock:
                session.cam_status[cam] = text
            return dict(ok=True, cam=cam, status=text, **kw)

        # --- годен ли кадр: резкость сравниваем с собственной историей камеры, а не с абсолютным числом
        if cv2.countNonZero(cv2.compare(g4, 252, cv2.CMP_GE)) > 0.85 * g4.size:
            return status("кадр пропущен: почти весь кадр выбит в белое", skipped="overexposed")
        sh = sharpness(g4)
        if len(self.sharp) >= 6 and sh < 0.45 * float(np.median(self.sharp)) and self.blurred < 8:
            self.blurred += 1
            return status("кадр пропущен: смазан", skipped="blur")
        if self.blurred >= 8:
            self.sharp.clear()      # резкость упала надолго (камеру переставили) — это новая норма
        self.blurred = 0
        self.sharp.append(sh)

        if self.base is None or self.epoch != session.epoch or self.base["gray"].shape != gray.shape:
            first_time = self.base is None or self.base["gray"].shape != gray.shape
            self._rebase(gray, g4, b4, session.cursor, calibrate=first_time)
            self.epoch = session.epoch
            self.debug_src = (b4 if color else g4, [], None, None)
            return status("базовый кадр снят — пишите", baseline=True)

        b = self.base
        dx, dy, resp = self._shift(g4)
        if resp >= 0.15 and max(abs(dx), abs(dy)) > 1.0 and abs(dx) < 0.08 * gray.shape[1] \
                and abs(dy) < 0.08 * gray.shape[0]:
            # дрожание штатива: возвращаем кадр на место
            M = np.array([[1, 0, -dx], [0, 1, -dy]], np.float32)
            gray = cv2.warpAffine(gray, M, (gray.shape[1], gray.shape[0]), flags=cv2.INTER_LINEAR,
                                  borderMode=cv2.BORDER_REPLICATE)
            M4 = np.array([[1, 0, -dx / SCALE], [0, 1, -dy / SCALE]], np.float32)
            g4 = cv2.warpAffine(g4, M4, (g4.shape[1], g4.shape[0]), flags=cv2.INTER_LINEAR,
                                borderMode=cv2.BORDER_REPLICATE)
            if color:
                b4 = cv2.warpAffine(b4, M4, (g4.shape[1], g4.shape[0]), flags=cv2.INTER_LINEAR,
                                    borderMode=cv2.BORDER_REPLICATE)

        norm = background_normalize(gray, g4, b["body_h"])
        bw = cv2.threshold(norm, b["thr"] - 1, 255, cv2.THRESH_BINARY_INV)[1]
        occ, changed, ink4, stale = self._occluder(g4, b4, bw)
        if cv2.countNonZero(occ):
            self.light.hand(self._hand_shadow(g4, b4, ink4))

        # камера или пергамент уехали: старые буквы базового кадра больше не на своих местах
        if changed > 0.15 * b["body_h"] ** 2:
            base_ink = b["ink4"] if not cv2.countNonZero(occ) else b["ink4"] & (1 - occ)
            n_base = cv2.countNonZero(base_ink)
            if n_base > 40 * b["body_h"] / (SCALE * SCALE):
                gone = cv2.countNonZero(base_ink & (1 - cv2.dilate(ink4, np.ones((3, 3), np.uint8))))
                if gone > 0.35 * n_base:
                    self._rebase(gray, g4, b4, session.cursor, calibrate=True)
                    session.note(f"[{cam}] камера или пергамент сдвинулись — базовый кадр переснят")
                    return status("сдвиг — базовый кадр переснят", baseline=True)

        lab, glyphs, occ = self._new_glyphs(norm, bw, occ)
        hidden = bool(cv2.countNonZero(occ))

        # базовый кадр сняли с рукой в кадре: теперь «помеха» видна там, где руки давно нет
        self.stale = self.stale + 1 if (hidden and stale) else 0
        small = g4[::2, ::2]
        moving = self.prev_small is None or self.prev_small.shape != small.shape or \
            float(cv2.absdiff(small, self.prev_small).mean()) > 1.5
        self.prev_small = small.copy()
        self.still = self.still + 1 if (hidden and not moving) else 0
        if self.stale >= 3 or self.still >= 30:   # по цвету — быстро; без цвета — только если 15 секунд ничего не движется
            self._rebase(gray, g4, b4, session.cursor)
            session.note(f"[{cam}] базовый кадр был снят с рукой или бликом в кадре — переснят")
            return status("базовый кадр переснят", baseline=True)

        # устойчивость: буква должна стоять на месте хотя бы в двух кадрах подряд
        stable = [g for g in glyphs if any(_iou(g, p) >= 0.55 for p in self.prev)]
        self.prev = glyphs

        cands = []
        for g in stable:
            if self._before_writing_point(g):   # открывшийся старый текст — просто дописываем в базовый кадр
                self._absorb(lab, g, gray)
            else:
                cands.append(g)
        cands = self._reading_order(cands)

        if len(cands) > MAX_NEW_AT_ONCE:
            self._rebase(gray, g4, b4, session.cursor)
            session.note(f"[{cam}] в кадре разом появилось много текста — базовый кадр переснят")
            return status("много изменений — базовый кадр переснят", baseline=True)

        if not cands:
            if not hidden:
                session.sync_cam(cam, set(), now)
            quiet = not hidden and not glyphs and changed < 0.15 * b["body_h"] ** 2
            self.quiet = self.quiet + 1 if quiet else 0
            if self.quiet >= 2:
                # два спокойных кадра подряд: освежаем базовый кадр (свет плавает, чернила сохнут).
                # Всё написанное в этом кадре уже есть, так что камера считается догнавшей общий курсор.
                self.base = self._make_base(gray, g4, b4, max(b["index"], session.cursor), b["last_box"])
                self.quiet = 0
            self.debug_src = (b4 if color else g4, [], occ, self.base["last_box"])
            return status("рука в кадре — жду" if hidden else "жду следующую букву")
        self.quiet = 0

        # глиф, который в прошлом кадре стоял на позиции N и с тех пор принят человеком (или записан
        # в «проверить глазами»), остаётся буквой N — иначе сопоставление могло бы «съехать» на соседнюю
        while cands:
            g, idx = cands[0], b["index"]
            with session.lock:
                by = session.verified.get(idx, {}).get("by")
            if by in ("manual", "doubt") and any(a_idx == idx and _iou(g, a_box) >= 0.5 for a_box, a_idx in self.assign):
                self._absorb(lab, g, gray)
                b["last_box"] = _box(g)
                b["index"] = idx + 1
                cands.pop(0)
            else:
                break
        if not cands:
            self.assign = []
            session.sync_cam(cam, set(), now)
            self.debug_src = (b4 if color else g4, [], occ, b["last_box"])
            return status("жду следующую букву")

        pad = max(4, int(0.1 * b["body_h"]))
        feats = [kc.descriptor(kc.glyph_patch(norm, lab, g, pad=pad)[1]) for g in cands]
        profs = [self.db.profile(v, la, self.la_bias) for v, la in feats]
        steps = self._align(profs, session)

        results, seen = [], set()
        new_assign: List[tuple] = []
        new_extras: List[tuple] = []
        last_match = max((k for k, s in enumerate(steps) if s[0] == "match"), default=-1)
        prefix_ok = True
        upto = b["index"]
        for k, (kind, gi, lj) in enumerate(steps):
            idx = b["index"] + lj
            if kind == "skip":
                with session.lock:
                    known = idx in session.verified
                if known and prefix_ok:
                    upto = idx + 1
                else:
                    prefix_ok = False   # букву не видно, и никто её не подтвердил — дальше не «съедаем»
                continue
            g = cands[gi]
            if kind == "extra":
                results.append({"glyph": g, "kind": "extra"})
                first = next((t for bx, t in self.extras if _iou(g, bx) >= 0.5), now)
                new_extras.append((_box(g), first))
                if now - first >= 2 * HOLD_SEC and prefix_ok:
                    s_ = session.stream[min(idx, len(session.stream) - 1)]
                    session.note(f"[{cam}] посторонний знак (клякса?) перед буквой «{s_['letter']}» "
                                 f"в слове «{s_['word_text']}» — посмотрите")
                    self._absorb(lab, g, gray)
                    new_extras.pop()
                else:
                    prefix_ok = False
                continue
            letter = session.stream[idx]["letter"]
            res = self.db.check_profile(profs[gi], letter)
            seen.add(idx)
            new_assign.append((_box(g), idx))
            session.report(cam, idx, res, now, superseded=k < last_match)
            results.append({"glyph": g, "kind": res["verdict"], "index": idx, "res": res})
            with session.lock:
                confirmed = idx in session.verified
            if res["verdict"] == "ok":
                # подстройка под наклон камеры: буквы кажутся уже/шире, чем в базе
                la = feats[gi][1]
                self.la_bias = float(np.clip(self.la_bias + 0.15 * ((la - self.la_bias) - self.db.la_median(letter)),
                                             -0.5, 0.5))
            if prefix_ok and confirmed:
                self._absorb(lab, g, gray)
                b["last_box"] = _box(g)
                upto = idx + 1
            else:
                prefix_ok = False
        b["index"] = max(b["index"], upto)
        self.assign, self.extras = new_assign, new_extras
        session.sync_cam(cam, seen, now)
        self.debug_src = (b4 if color else g4, results, occ, b["last_box"])

        pub = _public(results)
        bad = [r for r in results if r["kind"] in ("wrong", "unsure")]
        if bad:
            r = bad[0]
            word = "не похожа" if r["kind"] == "wrong" else "неуверенно"
            return status(f"«{r['res']['expected']}»: {word} (до своей {r['res']['d_expected']}, "
                          f"до «{r['res']['best_other']}» {r['res']['d_other']})", results=pub)
        oks = [r for r in results if r["kind"] == "ok"]
        if oks:
            r = oks[-1]
            return status(f"«{r['res']['expected']}» — верно ({r['res']['d_expected']})", results=pub)
        return status("посторонний знак возле письма", results=pub)

    def _absorb(self, lab: np.ndarray, g: dict, gray: np.ndarray):
        """Принятая буква становится частью базового кадра (на полном кадре и на его копии 1/4)."""
        b = self.base
        pad = max(4, int(0.12 * b["body_h"]))
        h, w = lab.shape
        # рамку округляем до кратной SCALE, чтобы точно обновить и уменьшенные копии
        y0, x0 = max(0, (g["y0"] - pad) // SCALE * SCALE), max(0, (g["x0"] - pad) // SCALE * SCALE)
        y1 = min(h // SCALE * SCALE, -(-(g["y1"] + pad) // SCALE) * SCALE)
        x1 = min(w // SCALE * SCALE, -(-(g["x1"] + pad) // SCALE) * SCALE)
        if y1 <= y0 or x1 <= x0:
            return
        ids = np.array([p["id"] for p in g["parts"]])
        m = np.isin(lab[y0:y1, x0:x1], ids).astype(np.uint8) * 255
        md = cv2.dilate(m, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (b["r"] + 2, b["r"] + 2)))
        b["bw"][y0:y1, x0:x1] |= m
        b["bw_inv"][y0:y1, x0:x1] &= cv2.bitwise_not(md)
        gain = b["median"] / max(1.0, float(np.median(gray[::8, ::8])))
        b["gray"][y0:y1, x0:x1] = cv2.convertScaleAbs(gray[y0:y1, x0:x1], alpha=gain)
        size4 = ((x1 - x0) // SCALE, (y1 - y0) // SCALE)
        sl4 = (slice(y0 // SCALE, y1 // SCALE), slice(x0 // SCALE, x1 // SCALE))
        b["g4"][sl4] = cv2.resize(b["gray"][y0:y1, x0:x1], size4, interpolation=cv2.INTER_AREA)
        b["ink4"][sl4] = (cv2.resize(b["bw"][y0:y1, x0:x1], size4, interpolation=cv2.INTER_AREA) > 30).astype(np.uint8)

    # --- отладочная картинка для экрана -------------------------------------------------------
    @property
    def debug(self) -> Optional[np.ndarray]:
        """Последний кадр с рамками (зелёная — верно, красная — не та, жёлтая — не уверена). Рисуется по запросу."""
        src = self.debug_src
        if src is None:
            return None
        img, results, occ, last_box = src
        vis = img.copy() if img.ndim == 3 else cv2.cvtColor(img, cv2.COLOR_GRAY2BGR)
        if occ is not None and cv2.countNonZero(occ):
            tint = vis.copy()
            tint[occ > 0] = (0, 200, 255)
            vis = cv2.addWeighted(vis, 0.7, tint, 0.3, 0)
        k = 640.0 / max(vis.shape[:2])
        vis = cv2.resize(vis, None, fx=k, fy=k, interpolation=cv2.INTER_LINEAR)
        k /= SCALE
        colors = {"ok": (0, 170, 0), "wrong": (0, 0, 255), "unsure": (0, 165, 255), "extra": (255, 0, 255)}
        for r in results:
            g = r["glyph"]
            cv2.rectangle(vis, (int(g["x0"] * k) - 2, int(g["y0"] * k) - 2),
                          (int(g["x1"] * k) + 2, int(g["y1"] * k) + 2), colors[r["kind"]], 2)
        if last_box:
            cv2.rectangle(vis, (int(last_box["x0"] * k) - 1, int(last_box["y0"] * k) - 1),
                          (int(last_box["x1"] * k) + 1, int(last_box["y1"] * k) + 1), (200, 120, 0), 1)
        return vis


def _public(results: List[dict]) -> List[dict]:
    out = []
    for r in results:
        d = {"kind": r["kind"]}
        if "index" in r:
            d.update(index=r["index"], **r["res"])
        out.append(d)
    return out
