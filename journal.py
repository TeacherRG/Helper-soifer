#!/usr/bin/env python3
"""
Дневной журнал софера: journal/ГГГГ-ММ-ДД.json (структура — schema_version 1.2).

Суфлёр заполняет сам:
  writing_sessions — когда писали, с какого места по какое, сколько букв;
  magia_checks     — каждая тревога («не та буква», «буква пропущена») и каждое «проверьте глазами»;
  wellness_breaks  — паузы, отмеченные на экране; sofer_summary — минуты письма и пауз.
Вручную (форма «День» на экране или правка файла): заметка дня и план, партии клафа и дьо, перо,
уход за инструментом (tool_maintenance_log), учёба (daily_study), условия письма (environment).
Файл переписывается целиком при каждом изменении, через временный файл.
"""
from __future__ import annotations

import html
import json
import os
import threading
import time
from pathlib import Path

SCHEMA = "1.2"
NEW_SESSION_GAP = 20 * 60     # перерыв длиннее — это уже следующая сессия письма
ACTIVE_GAP = 4 * 60           # между буквами прошло больше — время не считается «активным письмом»
EXERCISES = {
    "eyes_20_20_20": "Глаза: 20 секунд смотреть вдаль, на что-нибудь в шести метрах и дальше",
    "neck_turns": "Шея: медленные повороты головы влево и вправо, без рывков",
    "wrist_shake": "Кисти: встряхнуть, раскрыть и сжать пальцы, покрутить запястьями",
    "palming": "Глаза: прикрыть тёплыми ладонями на полминуты, не надавливая",
    "shoulders_roll": "Плечи: круговые движения, свести лопатки",
    "stand_walk": "Встать и пройтись по комнате",
}
# Отчёт дня читает человек (софер, магиа): коды журнала показываются словами. Сами коды в файле не меняются.
CATEGORY_RU = {"wrong_letter": "не та буква", "missing_letter": "пропущена буква", "low_confidence": "проверить глазами"}
STATUS_RU = {"needs_fix": "нужно исправить", "needs_review": "нужно посмотреть", "fixed": "исправлено",
             "accepted_by_sofer": "принято софером", "open": "не решено"}
SETUP_RU = {"klaf_batch_id": "клаф", "dio_batch_id": "дьо (чернила)", "pen_id": "перо", "inkwell_id": "чернильница"}
EXERCISE_SETS = (("eyes_20_20_20", "neck_turns", "wrist_shake"), ("palming", "shoulders_roll", "stand_walk"))


def _blank(date: str) -> dict:
    return {
        "schema_version": SCHEMA, "date": date,
        "sofer_summary": {"active_writing_minutes": 0, "break_minutes": 0, "study_minutes": 0,
                          "daily_note": "", "next_day_plan": ""},
        "active_setup": {"klaf_batch_id": "", "dio_batch_id": "", "pen_id": "", "inkwell_id": ""},
        "writing_sessions": [], "magia_checks": [], "tool_maintenance_log": [], "daily_study": [],
    }


class Journal:
    def __init__(self, folder: Path, rest_interval_min: int = 30):
        self.folder = Path(folder)
        self.lock = threading.RLock()
        self.data = None
        self.rest_interval = rest_interval_min
        self.quiet = False
        self._last_progress = None        # время последней написанной буквы
        self._since_break = 0.0           # секунд активного письма после последней паузы
        self._snooze_until = 0.0
        self._sets = 0

    # --- файл дня -----------------------------------------------------------------------------
    def _today(self, now: float) -> dict:
        date = time.strftime("%Y-%m-%d", time.localtime(now))
        if self.data is None or self.data["date"] != date:
            path = self.folder / f"{date}.json"
            try:
                self.data = json.loads(path.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                self.data = _blank(date)
        return self.data

    def _save(self):
        d = self.data
        s = d["sofer_summary"]
        s["active_writing_minutes"] = round(sum(x.get("active_seconds", 0) for x in d["writing_sessions"]) / 60)
        s["break_minutes"] = sum(b.get("duration_min", 0) for x in d["writing_sessions"]
                                 for b in x.get("wellness_breaks", []) if not b.get("skipped"))
        s["study_minutes"] = sum(int(x.get("duration_min") or 0) for x in d["daily_study"])
        self.folder.mkdir(parents=True, exist_ok=True)
        path = self.folder / f"{d['date']}.json"
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(d, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(tmp, path)

    def today(self, now: float = None) -> dict:
        with self.lock:
            return json.loads(json.dumps(self._today(now or time.time())))

    # --- автоматические записи ------------------------------------------------------------------
    def progress(self, first: dict, last: dict, n: int, now: float, sheet=None):
        """Написаны буквы от first до last (записи эталона), всего n."""
        with self.lock:
            d = self._today(now)
            hm = time.strftime("%H:%M", time.localtime(now))
            ses = d["writing_sessions"][-1] if d["writing_sessions"] else None
            if ses is None or self._last_progress is None or now - self._last_progress > NEW_SESSION_GAP:
                ses = {"session_id": f"s_{d['date'].replace('-', '')}_{len(d['writing_sessions']) + 1:02d}",
                       "start_time": hm, "end_time": hm,
                       "range": {"sheet": sheet, "column": first["amud"], "line_from": first["line"],
                                 "line_to": last["line"], "letters_written": 0},
                       "environment": {"lighting": "", "ink_behavior": ""},
                       "wellness_breaks": [], "photos": [], "active_seconds": 0}
                d["writing_sessions"].append(ses)
            elif now - self._last_progress <= ACTIVE_GAP:
                ses["active_seconds"] = round(ses.get("active_seconds", 0) + now - self._last_progress, 1)
                self._since_break += now - self._last_progress
            ses["end_time"] = hm
            r = ses["range"]
            r["letters_written"] += n
            r["line_to"] = last["line"]
            if last["amud"] != r["column"]:
                r["column_to"] = last["amud"]
            self._last_progress = now
            self._save()

    def check(self, item: dict, category: str, severity: str, status: str, comment: str, now: float) -> str:
        """Запись для магиа: тревога суфлёра или буква «проверьте глазами»."""
        with self.lock:
            d = self._today(now)
            cid = f"m_{d['date'].replace('-', '')}_{len(d['magia_checks']) + 1:03d}"
            d["magia_checks"].append({
                "check_id": cid,
                "location": {"column": item["amud"], "line": item["line"], "word_index": item["word"] + 1,
                             "letter": item["letter"], "word": item["word_text"]},
                "source_index_id": None, "status": status, "stage": "live_check", "category": category,
                "severity": severity, "reviewer": "суфлёр (камеры)", "comment": comment,
                "before_img": None, "after_img": None,
                "created_at": time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime(now)), "resolved_at": None})
            self._save()
            return cid

    def resolve(self, check_id: str, status: str, now: float):
        with self.lock:
            for c in self._today(now)["magia_checks"]:
                if c["check_id"] == check_id and c["resolved_at"] is None:
                    c["status"] = status
                    c["resolved_at"] = time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime(now))
            self._save()

    # --- паузы ----------------------------------------------------------------------------------
    def rest_state(self, now: float, at_line_start: bool) -> dict:
        """Пора ли напомнить о паузе: только в начале строки, не посреди неё."""
        with self.lock:
            minutes = int(self._since_break // 60)
            due = (not self.quiet and minutes >= self.rest_interval and now >= self._snooze_until and at_line_start)
            ids = EXERCISE_SETS[self._sets % len(EXERCISE_SETS)]
            return {"minutes": minutes, "interval": self.rest_interval, "due": due, "quiet": self.quiet,
                    "exercises": [{"id": i, "text": EXERCISES[i]} for i in ids]}

    def rest(self, action: str, minutes: int, now: float):
        with self.lock:
            if action == "snooze":
                self._snooze_until = now + 60 * max(1, minutes)
                return
            if action == "quiet":
                self.quiet = not self.quiet
                return
            d = self._today(now)
            if d["writing_sessions"]:
                ids = EXERCISE_SETS[self._sets % len(EXERCISE_SETS)]
                d["writing_sessions"][-1]["wellness_breaks"].append({
                    "time": time.strftime("%H:%M", time.localtime(now)),
                    "duration_min": 0 if action == "skip" else max(1, minutes),
                    "exercises": [] if action == "skip" else list(ids), "skipped": action == "skip"})
            self._since_break, self._snooze_until = 0.0, 0.0
            self._sets += 1
            self._save()

    def summary(self, now: float) -> dict:
        with self.lock:
            d = self._today(now)
            return {"minutes": d["sofer_summary"]["active_writing_minutes"],
                    "letters": sum(x["range"]["letters_written"] for x in d["writing_sessions"]),
                    "checks": sum(1 for c in d["magia_checks"] if c["resolved_at"] is None)}

    # --- ручные записи --------------------------------------------------------------------------
    def update(self, patch: dict, now: float = None):
        """Заметка дня, план, партии, перо; добавление записей об инструменте и учёбе; условия письма."""
        with self.lock:
            now = now or time.time()
            d = self._today(now)
            for key in ("daily_note", "next_day_plan"):
                if key in patch:
                    d["sofer_summary"][key] = str(patch[key])[:2000]
            for key in ("klaf_batch_id", "dio_batch_id", "pen_id", "inkwell_id"):
                if key in patch:
                    d["active_setup"][key] = str(patch[key])[:80]
            if d["writing_sessions"]:
                for key in ("lighting", "ink_behavior"):
                    if key in patch:
                        d["writing_sessions"][-1]["environment"][key] = str(patch[key])[:200]
            hm = time.strftime("%H:%M", time.localtime(now))
            tool = patch.get("tool")
            if isinstance(tool, dict) and (tool.get("action") or tool.get("note")):
                d["tool_maintenance_log"].append({"time": hm, "tool_id": str(tool.get("tool_id") or d["active_setup"]["pen_id"])[:80],
                                                  "action": str(tool.get("action", ""))[:80], "note": str(tool.get("note", ""))[:500]})
            study = patch.get("study")
            if isinstance(study, dict) and (study.get("section") or study.get("takeaway")):
                try:
                    dur = max(0, min(600, int(study.get("duration_min") or 0)))
                except (TypeError, ValueError):
                    dur = 0
                d["daily_study"].append({
                    "study_id": f"st_{d['date'].replace('-', '')}_{len(d['daily_study']) + 1:02d}",
                    "book_id": str(study.get("book_id", ""))[:80], "section": str(study.get("section", ""))[:300],
                    "duration_min": dur, "takeaway": str(study.get("takeaway", ""))[:1000],
                    "linked_letters": [ch for ch in str(study.get("linked_letters", "")) if "\u05d0" <= ch <= "\u05ea"]})
            self._save()

    # --- отчёт ----------------------------------------------------------------------------------
    def report_html(self, now: float = None) -> str:
        d = self.today(now)
        e = lambda x: html.escape(str(x if x is not None else ""))
        s = d["sofer_summary"]
        rows = []
        for x in d["writing_sessions"]:
            r = x["range"]
            col = f"{r['column']}" + (f"–{r['column_to']}" if r.get("column_to") else "")
            br = ", ".join(f"{b['time']} ({'пропущена' if b['skipped'] else str(b['duration_min']) + ' мин'})"
                           for b in x["wellness_breaks"]) or "—"
            rows.append(f"<tr><td>{e(x['start_time'])}–{e(x['end_time'])}</td><td>амуд {e(col)}, строки {e(r['line_from'])}–"
                        f"{e(r['line_to'])}</td><td>{e(r['letters_written'])}</td><td>{e(br)}</td></tr>")
        checks = "".join(
            f"<tr><td>{e(c['created_at'][11:16])}</td><td>амуд {e(c['location']['column'])}, стр. {e(c['location']['line'])}, "
            f"«{e(c['location'].get('word', ''))}», буква {e(c['location']['letter'])}</td>"
            f"<td>{e(CATEGORY_RU.get(c['category'], c['category']))}</td>"
            f"<td>{e(STATUS_RU.get(c['status'], c['status']))}</td><td>{e(c['comment'])}</td></tr>" for c in d["magia_checks"])
        tools = "".join(f"<li>{e(t['time'])} — {e(t['tool_id'])}: {e(t['action'])} {e(t['note'])}</li>" for t in d["tool_maintenance_log"])
        study = "".join(f"<li>{e(t['book_id'])} — {e(t['section'])}, {e(t['duration_min'])} мин. {e(t['takeaway'])}</li>" for t in d["daily_study"])
        setup = ", ".join(f"{SETUP_RU.get(k, k)}: {e(v)}" for k, v in d["active_setup"].items() if v) or "не указано"
        return f"""<!doctype html><html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>День {e(d['date'])}</title>
<style>body{{font:16px/1.5 system-ui,sans-serif;max-width:900px;margin:20px auto;padding:0 14px}}
table{{border-collapse:collapse;width:100%;margin:8px 0 18px}}td,th{{border:1px solid #bbb;padding:5px 8px;text-align:left;vertical-align:top}}
h2{{margin-top:26px}}</style></head><body>
<h1>Рабочий день {e(d['date'])}</h1>
<p>Письмо: {e(s['active_writing_minutes'])} мин · паузы: {e(s['break_minutes'])} мин · учёба: {e(s['study_minutes'])} мин</p>
<p><b>Заметка:</b> {e(s['daily_note']) or '—'}<br><b>На завтра:</b> {e(s['next_day_plan']) or '—'}<br><b>Материалы:</b> {setup}</p>
<h2>Сессии письма</h2><table><tr><th>Время</th><th>Что написано</th><th>Букв</th><th>Паузы</th></tr>{''.join(rows) or '<tr><td colspan=4>нет</td></tr>'}</table>
<h2>Для магиа: тревоги и спорные буквы</h2><table><tr><th>Время</th><th>Место</th><th>Вид</th><th>Статус</th><th>Что увидел суфлёр</th></tr>{checks or '<tr><td colspan=5>нет</td></tr>'}</table>
<h2>Инструмент</h2><ul>{tools or '<li>нет записей</li>'}</ul><h2>Учёба</h2><ul>{study or '<li>нет записей</li>'}</ul>
</body></html>"""
