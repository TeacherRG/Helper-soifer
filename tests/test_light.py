"""
Свет на пергаменте по кадру камеры (light_check): ровный свет, свет сбоку, тень, блик, тень руки.

    python -m unittest tests.test_light -v
"""
import json
import sys
import unittest
from pathlib import Path

import cv2
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import ktav_core as kc  # noqa: E402
import light_check as lc  # noqa: E402
from live_check import CameraTracker, Session  # noqa: E402

W, H, BODY = 400, 225, 6          # кадр 1/4 и высота буквы в нём


def page(paper=205, text=True, seed=1) -> np.ndarray:
    """Пергамент со строками «букв» (тёмные прямоугольники), серый кадр 1/4, float32."""
    rng = np.random.default_rng(seed)
    img = np.full((H, W), float(paper), np.float32)
    if text:
        for y in range(20, H - 20, 2 * BODY + 2):
            x = W - 20
            while x > 30:
                w = int(rng.integers(3, 7))
                img[y:y + BODY, x - w:x] = 40
                x -= w + int(rng.integers(2, 5))
    return img


def shot(img: np.ndarray, seed=2) -> np.ndarray:
    noise = np.random.default_rng(seed).normal(0, 1.5, img.shape)
    return np.clip(img + noise, 0, 255).astype(np.uint8)


def kinds(rep) -> list:
    return [p["kind"] for p in rep["problems"]]


class LightReport(unittest.TestCase):
    def test_even_light_is_ok(self):
        for text in (True, False):
            rep = lc.light_report(shot(page(text=text)), BODY)
            self.assertTrue(rep["ok"], rep)
            self.assertGreater(rep["even"], 0.95)
            self.assertAlmostEqual(rep["level"], 205, delta=6)

    def test_light_from_one_side(self):
        ramp = np.linspace(1.0, 0.55, W, dtype=np.float32)[None, :]      # справа темнее
        rep = lc.light_report(shot(page() * ramp), BODY)
        self.assertEqual(kinds(rep), ["uneven"], rep)
        self.assertEqual(rep["problems"][0]["where"], "справа")
        rep = lc.light_report(shot(page() * ramp[:, ::-1]), BODY)
        self.assertEqual(rep["problems"][0]["where"], "слева")
        ramp_y = np.linspace(0.6, 1.0, H, dtype=np.float32)[:, None]     # сверху темнее
        self.assertEqual(lc.light_report(shot(page() * ramp_y), BODY)["problems"][0]["where"], "сверху")

    def test_mild_gradient_is_ok(self):
        ramp = np.linspace(1.0, 0.85, W, dtype=np.float32)[None, :]
        self.assertTrue(lc.light_report(shot(page() * ramp), BODY)["ok"])

    def test_vignetting_is_not_unevenness(self):
        yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
        r2 = ((xx - W / 2) / (W / 2)) ** 2 + ((yy - H / 2) / (H / 2)) ** 2
        rep = lc.light_report(shot(page() * (1 - 0.14 * r2)), BODY)      # углы темнее центра на 28 %
        self.assertTrue(rep["ok"], rep)

    def test_shadow_on_parchment(self):
        m = np.zeros((H, W), np.float32)
        cv2.ellipse(m, (90, 60), (55, 35), 20, 0, 360, 1.0, -1)
        m = cv2.GaussianBlur(m, (0, 0), 4)
        rep = lc.light_report(shot(page() * (1 - 0.35 * m)), BODY)
        self.assertIn("shadow", kinds(rep), rep)
        self.assertEqual([p for p in rep["problems"] if p["kind"] == "shadow"][0]["where"], "слева вверху")

    def test_glare(self):
        g = np.zeros((H, W), np.float32)
        cv2.circle(g, (300, 170), 20, 1.0, -1)
        g = cv2.GaussianBlur(g, (0, 0), 5)
        img = page()
        rep = lc.light_report(shot(img * (1 - g) + 255 * g), BODY)
        self.assertEqual(kinds(rep), ["glare"], rep)
        self.assertEqual(rep["problems"][0]["where"], "справа внизу")

    def test_overexposed_and_dark(self):
        self.assertEqual(kinds(lc.light_report(shot(page(paper=254, text=False)), BODY)), ["glare"])
        self.assertEqual(kinds(lc.light_report(shot(page(paper=60)), BODY)), ["dark"])

    def test_table_beside_the_sheet_is_not_a_shadow(self):
        img = page()
        img[:, :90] = 45                                                  # тёмный стол слева от листа
        rep = lc.light_report(shot(img), BODY)
        self.assertTrue(rep["ok"], rep)

    def test_no_parchment(self):
        self.assertIsNone(lc.light_report(shot(np.full((H, W), 12, np.float32)), BODY)["ok"])


class HandShadow(unittest.TestCase):
    def setUp(self):
        self.base = shot(page(text=False))
        self.crcb = np.zeros((H, W, 2), np.int16) + 128
        self.ink = np.zeros((H, W), np.uint8)
        self.box = (150, 100, 190, 115)

    def test_shadow_over_the_writing_point(self):
        cur = self.base.copy()
        cur[90:130, 120:200] = (cur[90:130, 120:200] * 0.65).astype(np.uint8)
        share = lc.hand_shadow(cur, self.base, self.crcb, self.crcb, 1.0, self.ink, self.box)
        self.assertGreater(share, 0.9)

    def test_clean_point(self):
        share = lc.hand_shadow(self.base, self.base, self.crcb, self.crcb, 1.0, self.ink, self.box)
        self.assertLess(share, 0.05)

    def test_hand_itself_is_not_a_shadow(self):
        cur, cc = self.base.copy(), self.crcb.copy()
        cur[90:130, 120:200] = 140
        cc[90:130, 120:200] += (18, -12)                                  # кожа: другой цвет
        self.assertIsNone(lc.hand_shadow(cur, self.base, cc, self.crcb, 1.0, self.ink, self.box))

    def test_gray_frames_are_not_judged(self):
        self.assertIsNone(lc.hand_shadow(self.base, self.base, None, None, 1.0, self.ink, self.box))


class Watch(unittest.TestCase):
    BAD = {"ok": False, "level": 200, "even": 0.6, "problems": [{"kind": "shadow", "where": "слева", "text": "тень"}],
           "text": "тень"}
    GOOD = {"ok": True, "level": 200, "even": 0.98, "problems": [], "text": "ровный"}

    def test_problem_must_repeat(self):
        w = lc.LightWatch()
        w.calm(self.GOOD)
        w.calm(self.BAD)
        w.calm(self.BAD)
        self.assertTrue(w.report["ok"])          # базовый кадр мог быть снят с рукой
        w.calm(self.BAD)
        self.assertFalse(w.report["ok"])
        w.calm(self.GOOD)
        self.assertTrue(w.report["ok"])

    def test_hand_shadow_needs_most_frames(self):
        w = lc.LightWatch()
        w.calm(self.GOOD)
        for _ in range(w.HAND_FRAMES):
            w.hand(0.1)
        self.assertTrue(w.report["ok"])
        for _ in range(w.HAND_FRAMES):
            w.hand(0.9)
        rep = w.report
        self.assertFalse(rep["ok"])
        self.assertEqual(kinds(rep), ["hand_shadow"])
        self.assertTrue(self.GOOD["ok"] and not self.GOOD["problems"])    # исходная оценка не испорчена
        w.hand_gone()
        self.assertTrue(w.report["ok"])


def stream(n=60):
    return [{"index": i, "letter": "א", "amud": 1, "line": 1 + i // 20, "line_start": i % 20 == 0, "word_start": True,
             "word_text": "א", "shem": False, "large": False, "break_before": None} for i in range(n)]


class InTracker(unittest.TestCase):
    """Кадры идут через CameraTracker: оценка попадает в ответ камере, в журнал и в подсказку суфлёра."""

    def frame(self, k: float, seed: int) -> np.ndarray:
        img = cv2.resize(page(text=False), (W * 4, H * 4))
        ramp = np.linspace(1.0, k, W * 4, dtype=np.float32)[None, :]
        return cv2.cvtColor(shot(img * ramp, seed), cv2.COLOR_GRAY2BGR)

    def test_report_log_and_voice(self):
        s = Session(stream())
        tr = CameraTracker("cam1", kc.KtavDB())
        res = {}
        for i in range(12):
            res = tr.process(self.frame(0.5, i), s, now=100.0 + i)
        self.assertFalse(res["light"]["ok"], res)
        snap = s.snapshot()
        json.dumps(res), json.dumps(snap)          # ответ камере и состояние экрана уходят как JSON
        self.assertFalse(snap["cams"]["cam1"]["light"]["ok"])
        self.assertTrue(any("свет" in x["text"] for x in snap["log"]), snap["log"])
        self.assertFalse(any("свет" in c["ru"].lower() for c in s.say))  # посреди строки молчит
        s.step(20)                                                         # начало следующей строки
        self.assertTrue(any(c["ru"].startswith("Проверьте свет") for c in s.say), s.say)
        s.step(20)
        self.assertFalse(any(c["ru"].startswith("Проверьте свет") for c in s.say))   # не повторяет каждую строку

        for i in range(12):
            res = tr.process(self.frame(1.0, 50 + i), s, now=200.0 + i)
        self.assertTrue(res["light"]["ok"], res)
        self.assertEqual(s.snapshot()["log"][0]["text"], "[cam1] свет: в порядке")


if __name__ == "__main__":
    unittest.main()
