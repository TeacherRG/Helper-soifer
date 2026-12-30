"""Исправления по аудиту: перезапуск не стирает тревогу и «проверить глазами», изделие снимается с локального
портала, отчёт дня написан словами, клавиши в заметках не двигают письмо."""
import re
import tempfile
import unittest
from pathlib import Path

from journal import CATEGORY_RU, STATUS_RU, Journal
from live_check import Session
from portal import Portal, PortalError

ROOT = Path(__file__).resolve().parent.parent


def stream(text="בראשיתברא"):
    return [{"index": i, "letter": l, "amud": 1, "line": 1, "word": 0, "word_text": text, "word_start": i == 0,
             "line_start": i == 0, "shem": False, "large": False, "break_before": None, "pos_in_line": i}
            for i, l in enumerate(text)]


class RestartKeepsReview(unittest.TestCase):
    def test_alarm_and_doubts_survive_restart(self):
        st = stream()
        a = Session(st, cursor=4)
        a.alarm = {"index": 4, "kind": "wrong", "expected": st[4]["letter"], "looks_like": "ר", "text": "НЕПРАВИЛЬНАЯ БУКВА"}
        a.doubts.append({"index": 2, "letter": st[2]["letter"], "amud": 1, "line": 1, "word": "w", "t": "10:00:00"})
        rec = a.review_record()

        b = Session(st, cursor=4)
        b.restore_review(rec["alarm"], rec["doubts"])
        self.assertEqual(b.alarm["index"], 4)
        self.assertEqual(b.snapshot()["alarm"]["text"], "НЕПРАВИЛЬНАЯ БУКВА")
        self.assertEqual([d["index"] for d in b.snapshot()["doubts"]], [2])
        b.accept_alarm()
        self.assertIsNone(b.alarm)
        self.assertEqual(b.cursor, 5)

    def test_stale_records_are_dropped(self):
        st = stream()
        s = Session(st, cursor=6)
        # тревога стояла на другой букве, а запись «проверить глазами» — про другой эталон
        s.restore_review({"index": 4, "kind": "wrong", "expected": st[4]["letter"], "text": "x"},
                         [{"index": 2, "letter": "ק"}, {"index": 999, "letter": "א"}, "мусор"])
        self.assertIsNone(s.alarm)
        self.assertEqual(s.doubts, [])


class LocalPortalRemove(unittest.TestCase):
    def test_remove_item(self):
        with tempfile.TemporaryDirectory() as d:
            p = Portal(Path(d))
            item = p.save_item({"title": "Мезуза 12", "type": "Мезуза", "source": "sofer_helper"})
            p.add_request({"item_id": item["id"], "buyer_name": "Покупатель", "contact": "+1"})
            self.assertEqual(p.remove_item(item["id"])["title"], "Мезуза 12")
            self.assertEqual(p.view(True)["items"], [])
            self.assertEqual(len(p.view(True)["requests"]), 1, "заявки остаются у владельца")
            self.assertIsNone(p.scroll_item())
            self.assertEqual(Portal(Path(d)).view(False)["items"], [], "снятие сохранено на диск")
            with self.assertRaises(PortalError):
                p.remove_item(item["id"])

    def test_reserved_status(self):
        with tempfile.TemporaryDirectory() as d:
            p = Portal(Path(d))
            item = p.save_item({"title": "Тфилин", "type": "Тфилин", "status": "reserved"})
            self.assertEqual(item["status"], "reserved")
            self.assertEqual(p.save_item({"title": "X", "type": "Мезуза", "status": "что-то"})["status"], "magia")


class LocalPortalFilters(unittest.TestCase):
    """Локальный портал хранит то же, что общий: вид и размер для фильтров, имя магиа, вопрос покупателя."""

    def test_kind_size_and_question(self):
        with tempfile.TemporaryDirectory() as d:
            p = Portal(Path(d))
            it = p.save_item({"title": "Мезуза 12", "type": "Мезуза", "kind": "mezuzah", "size": "12", "magiah": "р. Леви", "checked": True})
            self.assertEqual([it["kind"], it["size"], it["magiah"], it["checked"]], ["mezuzah", "12", "р. Леви", 1])
            self.assertEqual(p.save_item({"title": "X", "type": "Y", "kind": "kosher"})["kind"], "", "неизвестный вид не записывается")
            with self.assertRaises(PortalError):
                p.add_request({"item_id": it["id"], "buyer_name": "Дан", "contact": "d@x.y", "kind": "question"})
            q = p.add_request({"item_id": it["id"], "buyer_name": "Дан", "contact": "d@x.y", "kind": "question", "comment": "Какой ктав?"})
            self.assertEqual(q["kind"], "question")
            self.assertEqual(p.add_request({"item_id": it["id"], "buyer_name": "Рут", "contact": "+972500000000"})["kind"], "order")


class ReportInWords(unittest.TestCase):
    def test_codes_are_translated(self):
        with tempfile.TemporaryDirectory() as d:
            j = Journal(Path(d))
            now = 1_800_000_000.0
            item = stream()[3]
            cid = j.check(item, "wrong_letter", "critical", "needs_fix", "не та буква", now)
            j.check(item, "low_confidence", "low", "needs_review", "посмотреть глазами", now)
            j.resolve(cid, "accepted_by_sofer", now)
            page = j.report_html(now)
            for code in list(CATEGORY_RU) + list(STATUS_RU):
                self.assertNotIn(code, page)
            for word in ("не та буква", "проверить глазами", "принято софером", "нужно посмотреть"):
                self.assertIn(word, page)
            self.assertEqual(j.today(now)["magia_checks"][0]["status"], "accepted_by_sofer", "в файле журнала коды прежние")


class PrompterPage(unittest.TestCase):
    """Страница суфлёра проверяется по тексту: сервер в тестах не запускается."""
    src = (ROOT / "sofer_server.py").read_text(encoding="utf-8")

    def test_keys_do_not_steal_typing(self):
        handler = self.src[self.src.index("document.addEventListener('keydown'"):][:700]
        for tag in ("'INPUT'", "'TEXTAREA'", "'SELECT'"):
            self.assertIn(tag, handler)

    def test_spoken_marks_are_shown(self):
        for flag in ("d.small", "d.dotted", "d.ktia", "d.alert", "d.shem_kind"):
            self.assertRegex(self.src, re.escape(flag))


if __name__ == "__main__":
    unittest.main()
