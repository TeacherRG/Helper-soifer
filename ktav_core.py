"""
Общее ядро «помощника софера»:
  * подготовка изображения (выравнивание фона, бинаризация);
  * сегментация: столбец -> строки -> буквы (глифы);
  * признаки буквы (нормализация по моментам) и классификатор по базе my_ktav/.

Используется и при сборке базы (build_ktav_db.py), и сервером проверки (sofer_server.py).
"""
from __future__ import annotations

from pathlib import Path
from typing import Dict, List, Optional, Tuple

import cv2
import numpy as np

HEBREW_LETTERS = "אבגדהוזחטיכלמנסעפצקרשתךםןףץ"
N = 32            # сторона нормализованного изображения буквы
ALPHA = 0.5       # вес разницы пропорций (log σx/σy) в расстоянии между буквами
WORD_GAP = 0.24   # промежуток между словами, в долях высоты буквы (между буквами < 0.2)


# ----------------------------------------------------------------------------
# Подготовка изображения
# ----------------------------------------------------------------------------
def normalize_gray(gray: np.ndarray, k: Optional[int] = None) -> np.ndarray:
    """
    Выравнивает освещённость: делит кадр на оценку фона (пергамента). Чернила остаются тёмными.
    На больших снимках (исходники камеры) фон оценивается по уменьшенной копии — он всё равно плавный.
    """
    if k is None:
        k = max(15, int(min(gray.shape) / 40))
    f = max(1, int(round(min(gray.shape) / 1700)))
    src = gray if f == 1 else cv2.resize(gray, (gray.shape[1] // f, gray.shape[0] // f), interpolation=cv2.INTER_AREA)
    k = max(3, k // f) | 1
    bg = cv2.morphologyEx(src, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k)))
    bg = cv2.GaussianBlur(bg, (0, 0), k / 2.5)
    if f > 1:
        bg = cv2.resize(bg, (gray.shape[1], gray.shape[0]), interpolation=cv2.INTER_LINEAR)
    return cv2.divide(gray, bg, scale=255)


def binarize(norm: np.ndarray) -> np.ndarray:
    """Чернила = 255, пергамент = 0 (порог Оцу по нормализованному кадру)."""
    _, bw = cv2.threshold(norm, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
    return bw


def components(bw: np.ndarray):
    n, lab, stats, cent = cv2.connectedComponentsWithStats(bw, connectivity=8)
    comps = []
    for i in range(1, n):
        x, y, w, h, a = stats[i]
        comps.append({"id": i, "x": int(x), "y": int(y), "w": int(w), "h": int(h), "area": int(a),
                      "cx": float(cent[i][0]), "cy": float(cent[i][1])})
    return lab, comps


# ----------------------------------------------------------------------------
# Столбец на фотографии
# ----------------------------------------------------------------------------
def find_main_column(bw: np.ndarray) -> Tuple[int, int, int, int]:
    """Ищет целиком видимый столбец текста (самый широкий, не касающийся краёв). -> (x0, x1, y0, y1)."""
    h, w = bw.shape
    proj = (bw > 0).sum(axis=0).astype(np.float32)
    k = max(9, w // 110) | 1
    ps = cv2.blur(proj.reshape(1, -1), (k, 1)).ravel()
    on = ps > 0.06 * h
    runs, x = [], 0
    while x < w:
        if on[x]:
            x2 = x
            while x2 < w and on[x2]:
                x2 += 1
            runs.append((x, x2))
            x = x2
        else:
            x += 1
    merged: List[Tuple[int, int]] = []
    for r in runs:  # щели между столбцами широкие; узкие щели — это просто пробелы
        if merged and r[0] - merged[-1][1] < 0.03 * w:
            merged[-1] = (merged[-1][0], r[1])
        else:
            merged.append(r)
    cand = [r for r in merged if r[0] > 0.01 * w and r[1] < 0.99 * w and r[1] - r[0] > 0.2 * w] or merged
    if not cand:
        raise RuntimeError("на фото не найден столбец текста")
    x0, x1 = max(cand, key=lambda r: r[1] - r[0])
    rows = (bw[:, x0:x1] > 0).sum(axis=1).astype(np.float32)
    rs = cv2.blur(rows.reshape(-1, 1), (1, 15)).ravel()
    ys = np.where(rs > 0.03 * (x1 - x0))[0]
    return int(x0), int(x1), int(ys.min()), int(ys.max())


def prepare_column(bgr: np.ndarray, scale: Optional[int] = None):
    """
    Фото -> (серый, ч/б) центрального столбца + рамка в пикселях фото + масштаб.
    Мелкие буквы перед бинаризацией увеличиваются (так лучше разделяются соседние буквы); масштаб
    подбирается по размеру букв: сжатое фото (буква ~27 px) — в 3 раза, исходник камеры — в 1–2.
    """
    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY) if bgr.ndim == 3 else bgr
    norm = normalize_gray(gray)
    bw0 = binarize(norm)
    x0, x1, y0, y1 = find_main_column(bw0)
    if scale is None:
        _, comps = components(np.ascontiguousarray(bw0[y0:y1, x0:x1]))
        hs = [c["h"] for c in comps if c["area"] > 20]
        h1 = float(np.median(hs)) if hs else 27.0
        scale = 3 if h1 < 36 else (2 if h1 < 60 else 1)
    m = int(0.035 * (x1 - x0))
    X0, X1 = max(0, x0 - m), min(gray.shape[1], x1 + m)
    Y0, Y1 = max(0, y0 - 2 * m), min(gray.shape[0], y1 + 2 * m)
    up = norm[Y0:Y1, X0:X1]
    if scale > 1:
        up = cv2.resize(up, None, fx=scale, fy=scale, interpolation=cv2.INTER_CUBIC)
        up = cv2.GaussianBlur(up, (0, 0), 0.6 * scale / 3)
    else:
        up = np.ascontiguousarray(up)
    return up, binarize(up), (X0, Y0, X1, Y1), scale


# ----------------------------------------------------------------------------
# Строки
# ----------------------------------------------------------------------------
def estimate_pitch(bw: np.ndarray) -> float:
    """Шаг строк — по автокорреляции горизонтальной проекции."""
    proj = (bw > 0).sum(axis=1).astype(np.float32)
    proj -= proj.mean()
    n = len(proj)
    f = np.fft.rfft(proj, 2 * n)
    ac = np.fft.irfft(f * np.conj(f))[:n]
    peaks = [(lag, float(ac[lag])) for lag in range(20, max(22, n // 6))
             if ac[lag] > ac[lag - 1] and ac[lag] >= ac[lag + 1] and ac[lag] > 0]
    if not peaks:
        raise RuntimeError("не удалось определить шаг строк")
    top = max(v for _, v in peaks)
    return float(next(lag for lag, v in peaks if v >= 0.6 * top))


def find_lines(bw: np.ndarray, n_strips: int = 12):
    """
    Центры строк. Столбец режется на вертикальные полосы; в каждой находим пики горизонтальной
    проекции и сшиваем их между полосами в ломаные (строки на фото слегка наклонены и изогнуты).
    """
    h, w = bw.shape
    pitch = estimate_pitch(bw)
    sw = w / n_strips
    strips = []
    for s in range(n_strips):
        xa, xb = int(s * sw), int((s + 1) * sw)
        proj = (bw[:, xa:xb] > 0).sum(axis=1).astype(np.float32)
        ps = cv2.blur(proj.reshape(-1, 1), (1, int(pitch * 0.45) | 1)).ravel()
        peaks: List[int] = []
        thr, half = 0.04 * (xb - xa), int(pitch * 0.4)
        for y in range(half, h - half):
            v = ps[y]
            if v > thr and v == ps[y - half:y + half + 1].max() and (not peaks or y - peaks[-1] > half):
                peaks.append(y)
        strips.append(((xa + xb) / 2, peaks))

    seed = max(range(n_strips), key=lambda s: len(strips[s][1]))
    lines = [{"pts": {seed: y}} for y in strips[seed][1]]

    def extend(direction: int):
        s = seed + direction
        while 0 <= s < n_strips:
            used = set()
            for ln in lines:
                known = sorted(ln["pts"].items(), key=lambda kv: abs(kv[0] - s))[:2]
                if len(known) == 2 and known[0][0] != known[1][0]:
                    (s1, y1), (s2, y2) = known
                    pred = y1 + (y1 - y2) / (s1 - s2) * (s - s1) * 0.5
                else:
                    pred = known[0][1]
                best = None
                for i, y in enumerate(strips[s][1]):
                    if i not in used and abs(y - pred) < 0.35 * pitch and \
                            (best is None or abs(y - pred) < abs(strips[s][1][best] - pred)):
                        best = i
                if best is not None:
                    used.add(best)
                    ln["pts"][s] = strips[s][1][best]
            for i, y in enumerate(strips[s][1]):   # короткая строка, которой нет в затравочной полосе
                if i not in used:
                    lines.append({"pts": {s: y}})
            s += direction

    extend(+1)
    extend(-1)
    out = []
    for ln in lines:
        ss = sorted(ln["pts"])
        out.append({"xs": [strips[s][0] for s in ss], "ys": [ln["pts"][s] for s in ss]})
    out.sort(key=lambda l: float(np.mean(l["ys"])))
    return out, pitch


def line_y_at(line: dict, x: float) -> float:
    xs, ys = line["xs"], line["ys"]
    if len(xs) == 1:
        return float(ys[0])
    if xs[0] <= x <= xs[-1]:
        return float(np.interp(x, xs, ys))
    a, b = np.polyfit(xs, ys, 1)
    return float(a * x + b)


# ----------------------------------------------------------------------------
# Компоненты -> строки -> глифы
# ----------------------------------------------------------------------------
def split_tall_components(bw: np.ndarray, lines: list, pitch: float) -> np.ndarray:
    """Буквы соседних строк иногда слипаются (ל с хвостом буквы сверху) — режем по самому тонкому месту."""
    bw = bw.copy()
    lab, comps = components(bw)
    for c in comps:
        if c["h"] < 1.1 * pitch:
            continue
        ys = sorted(line_y_at(l, c["cx"]) for l in lines)
        inside = [y for y in ys if c["y"] - 0.2 * pitch < y < c["y"] + c["h"] + 0.2 * pitch]
        if len(inside) < 2:
            continue
        mask = lab[c["y"]:c["y"] + c["h"], c["x"]:c["x"] + c["w"]] == c["id"]
        rows = mask.sum(axis=1)
        for ya, yb in zip(inside, inside[1:]):
            a = int(max(0, ya + 0.2 * pitch - c["y"]))
            b = int(min(c["h"], yb - 0.2 * pitch - c["y"]))
            if b <= a:
                continue
            cut = a + int(np.argmin(rows[a:b]))
            if rows[cut] <= 0.25 * c["w"] + 6:
                r0, r1 = max(0, cut - 1), min(c["h"], cut + 2)
                sub = bw[c["y"] + r0:c["y"] + r1, c["x"]:c["x"] + c["w"]]
                sub[mask[r0:r1]] = 0
    return bw


def assign_to_lines(comps: list, lines: list, pitch: float) -> List[list]:
    """Каждой компоненте — строка, с полосой которой она сильнее всего перекрывается."""
    hb = 0.30 * pitch
    per_line: List[list] = [[] for _ in lines]
    for c in comps:
        best, best_ov, best_d = None, -1.0, 1e9
        for i, l in enumerate(lines):
            yc = line_y_at(l, c["cx"])
            d = abs(c["cy"] - yc)
            if d > 1.2 * pitch:
                continue
            ov = max(0.0, min(c["y"] + c["h"], yc + hb) - max(c["y"], yc - hb))
            if ov > best_ov + 1e-6 or (abs(ov - best_ov) <= 1e-6 and d < best_d):
                best, best_ov, best_d = i, ov, d
        if best is None:
            continue
        if best_ov <= 0:  # мелочь между строками (таг): ближе к строке снизу, таги растут вверх
            best = min(range(len(lines)),
                       key=lambda i: abs(c["cy"] - (line_y_at(lines[i], c["cx"]) - 0.25 * pitch)))
        per_line[best].append(c)
    return per_line


def group_glyphs(line_comps: list, body_h: float) -> List[dict]:
    """Склеивает части одной буквы (ножка ה/ק под крышей, таги, обломки штриха) по перекрытию по X."""
    min_area = (0.10 * body_h) ** 2
    comps = sorted((c for c in line_comps if c["area"] >= min_area), key=lambda c: -(c["x"] + c["w"]))
    glyphs: List[dict] = []
    for c in comps:
        for g in glyphs[::-1][:3]:
            ov = min(g["x1"], c["x"] + c["w"]) - max(g["x0"], c["x"])
            if ov > 0.5 * min(g["x1"] - g["x0"], c["w"]):
                g["parts"].append(c)
                g["x0"], g["x1"] = min(g["x0"], c["x"]), max(g["x1"], c["x"] + c["w"])
                g["y0"], g["y1"] = min(g["y0"], c["y"]), max(g["y1"], c["y"] + c["h"])
                break
        else:
            glyphs.append({"parts": [c], "x0": c["x"], "x1": c["x"] + c["w"], "y0": c["y"], "y1": c["y"] + c["h"]})
    out = [g for g in glyphs if sum(p["area"] for p in g["parts"]) >= (0.22 * body_h) ** 2]
    out.sort(key=lambda g: -g["x1"])
    return out


def merge_glyphs(gs: List[dict]) -> dict:
    return {"parts": [p for g in gs for p in g["parts"]],
            "x0": min(g["x0"] for g in gs), "x1": max(g["x1"] for g in gs),
            "y0": min(g["y0"] for g in gs), "y1": max(g["y1"] for g in gs)}


def segment_column(bgr: np.ndarray) -> dict:
    """Полная сегментация фото одного амуда: строки и глифы (в каждой строке — справа налево)."""
    gray, bw, box, scale = prepare_column(bgr)
    lines, pitch = find_lines(bw)
    bw = split_tall_components(bw, lines, pitch)
    lab, comps = components(bw)
    big = [c["h"] for c in comps if c["area"] > 80]
    body_h = float(np.median(big)) if big else pitch / 2
    glyph_lines = [group_glyphs(lc, body_h) for lc in assign_to_lines(comps, lines, pitch)]
    return {"gray": gray, "bw": bw, "lab": lab, "box": box, "scale": scale, "lines": lines, "pitch": pitch,
            "body_h": body_h, "glyph_lines": glyph_lines}


def word_groups(glyph_lines: List[List[dict]], body_h: float) -> List[Tuple[int, List[dict]]]:
    """Глифы каждой строки -> группы-«слова» по большим промежуткам. -> [(номер строки, [глифы])]."""
    out = []
    for li, gl in enumerate(glyph_lines):
        cur: List[dict] = []
        for g in gl:
            if cur and (cur[-1]["x0"] - g["x1"]) > WORD_GAP * body_h:
                out.append((li, cur))
                cur = []
            cur.append(g)
        if cur:
            out.append((li, cur))
    return out


# ----------------------------------------------------------------------------
# Признаки буквы
# ----------------------------------------------------------------------------
def glyph_patch(gray: np.ndarray, lab: np.ndarray, glyph: dict, pad: int = 6):
    """Вырезает одну букву. -> (серый кроп с белым фоном вместо соседей, мягкая маска чернил 0..1)."""
    X0, Y0 = max(0, glyph["x0"] - pad), max(0, glyph["y0"] - pad)
    X1, Y1 = min(gray.shape[1], glyph["x1"] + pad), min(gray.shape[0], glyph["y1"] + pad)
    g = gray[Y0:Y1, X0:X1]
    ids = np.array([p["id"] for p in glyph["parts"]])
    m = np.isin(lab[Y0:Y1, X0:X1], ids).astype(np.uint8)
    if "cut" in glyph:  # кусок разрезанного слипшегося глифа
        cx0, cx1 = glyph["cut"]
        m[:, :max(0, cx0 - X0)] = 0
        m[:, max(0, cx1 - X0):] = 0
    md = cv2.dilate(m, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5)))
    clean = np.where(md > 0, g, 255).astype(np.uint8)
    ink = (255.0 - clean.astype(np.float32)) / 255.0
    return clean, ink


def ink_from_gray(gray_crop: np.ndarray) -> np.ndarray:
    """Мягкая маска чернил из серого кропа одной буквы (фон светлый)."""
    g = gray_crop.astype(np.float32)
    hi = float(np.percentile(g, 95))
    return np.clip((hi - g) / max(hi, 1.0), 0.0, 1.0)


def moment_normalize(ink: np.ndarray, n: int = N, k: float = 2.3):
    """
    Растягивает букву так, чтобы центр масс чернил был в центре квадрата n×n, а ±k·σ — на его краях.
    В отличие от «обрезать по рамке», почти не зависит от тагов и тонких хвостиков
    и сама убирает разный масштаб по X и Y (наклон камеры). -> (картинка n×n, log(σx/σy)).
    """
    m = cv2.moments(ink)
    s = m["m00"]
    if s <= 1e-6:
        return np.zeros((n, n), np.float32), 0.0
    cx, cy = m["m10"] / s, m["m01"] / s
    sx = float(np.sqrt(max(m["mu20"], 0.0) / s)) + 1e-3
    sy = float(np.sqrt(max(m["mu02"], 0.0) / s)) + 1e-3
    ax, ay = 2 * k * sx / n, 2 * k * sy / n
    M = np.array([[ax, 0, cx - ax * n / 2], [0, ay, cy - ay * n / 2]], np.float32)
    sig = max(ax, ay) * 0.5
    src = cv2.GaussianBlur(ink, (0, 0), sig) if sig > 0.6 else ink
    out = cv2.warpAffine(src, M, (n, n), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP, borderValue=0)
    return out, float(np.log(sx / sy))


def descriptor(ink: np.ndarray) -> Tuple[np.ndarray, float]:
    """Вектор признаков буквы (единичной длины) и логарифм её пропорций."""
    img, logasp = moment_normalize(ink)
    v = cv2.GaussianBlur(img, (0, 0), 0.8).ravel()
    nrm = float(np.linalg.norm(v))
    return (v / nrm if nrm > 1e-6 else v).astype(np.float32), logasp


DESC_VERSION = 1   # менять при любом изменении descriptor(): кэш признаков станет недействительным
IMAGE_EXT = {".png", ".jpg", ".jpeg", ".webp"}


def load_samples(ktav_dir, cache: bool = True) -> List[Tuple[str, str, np.ndarray, float]]:
    """
    Все образцы из папок my_ktav/<буква>/ -> [(буква, имя файла, вектор, пропорции)].
    Признаки кэшируются в my_ktav/descriptors.npz: при следующем запуске пересчитываются только
    новые и изменённые картинки (папки, начинающиеся с «_», пропускаются).
    """
    root = Path(ktav_dir)
    if not root.exists():
        return []
    files = []
    for d in sorted(root.iterdir()):
        if d.is_dir() and not d.name.startswith("_") and d.name in HEBREW_LETTERS:
            files += [(d.name, p) for p in sorted(d.iterdir()) if p.suffix.lower() in IMAGE_EXT]
    cache_file = root / "descriptors.npz"
    known: Dict[str, tuple] = {}
    if cache and cache_file.exists():
        try:
            with np.load(cache_file, allow_pickle=False) as z:
                if int(z["version"]) == DESC_VERSION:
                    names, sizes, mts = z["names"].tolist(), z["sizes"].tolist(), z["mtimes"].tolist()
                    V, LA = z["V"].astype(np.float32), z["LA"].tolist()
                    if V.ndim == 2 and V.shape[1] == N * N:
                        known = {names[i]: (sizes[i], mts[i], V[i], LA[i]) for i in range(len(names))}
        except (OSError, ValueError, KeyError):
            known = {}
    out, keys, sizes, mtimes, fresh = [], [], [], [], 0
    for letter, p in files:
        st = p.stat()
        key = f"{letter}/{p.name}"
        hit = known.get(key)
        if hit is not None and hit[0] == st.st_size and hit[1] == st.st_mtime_ns:
            v, la = hit[2], hit[3]
        else:
            img = cv2.imdecode(np.fromfile(str(p), np.uint8), cv2.IMREAD_GRAYSCALE)  # пути с ивритом
            if img is None or img.size == 0:
                continue
            v, la = descriptor(ink_from_gray(img))
            fresh += 1
        out.append((letter, p.name, v, la))
        keys.append(key)
        sizes.append(st.st_size)
        mtimes.append(st.st_mtime_ns)
    if cache and out and (fresh or len(known) != len(out)):
        try:
            np.savez(cache_file, version=np.int64(DESC_VERSION), names=np.array(keys), sizes=np.array(sizes, np.int64),
                     mtimes=np.array(mtimes, np.int64), V=np.stack([o[2] for o in out]).astype(np.float16),
                     LA=np.array([o[3] for o in out], np.float32))
        except OSError:
            pass   # папка только для чтения — работаем без кэша
    return out


# ----------------------------------------------------------------------------
# База почерка и классификатор
# ----------------------------------------------------------------------------
class KtavDB:
    """Образцы букв конкретного софера: my_ktav/<буква>/*.png. Сравнение — по ближайшим образцам."""

    def __init__(self):
        self.V: Dict[str, np.ndarray] = {}
        self.LA: Dict[str, np.ndarray] = {}
        self._M: Optional[np.ndarray] = None      # все образцы одной матрицей (быстрое сравнение)
        self._la: Optional[np.ndarray] = None
        self._slices: Dict[str, Tuple[int, int]] = {}
        self._la_median: Dict[str, float] = {}

    # --- наполнение ---------------------------------------------------------
    def add(self, letter: str, v: np.ndarray, logasp: float):
        if letter in self.V:
            self.V[letter] = np.vstack([self.V[letter], v[None]])
            self.LA[letter] = np.append(self.LA[letter], np.float32(logasp))
        else:
            self.V[letter] = v[None].astype(np.float32)
            self.LA[letter] = np.array([logasp], np.float32)
        self._M = None

    @classmethod
    def from_samples(cls, samples) -> "KtavDB":
        """samples: [(буква, вектор, пропорции)]."""
        db = cls()
        by: Dict[str, list] = {}
        for letter, v, la in samples:
            by.setdefault(letter, []).append((v, la))
        for letter, lst in by.items():
            db.V[letter] = np.stack([v for v, _ in lst]).astype(np.float32)
            db.LA[letter] = np.array([la for _, la in lst], np.float32)
        return db

    @classmethod
    def load(cls, ktav_dir, cache: bool = True) -> "KtavDB":
        return cls.from_samples([(l, v, la) for l, _, v, la in load_samples(ktav_dir, cache)])

    def _pack(self):
        letters = sorted(self.V)
        pos = 0
        self._slices = {}
        for l in letters:
            self._slices[l] = (pos, pos + len(self.V[l]))
            pos += len(self.V[l])
        self._M = np.ascontiguousarray(np.vstack([self.V[l] for l in letters])) if letters else np.zeros((0, N * N), np.float32)
        self._la = np.concatenate([self.LA[l] for l in letters]).astype(np.float32) if letters else np.zeros(0, np.float32)
        self._la_median = {l: float(np.median(self.LA[l])) for l in letters}

    def __len__(self) -> int:
        return sum(len(v) for v in self.V.values())

    def counts(self) -> Dict[str, int]:
        return {k: len(v) for k, v in self.V.items()}

    def la_median(self, letter: str) -> float:
        if self._M is None:
            self._pack()
        return self._la_median.get(letter, 0.0)

    # --- сравнение ----------------------------------------------------------
    def profile(self, v: np.ndarray, logasp: float, la_bias: float = 0.0, k: int = 3) -> Dict[str, float]:
        """
        Расстояния до ВСЕХ букв за одно умножение матрицы: буква -> среднее по k ближайшим её образцам
        (0 — совпадает, ~0.3+ — другая буква).
        """
        if self._M is None:
            self._pack()
        if not len(self._M):
            return {}
        d = 1.0 - self._M @ v + ALPHA * (self._la - (logasp - la_bias)) ** 2
        out = {}
        for letter, (a, b) in self._slices.items():
            seg = d[a:b]
            out[letter] = float((np.partition(seg, k)[:k] if b - a > k else seg).mean())
        return out

    def nearest_shape(self, v: np.ndarray) -> Tuple[float, float]:
        """Ближайший образец только по форме (без учёта пропорций). -> (расстояние, пропорции этого образца)."""
        if self._M is None:
            self._pack()
        if not len(self._M):
            return 1.0, 0.0
        d = 1.0 - self._M @ v
        i = int(np.argmin(d))
        return float(d[i]), float(self._la[i])

    def dist(self, v: np.ndarray, logasp: float, letter: str, k: int = 3, la_bias: float = 0.0) -> float:
        """Расстояние до одной буквы (если нужны несколько букв — быстрее взять profile())."""
        if letter not in self.V:
            return 1.0
        d = 1.0 - self.V[letter] @ v + ALPHA * (self.LA[letter] - (logasp - la_bias)) ** 2
        return float((np.partition(d, k)[:k] if len(d) > k else d).mean())

    def rank(self, v: np.ndarray, logasp: float, la_bias: float = 0.0) -> List[Tuple[str, float]]:
        """Все буквы по возрастанию расстояния."""
        return sorted(self.profile(v, logasp, la_bias).items(), key=lambda t: t[1])

    def check(self, v: np.ndarray, logasp: float, expected: str, la_bias: float = 0.0) -> dict:
        return self.check_profile(self.profile(v, logasp, la_bias), expected)

    @staticmethod
    def check_profile(prof: Dict[str, float], expected: str) -> dict:
        """
        Сверка написанной буквы с ожидаемой по готовому профилю расстояний.
        verdict: "ok" — похожа на ожидаемую; "wrong" — уверенно другая буква; "unsure" — нужна проверка глазами.
        """
        d_exp = prof.get(expected, 1.0)
        best_other, d_other = min(((l, d) for l, d in prof.items() if l != expected),
                                  key=lambda t: t[1], default=(None, 1.0))
        if expected not in prof:
            verdict = "unsure"                      # буквы нет в базе — сверить не с чем
        elif d_exp <= d_other and d_exp < OK_ABS:
            verdict = "ok"
        elif d_other < WRONG_ABS and d_exp > WRONG_RATIO * d_other and d_exp - d_other > WRONG_DIFF:
            verdict = "wrong"
        else:
            verdict = "unsure"
        return {"verdict": verdict, "expected": expected, "d_expected": round(d_exp, 3),
                "best_other": best_other, "d_other": round(d_other, 3)}


# Пороги вердикта. На ваших трёх амудах (проверка на амуде, не участвовавшем в базе):
# верная буква -> «ok» 99.7 %, «unsure» 0.3 %, «wrong» 0;  чужая буква -> «wrong» 99.6 %, «ok» 0.01 %.
OK_ABS = 0.20        # дальше этого от образцов ожидаемой буквы — уже не «похожа»
WRONG_ABS = 0.12     # «чужая» буква должна быть действительно близко...
WRONG_RATIO = 2.5    # ...в разы ближе ожидаемой...
WRONG_DIFF = 0.02    # ...и не на уровне шума
