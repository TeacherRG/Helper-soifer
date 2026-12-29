"""
Автотесты проверки по фото.   python -m unittest discover -s tests -v

Пробная мезуза собирается из образцов амуда 126, а база почерка для проверки берётся БЕЗ этого амуда —
иначе программа сравнивала бы буквы с ними самими.
"""
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import build_ktav_db as bk          # noqa: E402
import check_photo as cp            # noqa: E402
import ktav_core as kc              # noqa: E402
from reference import load_reference  # noqa: E402
from tests import synth_mezuzah as synth  # noqa: E402

QUIET = lambda *a: None             # noqa: E731
# слово (с нуля), строка тикуна, что внесено
ERRORS = [("swap", 5, 2, "ר"), ("drop", 20, 1), ("add", 40, 2, "ו"), ("dropword", 60, 0), ("dupword", 90, 0),
          ("swap", 120, 0, "כ")]
ERROR_LINES = [1, 3, 5, 8, 12, 16]


class Base(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.torah = load_reference(ROOT / "reference.json")
        cls.db = synth.db_without(126)

    def run_check(self, img, what=None, db=None):
        return cp.run_check(img, self.torah, db or self.db, what, log=QUIET)


class MezuzahReference(Base):
    def test_text_and_layout(self):
        mez = cp.mezuzah_reference(self.torah)
        self.assertEqual(len(mez), 713)
        words = ["".join(i["letter"] for i in w) for w in mez.words(1)]
        self.assertEqual(len(words), 170)
        lines = mez.lines(1)
        self.assertEqual(len(lines), 22)
        self.assertEqual(lines[0]["t"], "שמע ישראל יהוה אלהינו יהוה אחד ואהבת את")
        self.assertEqual(lines[5]["t"].split()[-1], "ובשעריך")
        self.assertEqual(lines[6]["t"].split()[:3], ["והיה", "אם", "שמע"])
        self.assertEqual(lines[21]["t"], "על הארץ")

    def test_marks(self):
        mez = cp.mezuzah_reference(self.torah)
        large = [(i["word_text"], i["letter"]) for i in mez if i["large"]]
        self.assertEqual(large, [("שמע", "ע"), ("אחד", "ד")])
        self.assertEqual(sum(1 for i in mez if i["shem"] and i["word_start"]), 10)       # Имён в мезузе
        vehaya = next(i for i in mez if i["line"] == 7 and i["line_start"])
        self.assertEqual(vehaya["break_before"], "setuma")


class SyntheticMezuzah(Base):
    def test_clean(self):
        img, _ = synth.compose(126)
        res = self.run_check(img)                       # что на фото, программа определяет сама
        self.assertEqual(res["name"], "мезуза")
        self.assertEqual(len(res["item"]["seg"]["lines"]), 22)
        self.assertEqual(res["hard"], [])
        self.assertEqual(res["layout"], [])
        self.assertGreaterEqual(res["summary"]["ok"], 711)
        self.assertFalse(res["poor"])

    def test_wide_margins(self):
        img, _ = synth.compose(126, margin=1200)
        res = self.run_check(img)
        self.assertEqual(res["name"], "мезуза")
        self.assertEqual(res["hard"], [])
        self.assertGreaterEqual(res["summary"]["ok"], 711)

    def test_planted_errors_found(self):
        img, log = synth.compose(126, ERRORS)
        res = self.run_check(img, "mezuzah")
        found = "\n".join(res["hard"])
        for line, what in zip(ERROR_LINES, log):
            self.assertRegex(found, rf"(?m)^строк[аи] [\d, ]*\b{line}\b", f"не найдена ошибка: {what}\n{found}")
        self.assertIn("«אחד»: на месте «ד» написано похожее на «ר»", found)
        self.assertLessEqual(len(res["hard"]), 9)       # и не завалила отчёт лишним

    def test_marked_image(self):
        img, _ = synth.compose(126)
        res = self.run_check(img, "mezuzah")
        self.assertTrue(cp.marked_jpeg(res).startswith(b"\xff\xd8"))
        self.assertIn("Букв в эталоне: 713", cp.report_text(res))
        self.assertIn("Найдено на фото: 713.", cp.report_text(res))      # все буквы на месте — так и сказано
        self.assertEqual(res["summary"]["found"], 713)


class RealPhotos(Base):
    def test_amud_124(self):
        res = self.run_check(bk.load_image(str(ROOT / "input" / "1000642168.jpg")), db=synth.db_without(124))
        self.assertEqual(res["name"], "амуд 124")
        self.assertEqual(len(res["item"]["seg"]["lines"]), 42)
        self.assertEqual(res["hard"], [])
        self.assertGreaterEqual(res["summary"]["ok"], 1185)

    def test_mezuzah_photo(self):
        """Настоящая мезуза: в кадре ткань, соседний лист и инструмент; большая ד, бледная первая строка."""
        res = self.run_check(bk.load_image(str(ROOT / "tests" / "data" / "mezuzah_photo.jpg")),
                             db=kc.KtavDB.load(ROOT / "my_ktav"))
        self.assertEqual(res["name"], "мезуза")
        self.assertEqual(len(res["item"]["seg"]["lines"]), 22)
        self.assertEqual(res["layout"], [])
        self.assertGreaterEqual(res["summary"]["ok"], 707)
        self.assertLessEqual(len(res["hard"]), 2)


class Learning(Base):
    def test_learn_and_forget(self):
        """Буквы, которых в базе нет, идут в «сомнительные»; после подтверждения софером — узнаются."""
        img, _ = synth.compose(126)
        tmp = Path(tempfile.mkdtemp())
        try:
            db = synth.db_without(126, drop_letters="ט")
            res = self.run_check(img, "mezuzah", db)
            doubt = [d for d in cp.doubtful(res) if d["letter"] == "ט"]
            self.assertGreaterEqual(len(doubt), 5)                       # ט в мезузе семь; слипшиеся не в счёт
            self.assertTrue(all(d["png"].startswith(b"\x89PNG") for d in doubt))
            self.assertEqual(cp.learn(res, db, tmp, [d["i"] for d in doubt], "T1"), len(doubt))
            self.assertEqual(cp.learn(res, db, tmp, [d["i"] for d in doubt], "T1"), 0)   # повторно не добавляет
            self.assertEqual(len(list((tmp / "ט").glob("tT1_*.png"))), len(doubt))
            again = self.run_check(img, "mezuzah", db)
            self.assertEqual([d for d in cp.doubtful(again) if d["letter"] == "ט"], [])
            self.assertGreater(cp.learn(again, db, tmp, "ok", "T2"), 650)
            self.assertEqual(cp.forget(tmp, "T1"), len(doubt))
            self.assertEqual(list((tmp / "ט").glob("tT1_*.png")), [])
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    def test_coverage(self):
        cov = {c["letter"]: c for c in cp.coverage(self.db)}
        self.assertEqual(len(cov), 27)
        self.assertEqual(cov["ה"]["level"], "enough")
        self.assertIn(cov["ף"]["level"], ("none", "few"))


if __name__ == "__main__":
    unittest.main()
