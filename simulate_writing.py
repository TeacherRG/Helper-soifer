#!/usr/bin/env python3
"""
Самопроверка без телефонов: «пишем» амуд с фотографии буква за буквой и смотрим, что скажет система.

    python simulate_writing.py reference.json input/1000642170.jpg --lines 9-12
    python simulate_writing.py reference.json input/1000642170.jpg --lines 9-12 --errors

Из фото стираются все буквы после текущей позиции, получившийся кадр подаётся двум «камерам»
(вторая — с перспективным искажением), иногда поверх рисуется «рука». Чтобы проверка была честной,
образцы букв самого этого амуда из базы исключаются (--keep-own отменяет).

С --angle обе камеры смотрят под заданным углом к перпендикуляру (центральная проекция), с --rectify кадр
выпрямляется, как после калибровки на странице /cam (tapped — с ошибкой касания углов и измерения линейкой):
    python simulate_writing.py reference.json input/1000642170.jpg --lines 9-10 --errors --angle 60 --rectify tapped

С ключом --errors в текст вносятся ошибки софера (не та буква, пропущенная буква) — система должна
поднять тревогу на каждой.
"""
import argparse
import json
import random
import sys
from pathlib import Path

import cv2
import numpy as np

import build_ktav_db as bk
import ktav_core as kc
from live_check import CameraTracker, Session
from reference import console, load_reference

FRAME_W, FRAME_H = 1600, 900


def load_db_excluding(ktav_dir: Path, exclude_amud):
    index = json.loads((ktav_dir / "index.json").read_text(encoding="utf-8"))
    samples = []
    for r in index:
        if not r["accepted"] or r["amud"] == exclude_amud:
            continue
        img = cv2.imdecode(np.fromfile(str(ktav_dir / r["file"]), np.uint8), cv2.IMREAD_GRAYSCALE)
        v, la = kc.descriptor(kc.ink_from_gray(img))
        samples.append((r["letter"], v, la))
    return kc.KtavDB.from_samples(samples)


class World:
    """Фото амуда, из которого можно «стереть» ещё не написанные буквы."""

    def __init__(self, photo: np.ndarray, item: dict):
        self.photo = photo
        seg = item["seg"]
        sc = seg["scale"]
        self.X0, self.Y0 = seg["box"][0], seg["box"][1]
        k = 31
        bg = cv2.morphologyEx(photo, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k)))
        self.bg = cv2.GaussianBlur(bg, (0, 0), 9)
        self.letters = []   # по порядку письма: {"index", "letter", "mask", "box", "hw_line"}
        for r in item["result"]:
            if r["glyph"] is None or r["ref"] is None:
                continue
            g = r["glyph"]
            ids = np.array([p["id"] for p in g["parts"]])
            m = np.isin(seg["lab"][g["y0"]:g["y1"], g["x0"]:g["x1"]], ids).astype(np.uint8) * 255
            if "cut" in g:
                m[:, :max(0, g["cut"][0] - g["x0"])] = 0
                m[:, max(0, g["cut"][1] - g["x0"]):] = 0
            x0, y0 = self.X0 + g["x0"] // sc, self.Y0 + g["y0"] // sc
            m1 = cv2.resize(m, (max(1, (g["x1"] - g["x0"]) // sc + 1), max(1, (g["y1"] - g["y0"]) // sc + 1)),
                            interpolation=cv2.INTER_AREA)
            pad = 5
            core = cv2.copyMakeBorder((m1 > 25).astype(np.uint8), pad, pad, pad, pad, cv2.BORDER_CONSTANT, value=0)
            wide = cv2.dilate(core, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9)))
            self.letters.append({"index": r["ref"]["index"], "letter": r["ref"]["letter"], "hw_line": r["hw_line"],
                                 "mask": wide, "core": cv2.dilate(core, np.ones((3, 3), np.uint8)),
                                 "box": (x0 - pad, y0 - pad, x0 - pad + wide.shape[1], y0 - pad + wide.shape[0])})
        self.letters.sort(key=lambda l: l["index"])

    def render(self, written: set, patches: dict) -> np.ndarray:
        """Кадр мира: видны только буквы из written; patches[index] — подменённая картинка буквы."""
        img = self.photo.copy()
        H, W = img.shape[:2]
        erase = np.zeros((H, W), bool)
        keep = np.zeros((H, W), bool)
        for l in self.letters:
            x0, y0, x1, y1 = l["box"]
            xa, ya, xb, yb = max(0, x0), max(0, y0), min(W, x1), min(H, y1)
            sl = (slice(ya - y0, yb - y0), slice(xa - x0, xb - x0))
            if l["index"] in written and l["index"] not in patches:
                keep[ya:yb, xa:xb] |= l["core"][sl] > 0     # соседняя ненаписанная буква не должна её «подъедать»
            else:
                erase[ya:yb, xa:xb] |= l["mask"][sl] > 0
        erase &= ~keep
        img[erase] = self.bg[erase]
        for idx, (patch, pmask, px, py) in patches.items():
            if idx in written:
                h, w = patch.shape[:2]
                region = img[py:py + h, px:px + w]
                region[pmask > 0] = patch[pmask > 0]
        return img

    def patch_from(self, src: dict, dst: dict):
        """Картинка буквы src, поставленная на место буквы dst (для внесения ошибки)."""
        x0, y0, x1, y1 = src["box"]
        patch = self.photo[y0:y1, x0:x1].copy()
        dx0, dy0, dx1, dy1 = dst["box"]
        px = dx1 - (x1 - x0)          # выравниваем по правому краю (пишут справа налево)
        return patch, src["core"].copy(), px, dy0


def make_camera(world_box, tilt: float, rot_deg: float):
    """Гомография «мир -> кадр»: масштаб без растяжения, наклон камеры (перспектива), небольшой поворот."""
    x0, y0, x1, y1 = world_box
    k = min((FRAME_W - 80) / (x1 - x0), (FRAME_H - 80) / (y1 - y0))
    w, h = (x1 - x0) * k, (y1 - y0) * k
    ox, oy = (FRAME_W - w) / 2, (FRAME_H - h) / 2
    src = np.float32([[x0, y0], [x1, y0], [x1, y1], [x0, y1]])
    dst = np.float32([[ox, oy], [ox + w, oy], [ox + w, oy + h], [ox, oy + h]])
    if tilt:  # камера сбоку: дальний (правый) край меньше, всё сжато по горизонтали
        dst[1] += [-tilt * w * 0.9, tilt * h * 0.45]
        dst[2] += [-tilt * w * 0.9, -tilt * h * 0.45]
    Hm = cv2.getPerspectiveTransform(src, dst)
    if rot_deg:
        R = cv2.getRotationMatrix2D((FRAME_W / 2, FRAME_H / 2), rot_deg, 1.0)
        Hm = np.vstack([R, [0, 0, 1]]) @ Hm
    return Hm


def make_camera_angled(world_box, angle_deg: float, yaw_deg: float, rot_deg: float):
    """
    Камера под углом angle_deg к перпендикуляру (0 — строго сверху), повёрнутая вбок на yaw_deg:
    центральная проекция плоскости пергамента, дальние строки мельче ближних. Кадр вписан в FRAME_W x FRAME_H.
    """
    x0, y0, x1, y1 = world_box
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    w, h = x1 - x0, y1 - y0
    a, b = np.radians(angle_deg), np.radians(yaw_deg)
    Rx = np.array([[1, 0, 0], [0, np.cos(a), -np.sin(a)], [0, np.sin(a), np.cos(a)]])
    Ry = np.array([[np.cos(b), 0, np.sin(b)], [0, 1, 0], [-np.sin(b), 0, np.cos(b)]])
    R = Ry @ Rx
    D = 1.7 * max(w, h)                       # камера примерно в полутора ширинах кадра от текста
    src = np.float32([[x0, y0], [x1, y0], [x1, y1], [x0, y1]])
    pts = []
    for x, y in src:
        X = R @ np.array([x - cx, y - cy, 0.0]) + np.array([0, 0, D])
        pts.append([X[0] / X[2], X[1] / X[2]])
    pts = np.float32(pts)
    pts -= pts.min(axis=0)
    k = min((FRAME_W - 80) / pts[:, 0].max(), (FRAME_H - 80) / pts[:, 1].max())
    pts = pts * k + np.float32([(FRAME_W - pts[:, 0].max() * k) / 2, (FRAME_H - pts[:, 1].max() * k) / 2])
    Hm = cv2.getPerspectiveTransform(src, pts)
    if rot_deg:
        Rm = cv2.getRotationMatrix2D((FRAME_W / 2, FRAME_H / 2), rot_deg, 1.0)
        Hm = np.vstack([Rm, [0, 0, 1]]) @ Hm
    return Hm


def rectifier(world_box, Hm, rng, tap_noise: float = 0.0, aspect_err: float = 0.0):
    """
    Выпрямление кадра, как его сделает калибровка: по четырём углам прямоугольника на пергаменте
    (их положение в кадре известно с ошибкой касания tap_noise пикселей) и его размерам по линейке
    (с относительной ошибкой aspect_err). Возвращает гомографию «кадр камеры -> вид строго сверху».
    """
    x0, y0, x1, y1 = world_box
    src = np.float32([[x0, y0], [x1, y0], [x1, y1], [x0, y1]])
    img = cv2.perspectiveTransform(src[None], Hm)[0]
    img = img + rng.normal(0, tap_noise, img.shape).astype(np.float32) if tap_noise else img
    w, h = (x1 - x0), (y1 - y0) * (1 + aspect_err)
    k = min((FRAME_W - 80) / w, (FRAME_H - 80) / h)
    ox, oy = (FRAME_W - w * k) / 2, (FRAME_H - h * k) / 2
    flat = np.float32([[ox, oy], [ox + w * k, oy], [ox + w * k, oy + h * k], [ox, oy + h * k]])
    return cv2.getPerspectiveTransform(img, flat)


def shoot(world_img, Hm, rng, hand_at=None, glare_at=None):
    dx, dy = rng.uniform(-1.5, 1.5), rng.uniform(-1.5, 1.5)
    T = np.array([[1, 0, dx], [0, 1, dy], [0, 0, 1]])
    frame = cv2.warpPerspective(world_img, T @ Hm, (FRAME_W, FRAME_H), flags=cv2.INTER_LINEAR,
                                borderMode=cv2.BORDER_REPLICATE)
    if hand_at is not None:
        p = cv2.perspectiveTransform(np.float32([[hand_at]]), Hm)[0][0]
        tip = (int(p[0] + 8), int(p[1] + 10))
        shadow = frame.copy()
        cv2.ellipse(shadow, (tip[0] + 330, tip[1] + 300), (330, 190), 35, 0, 360, (95, 105, 120), -1)
        frame = cv2.addWeighted(frame, 0.55, shadow, 0.45, 0)
        cv2.ellipse(frame, (tip[0] + 300, tip[1] + 270), (290, 160), 35, 0, 360, (105, 135, 185), -1)
        cv2.line(frame, tip, (tip[0] + 190, tip[1] + 150), (60, 70, 80), 9)
        cv2.line(frame, (tip[0] + 190, tip[1] + 150), (FRAME_W, tip[1] + 420), (105, 135, 185), 120)
    if glare_at is not None:
        p = cv2.perspectiveTransform(np.float32([[glare_at]]), Hm)[0][0]
        g = np.zeros(frame.shape[:2], np.float32)
        cv2.circle(g, (int(p[0]), int(p[1])), 70, 1.0, -1)
        g = cv2.GaussianBlur(g, (0, 0), 30)[..., None]
        frame = np.clip(frame.astype(np.float32) * (1 - g) + 255 * g, 0, 255).astype(np.uint8)
    # шум матрицы и лёгкое «дыхание» экспозиции
    noise = np.empty(frame.shape, np.int16)
    cv2.randn(noise, 0, 2)
    frame = cv2.convertScaleAbs(frame, alpha=float(rng.uniform(0.97, 1.03)))
    return cv2.add(frame, noise, dtype=cv2.CV_8U)


def run(args) -> int:
    rng = np.random.default_rng(args.seed)
    random.seed(args.seed)
    ref = load_reference(args.reference)
    photo = bk.load_image(args.photo)
    items = bk.build(ref, [(args.photo, args.amud)], log=lambda *a: None)
    item = items[0]
    amud = item["amud"]
    world = World(photo, item)
    db = kc.KtavDB.load(args.db) if args.keep_own else load_db_excluding(Path(args.db), amud)
    print(f"амуд {amud}; в базе для проверки {len(db)} образцов "
          f"({'включая' if args.keep_own else 'без'} образцов этого амуда)")

    la, lb = (int(x) for x in args.lines.split("-"))
    todo = [l for l in world.letters if la - 1 <= l["hw_line"] <= lb - 1]
    if not todo:
        print("в указанных строках нет букв")
        return 2
    first = todo[0]["index"]
    xs0 = min(l["box"][0] for l in todo) - 60
    xs1 = max(l["box"][2] for l in todo) + 60
    ys0 = min(l["box"][1] for l in world.letters if l["hw_line"] >= la - 3 and l["hw_line"] <= lb - 1) - 20
    ys1 = max(l["box"][3] for l in todo) + 30
    box = (xs0, ys0, xs1, ys1)
    if args.angle is None:
        cams = {"cam1": make_camera(box, 0.0, 0.7), "cam2": make_camera(box, args.tilt, -1.0)}
    else:   # обе камеры под углом, с разных сторон
        cams = {"cam1": make_camera_angled(box, args.angle, args.yaw, 0.7),
                "cam2": make_camera_angled(box, args.angle, -args.yaw, -1.0)}
    rect = {}
    if args.rectify != "none":
        for c, Hm in cams.items():
            rect[c] = rectifier(box, Hm, rng, *( (0.0, 0.0) if args.rectify == "exact" else (args.tap_noise, args.aspect_err)))

    # ошибки софера
    patches, skipped, expected_alarms = {}, set(), {}
    by_letter = {}
    for l in world.letters:
        by_letter.setdefault(l["letter"], []).append(l)
    if args.errors:
        # ошибки не ближе 4 букв друг к другу и не в самом начале/конце
        pool = todo[5:-5]
        last = -10
        order = list(range(len(pool)))
        random.shuffle(order)
        chosen = []
        for k in sorted(order[:max(1, len(pool) // 3)]):
            if k - last >= 4 and len(chosen) < args.n_errors + args.n_skips:
                chosen.append(k)
                last = k
        random.shuffle(chosen)
        for n_, k in enumerate(chosen):
            l = pool[k]
            if n_ < args.n_skips:
                skipped.add(l["index"])            # софер пропустил букву
                continue
            w = l["box"][2] - l["box"][0]
            # подменяем буквой не шире исходной, чтобы она не залезла на соседей
            fits = [x for lst in by_letter.values() for x in lst
                    if x["letter"] != l["letter"] and len(by_letter[x["letter"]]) >= 3
                    and (x["box"][2] - x["box"][0]) <= w + 2]
            if not fits:
                continue
            src = random.choice(fits)
            patches[l["index"]] = world.patch_from(src, l)
            expected_alarms[l["index"]] = src["letter"]

    # буквы, которые уже при сборке базы выглядели «не так» (лежат в my_ktav/_review)
    try:
        idx_json = json.loads((Path(args.db) / "index.json").read_text(encoding="utf-8"))
        doubtful = {r["index"] for r in idx_json if not r["accepted"]}
    except OSError:
        doubtful = set()

    session = Session(ref, cursor=first)
    trackers = {c: CameraTracker(c, db) for c in cams}
    written = {l["index"] for l in world.letters if l["index"] < first}
    now = 1000.0
    glare_cam2 = set(l["index"] for l in todo[7::11]) if args.glare else set()
    trace_on = [False]

    def feed(hand_at=None, glare_idx=None):
        nonlocal now
        img = world.render(written, patches)
        for c, Hm in cams.items():
            g = None
            if c == "cam2" and glare_idx is not None:
                l = next(x for x in world.letters if x["index"] == glare_idx)
                g = ((l["box"][0] + l["box"][2]) / 2, (l["box"][1] + l["box"][3]) / 2)
            frame = shoot(img, Hm, rng, hand_at, g)
            if c in rect:
                frame = cv2.warpPerspective(frame, rect[c], (FRAME_W, FRAME_H), flags=cv2.INTER_LINEAR,
                                            borderMode=cv2.BORDER_REPLICATE)
            trackers[c].process(frame, session, now)
            if args.dump and trackers[c].debug is not None:
                cv2.imwrite(str(Path(args.dump) / f"{c}_{int(now * 2):06d}.jpg"), trackers[c].debug)
        now += 0.5
        session.tick(now)
        if args.trace and trace_on[0]:
            print(f"      t={now - 1000:6.1f} cur={session.cursor} "
                  + " | ".join(f"{c}[base {trackers[c].base['index']}, bias {trackers[c].la_bias:+.2f}]: "
                               f"{session.cam_status.get(c)}" for c in cams)
                  + (f"  ALARM {session.alarm['text']}" if session.alarm else ""))

    if args.dump:
        Path(args.dump).mkdir(parents=True, exist_ok=True)
    for _ in range(2):
        feed()                                 # базовые кадры
    stats = {"doubt": 0, "false_alarm": 0, "caught": 0, "missed_error": 0, "stuck": 0, "known": 0, "fixed": 0}
    n_doubts = 0
    pending_skip = None
    for l in todo:
        idx = l["index"]
        if args.trace:
            ta, tb = (int(x) for x in args.trace.split("-"))
            trace_on[0] = ta <= idx <= tb
            if trace_on[0]:
                print(f"   --- пишем {idx} «{l['letter']}»" + (f" (ОШИБКА: «{expected_alarms[idx]}»)" if idx in expected_alarms else "")
                      + (" (ПРОПУСК этой буквы)" if idx in skipped else ""))
        if idx in skipped:
            pending_skip = idx                 # букву «забыли» — сразу пишем следующую
            continue
        tip = ((l["box"][0] + l["box"][2]) / 2, (l["box"][1] + l["box"][3]) / 2)
        written.add(idx)
        feed(hand_at=tip)                      # рука ещё закрывает букву
        g_idx = idx if idx in glare_cam2 else None
        for _ in range(args.clean_frames):
            feed(glare_idx=g_idx)              # рука убрана
        bad_idx = pending_skip if pending_skip is not None else (idx if idx in expected_alarms else None)
        if bad_idx is not None:
            for _ in range(12):                # тревога приходит с задержкой HOLD_SEC
                if session.alarm is not None:
                    break
                feed()
            what = "пропущена буква" if pending_skip is not None else f"написано «{expected_alarms[idx]}»"
            if session.alarm is not None and session.alarm["index"] == bad_idx:
                stats["caught"] += 1
                if args.verbose:
                    print(f"   поймано: позиция {bad_idx} «{session.stream[bad_idx]['letter']}», {what} -> {session.alarm['text']}")
                # софер исправляет: счищает написанное и пишет как надо — тревога должна сняться сама
                written.discard(idx)
                feed(hand_at=tip)
                feed()
                feed()
                if pending_skip is not None:
                    sk = next(x for x in world.letters if x["index"] == pending_skip)
                    written.add(pending_skip)
                    feed(hand_at=((sk["box"][0] + sk["box"][2]) / 2, (sk["box"][1] + sk["box"][3]) / 2))
                    for _ in range(args.clean_frames):
                        feed()
                else:
                    del patches[idx]
                written.add(idx)
                feed(hand_at=tip)
                for _ in range(args.clean_frames + 3):
                    feed()
                    if session.cursor > idx:
                        break
                if session.alarm is None and session.cursor > idx:
                    stats["fixed"] += 1
                else:
                    print(f"   после исправления тревога не снялась: позиция {bad_idx}; курсор {session.cursor}, "
                          f"тревога: {session.alarm and session.alarm['text']}")
                    if session.alarm is not None:
                        session.accept_alarm(now)
                    for _ in range(2):
                        feed()
            else:
                stats["missed_error"] += 1
                print(f"   НЕ ЗАМЕЧЕНА ОШИБКА: позиция {bad_idx} «{session.stream[bad_idx]['letter']}», {what}; "
                      f"курсор {session.cursor}, тревога: {session.alarm and session.alarm['text']}")
                if session.alarm is not None:
                    session.accept_alarm(now)
            pending_skip = None
        else:
            if session.alarm is None and session.cursor <= idx:
                for _ in range(8):             # буква пока не принята: ждём либо подтверждения, либо тревоги
                    feed()
                    if session.cursor > idx or session.alarm is not None:
                        break
            if session.alarm is not None:
                a = session.alarm
                if a["index"] in doubtful:
                    stats["known"] += 1
                    print(f"   тревога на букве, сомнительной ещё при сборке базы: позиция {a['index']} "
                          f"(рукопись, строка {l['hw_line'] + 1}): {a['text']}")
                else:
                    stats["false_alarm"] += 1
                    print(f"   ЛОЖНАЯ ТРЕВОГА на позиции {a['index']} (пишем {idx} «{l['letter']}»): {a['text']}")
                session.accept_alarm(now)
                for _ in range(2):
                    feed()
        if len(session.doubts) > n_doubts:
            stats["doubt"] += len(session.doubts) - n_doubts
            if args.verbose:
                for dbt in session.doubts[n_doubts:]:
                    seen = {c: (o["verdict"], o["d_expected"], o["best_other"], o["d_other"])
                            for c, o in session.obs.get(dbt["index"], {}).items()}
                    print(f"   сомнение: позиция {dbt['index']} «{dbt['letter']}» в «{dbt['word']}»: {seen}")
            n_doubts = len(session.doubts)
        if session.cursor <= idx:
            for _ in range(6):                 # может, просто нужно ещё пару кадров
                feed()
                if session.cursor > idx:
                    break
            if session.cursor <= idx:
                stats["stuck"] += 1
                print(f"   НЕ УВИДЕЛА букву: позиция {idx} «{l['letter']}» (курсор {session.cursor}); "
                      f"cam1: {session.cam_status.get('cam1')}; cam2: {session.cam_status.get('cam2')}")
                session.step(idx + 1 - session.cursor)
                for _ in range(2):
                    feed()

    n = len(todo) - len(skipped)
    n_err = len(expected_alarms)
    if args.verbose:
        for l in todo:
            by = session.verified.get(l["index"], {}).get("by")
            if by not in ("cam1", "cam2") and l["index"] not in expected_alarms and l["index"] not in skipped:
                print(f"   не подтверждена камерой: позиция {l['index']} «{l['letter']}» -> {by}")
    print(f"строки рукописи {la}–{lb}: написано букв {n}, из них не тех {n_err}; пропущено софером {len(skipped)}")
    auto = sum(1 for l in todo if l["index"] not in expected_alarms and l["index"] not in skipped
               and session.verified.get(l["index"], {}).get("by") in cams)
    print(f"   подтверждено автоматически: {auto} из {n - n_err}")
    print(f"   «проверьте глазами»: {stats['doubt']}")
    print(f"   ложных тревог: {stats['false_alarm']}")
    if stats["known"]:
        print(f"   тревог на буквах из my_ktav/_review (сомнительны на самом фото): {stats['known']}")
    print(f"   буква не замечена (пришлось нажать «дальше»): {stats['stuck']}")
    if n_err or skipped:
        print(f"   ошибок софера поймано: {stats['caught']} из {n_err + len(skipped)}; не замечено: {stats['missed_error']}")
        print(f"   после исправления тревога снялась сама: {stats['fixed']} из {stats['caught']}")
    return 0


def main():
    console()
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("reference")
    ap.add_argument("photo")
    ap.add_argument("--amud", type=int, default=None)
    ap.add_argument("--db", default="my_ktav")
    ap.add_argument("--lines", default="9-12", help="строки рукописи, например 9-12")
    ap.add_argument("--errors", action="store_true", help="внести ошибки софера")
    ap.add_argument("--n-errors", type=int, default=8, help="сколько букв подменить другими")
    ap.add_argument("--n-skips", type=int, default=2, help="сколько букв «забыть» написать")
    ap.add_argument("--glare", action="store_true", help="периодический блик у второй камеры")
    ap.add_argument("--tilt", type=float, default=0.12, help="перспектива второй камеры")
    ap.add_argument("--angle", type=float, default=None,
                    help="обе камеры под этим углом к перпендикуляру, градусы (вместо --tilt)")
    ap.add_argument("--yaw", type=float, default=15.0, help="с --angle: камеры развёрнуты вбок на ± столько градусов")
    ap.add_argument("--rectify", choices=["none", "exact", "tapped"], default="none",
                    help="выпрямлять кадр: точной калибровкой или калибровкой с ошибкой человека")
    ap.add_argument("--tap-noise", type=float, default=4.0, help="ошибка касания угла при калибровке, пикселей кадра")
    ap.add_argument("--aspect-err", type=float, default=0.03, help="ошибка измерения сторон линейкой, доля")
    ap.add_argument("--clean-frames", type=int, default=3)
    ap.add_argument("--keep-own", action="store_true", help="не исключать образцы этого амуда из базы")
    ap.add_argument("--dump", default=None, help="папка для отладочных кадров")
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("-v", "--verbose", action="store_true")
    ap.add_argument("--trace", default=None, help="подробный журнал для позиций A-B")
    return run(ap.parse_args())


if __name__ == "__main__":
    sys.exit(main())
