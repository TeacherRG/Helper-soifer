#!/usr/bin/env python3
"""
Выпрямление кадра камеры, которая смотрит на пергамент под углом.

Калибровка делается один раз на странице /cam: на пергамент кладётся прямоугольник известного размера
(банковская карта 85,6 x 54 мм, лист бумаги и т. п.), на снимке отмечаются его четыре угла и вводятся
размеры. По ним считается гомография «кадр камеры -> вид строго сверху»: дальние строки перестают быть
мельче ближних, буквы выглядят так же, как на фотографиях для базы почерка (сделанных перпендикулярно).

Формат калибровки (приходит с каждым кадром, поле warp):
  {"pts": [[x, y] * 4], "w_mm": 85.6, "h_mm": 54}
  pts — углы прямоугольника в долях ширины и высоты кадра (0..1), в любом порядке;
  кадр — уже повёрнутый на странице /cam (поворот 180° и т. п. делается до отправки).
"""
from __future__ import annotations

import json
from functools import lru_cache
from typing import Optional, Tuple

import cv2
import numpy as np

MAX_SIDE = 2000          # длинная сторона выпрямленного кадра, пикселей
REACH = 3.0              # сколько размеров эталона вокруг него оставлять в кадре (дальше — «горизонт»)


def _order(pts: np.ndarray) -> np.ndarray:
    """Углы по порядку: верхний левый, верхний правый, нижний правый, нижний левый."""
    c = pts.mean(axis=0)
    ang = np.arctan2(pts[:, 1] - c[1], pts[:, 0] - c[0])
    p = pts[np.argsort(ang)]                       # по кругу, начиная слева-сверху (угол около -135°)
    start = int(np.argmin(p[:, 0] + p[:, 1]))
    return np.roll(p, -start, axis=0)


def parse(raw: str) -> Optional[dict]:
    """Калибровка из поля формы; None — выпрямлять не нужно или данные негодные."""
    if not raw:
        return None
    try:
        d = json.loads(raw)
        pts = np.array(d["pts"], dtype=np.float64)
        w_mm, h_mm = float(d["w_mm"]), float(d["h_mm"])
    except (ValueError, KeyError, TypeError):
        return None
    if pts.shape != (4, 2) or not np.all((pts >= -0.05) & (pts <= 1.05)) or not (5 <= w_mm <= 1000 and 5 <= h_mm <= 1000):
        return None
    p = _order(pts)
    if not cv2.isContourConvex(np.float32(p).reshape(-1, 1, 2)) or cv2.contourArea(np.float32(p)) < 0.003:
        return None
    return {"pts": p.tolist(), "w_mm": w_mm, "h_mm": h_mm}


@lru_cache(maxsize=16)
def _homography(key: str, fw: int, fh: int) -> Tuple[np.ndarray, int, int]:
    d = json.loads(key)
    src = np.float32(d["pts"]) * np.float32([fw, fh])
    w_mm, h_mm = d["w_mm"], d["h_mm"]
    # масштаб: эталон в выпрямленном кадре занимает примерно столько же пикселей, сколько в исходном
    side_px = (np.linalg.norm(src[1] - src[0]) + np.linalg.norm(src[2] - src[3])) / 2
    k = side_px / w_mm                              # пикселей на миллиметр
    rect = np.float32([[0, 0], [w_mm * k, 0], [w_mm * k, h_mm * k], [0, h_mm * k]])
    H = cv2.getPerspectiveTransform(src, rect)
    # куда попадает весь кадр; точки за «горизонтом» (w <= 0) и слишком далёкие отбрасываем
    corners = np.float32([[0, 0], [fw, 0], [fw, fh], [0, fh]])
    hom = np.hstack([corners, np.ones((4, 1), np.float32)]) @ H.T
    good = hom[:, 2] > 1e-6
    pts = hom[good, :2] / hom[good, 2:3] if good.any() else rect
    span = REACH * max(w_mm, h_mm) * k
    lo = np.maximum(pts.min(axis=0), [-span, -span])
    hi = np.minimum(pts.max(axis=0), [w_mm * k + span, h_mm * k + span])
    if not good.all():                               # часть кадра «за горизонтом» — держимся ближе к эталону
        lo = np.maximum(lo, [-span, -span])
        hi = np.minimum(hi, [w_mm * k + span, h_mm * k + span])
    s = min(1.0, MAX_SIDE / max(hi[0] - lo[0], hi[1] - lo[1]))
    T = np.array([[s, 0, -lo[0] * s], [0, s, -lo[1] * s], [0, 0, 1]], dtype=np.float64)
    out_w, out_h = int(round((hi[0] - lo[0]) * s)), int(round((hi[1] - lo[1]) * s))
    return T @ H, max(out_w, 32), max(out_h, 32)


def apply(frame: np.ndarray, calib: Optional[dict]) -> np.ndarray:
    """Выпрямить кадр по калибровке (если она есть)."""
    if not calib:
        return frame
    fh, fw = frame.shape[:2]
    H, w, h = _homography(json.dumps(calib, sort_keys=True), fw, fh)
    return cv2.warpPerspective(frame, H, (w, h), flags=cv2.INTER_LINEAR,
                               borderMode=cv2.BORDER_CONSTANT, borderValue=(255, 255, 255))
