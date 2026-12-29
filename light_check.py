"""
Свет на пергаменте — по кадру камеры.

Камера сама подбирает экспозицию, поэтому люксы по кадру не измерить (их показывает приложение
«Кабинет софера» на Android, экран «Свет на столе»). Зато по кадру видно то, что датчик не покажет:

  * свет падает с одной стороны — одна половина листа заметно темнее другой;
  * на листе лежит тень (от лампы, штатива, телефона над столом);
  * блик: пятно, выбитое в белое;
  * тень руки накрывает место, куда сейчас ложатся буквы.

Всё считается на кадре, уменьшенном вчетверо (как рука и сдвиг в live_check), по фону — пергаменту
без букв. Виньетирование объектива (углы темнее центра) симметрично и за неравномерность не считается.
"""
from typing import List, Optional, Tuple

import cv2
import numpy as np

EVEN_MIN = 0.75       # тёмная сторона листа должна быть не темнее 75 % светлой
SHADOW_MAX = 0.80     # тень: место темнее своего окружения больше чем на 20 %...
SHADOW_MIN = 0.30     # ...но не настолько, чтобы это был тёмный предмет, а не тень
GLARE_LEVEL = 250     # выбито в белое
GLARE_SOFT = 215      # размытый блик: почти белое пятно на более тёмном листе
DARK_LEVEL = 85       # пергамент темнее этого даже после автоэкспозиции камеры — света совсем мало
PAPER_MIN = 0.30      # темнее 30 % самого светлого фона — уже не пергамент (тёмный стол, край листа)

_WHERE_X = ("слева", "", "справа")
_WHERE_Y = ("вверху", "", "внизу")


def paper_background(g4: np.ndarray, k: int) -> np.ndarray:
    """Фон без букв: закрытие стирает чернила, размытие сглаживает. k — окно, около 2,5 высоты буквы."""
    bg = cv2.morphologyEx(g4, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_RECT, (k, k)))
    return cv2.blur(cv2.blur(bg, (k, k)), (k, k))


def _where(cx: float, cy: float, w: int, h: int) -> str:
    x, y = _WHERE_X[min(2, int(3 * cx / w))], _WHERE_Y[min(2, int(3 * cy / h))]
    return " ".join(p for p in (x, y) if p) or "в центре"


def _biggest(mask: np.ndarray) -> Tuple[int, float, float]:
    """Самое большое пятно маски -> (площадь, x центра, y центра)."""
    n, _, stats, cent = cv2.connectedComponentsWithStats(mask.astype(np.uint8), connectivity=8)
    if n < 2:
        return 0, 0.0, 0.0
    i = 1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA]))
    return int(stats[i, cv2.CC_STAT_AREA]), float(cent[i][0]), float(cent[i][1])


def light_report(g4: np.ndarray, body_h4: float) -> dict:
    """
    Оценка света по спокойному кадру (без руки). g4 — серый кадр 1/4, body_h4 — высота буквы в нём.
    -> {"ok": True | False | None, "level": яркость пергамента 0..255, "even": тёмная сторона / светлая,
        "problems": [{"kind", "where", "text"}], "text": строка для экрана}
    ok=None — в кадре мало пергамента, судить не о чем.
    """
    h, w = g4.shape[:2]
    H = max(3.0, float(body_h4))
    k = max(7, int(2.5 * H)) | 1
    bg = paper_background(g4, k).astype(np.float32)
    top = float(np.percentile(bg[::2, ::2], 95))
    paper = bg >= PAPER_MIN * top
    if not paper.all():
        # у края листа фон размыт пополам со столом — эту полосу не судим
        paper = cv2.erode(paper.astype(np.uint8), np.ones((2 * k + 1, 2 * k + 1), np.uint8)) > 0
    if top < 30 or float(paper.mean()) < 0.4:
        return {"ok": None, "level": int(top), "even": None, "problems": [],
                "text": "не оценён: в кадре мало пергамента"}
    level = float(np.median(bg[paper]))
    problems: List[dict] = []

    sigma = 0.2 * min(h, w)
    pm = paper.astype(np.float32)
    wide = cv2.GaussianBlur(bg * pm, (0, 0), sigma) / np.maximum(cv2.GaussianBlur(pm, (0, 0), sigma), 1e-3)
    ratio = bg / np.maximum(wide, 1.0)

    # --- блик / пересвет: выбито в белое или пятно, почти белое и заметно светлее окружения
    sat = ((cv2.blur(g4, (3, 3)) >= GLARE_LEVEL) | ((bg >= GLARE_SOFT) & (ratio > 1.12))) & paper
    if float(sat.sum()) > 0.3 * float(paper.sum()):
        problems.append({"kind": "glare", "where": "", "text": "пересвет: пергамент выбит в белое"})
    else:
        area, cx, cy = _biggest(sat)
        if area >= max(1.5 * H * H, 0.001 * h * w):
            wh = _where(cx, cy, w, h)
            problems.append({"kind": "glare", "where": wh, "text": f"блик {wh}"})

    # --- свет с одной стороны: сравниваем трети кадра (виньетирование симметрично и сокращается)
    def med(sl) -> Optional[float]:
        p = paper[sl]
        return float(np.median(bg[sl][p])) if float(p.mean()) >= 0.3 else None

    even, dark_side = 1.0, ""
    for a, b, name_a, name_b in ((med(np.s_[:, :w // 3]), med(np.s_[:, w - w // 3:]), "слева", "справа"),
                                 (med(np.s_[:h // 3, :]), med(np.s_[h - h // 3:, :]), "сверху", "снизу")):
        if a is None or b is None:
            continue
        r = min(a, b) / max(a, b, 1.0)
        if r < even:
            even, dark_side = r, (name_a if a < b else name_b)
    if even < EVEN_MIN:
        problems.append({"kind": "uneven", "where": dark_side,
                         "text": f"неравномерно: {dark_side} темнее на {round(100 * (1 - even))} %"})

    # --- тень на листе: место темнее своего широкого окружения
    shadow = (paper & (ratio < SHADOW_MAX) & (ratio > SHADOW_MIN)).astype(np.uint8)
    ko = max(3, int(H)) | 1
    shadow = cv2.morphologyEx(shadow, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (ko, ko)))
    area, cx, cy = _biggest(shadow)
    if area >= max(6.0 * H * H, 0.004 * h * w):
        wh = _where(cx, cy, w, h)
        problems.append({"kind": "shadow", "where": wh, "text": f"тень на пергаменте {wh}"})

    if level < DARK_LEVEL:
        problems.append({"kind": "dark", "where": "", "text": "темно: камере не хватает света"})

    return {"ok": not problems, "level": int(round(level)), "even": round(even, 2), "problems": problems,
            "text": "; ".join(p["text"] for p in problems) if problems else "ровный, без бликов и теней"}


def hand_shadow(g4: np.ndarray, base_g4: np.ndarray, crcb: Optional[np.ndarray], base_crcb: Optional[np.ndarray],
                gain: float, ink4: np.ndarray, box4: Tuple[int, int, int, int]) -> Optional[float]:
    """
    Доля окна box4 = (x0, y0, x1, y1) у места письма, накрытая тенью: пергамент того же цвета, что в базовом
    кадре, но заметно темнее. Рука (кожа) и калам отличаются цветом или намного темнее — тенью не считаются.
    Нужен цветной кадр; без цвета, или если окно почти целиком закрыто, -> None.
    """
    if crcb is None or base_crcb is None:
        return None
    hh, ww = g4.shape[:2]
    x0, y0, x1, y1 = max(0, box4[0]), max(0, box4[1]), min(ww, box4[2]), min(hh, box4[3])
    if x1 - x0 < 4 or y1 - y0 < 4:
        return None
    sl = np.s_[y0:y1, x0:x1]
    cur = g4[sl].astype(np.float32) * gain
    ratio = cur / np.maximum(base_g4[sl].astype(np.float32), 1.0)
    same_color = np.abs(crcb[sl] - base_crcb[sl]).sum(axis=2) < 9
    free = cv2.dilate(ink4[sl], np.ones((3, 3), np.uint8)) == 0
    visible = free & same_color & (ratio > SHADOW_MIN)      # чистый пергамент, не закрытый рукой и каламом
    if float(visible.mean()) < 0.35:
        return None
    return float((visible & (ratio < SHADOW_MAX + 0.05)).sum()) / float(visible.sum())


class LightWatch:
    """
    Состояние света одной камеры. Проблема на спокойном кадре должна повториться в трёх оценках подряд
    (базовый кадр мог быть снят с рукой); тень руки — держаться в большинстве кадров с рукой.
    """
    NEED = 3
    HAND_FRAMES = 24
    HAND_SHARE = 0.6

    def __init__(self):
        self.static: Optional[dict] = None
        self._bad = 0
        self._hand: List[bool] = []

    def calm(self, rep: dict):
        if rep["ok"] is None:
            if self.static is None:
                self.static = rep
            return
        if rep["ok"]:
            self._bad = 0
            self.static = rep
            return
        self._bad += 1
        if self._bad >= self.NEED:
            self.static = rep

    def hand(self, share: Optional[float]):
        if share is None:
            return
        self._hand.append(share >= 0.5)
        del self._hand[:-self.HAND_FRAMES]

    def hand_gone(self):
        """Рука ушла из кадра надолго — старые наблюдения тени больше ничего не значат."""
        self._hand.clear()

    @property
    def report(self) -> Optional[dict]:
        hand_bad = len(self._hand) >= self.HAND_FRAMES and sum(self._hand) >= self.HAND_SHARE * len(self._hand)
        if self.static is None and not hand_bad:
            return None
        rep = dict(self.static or {"ok": True, "level": None, "even": None, "problems": [], "text": ""})
        if hand_bad:
            p = {"kind": "hand_shadow", "where": "", "text": "тень руки на месте письма — свет должен падать со "
                                                              "стороны, противоположной пишущей руке"}
            probs = [x for x in rep["problems"]] + [p]
            rep.update(ok=False, problems=probs, text="; ".join(x["text"] for x in probs))
        return rep


def voice(rep: dict) -> str:
    """Короткая фраза для суфлёра."""
    kinds = [p["kind"] for p in rep.get("problems", [])]
    say = {"glare": "блик на пергаменте", "uneven": "свет падает с одной стороны", "shadow": "тень на пергаменте",
           "dark": "мало света", "hand_shadow": "тень руки на месте письма"}
    return "Проверьте свет: " + ", ".join(dict.fromkeys(say[k] for k in kinds if k in say)) + "."
