#!/usr/bin/env python3
"""
Портал изделий: хранилище и правила обмена между помощником софера и страницей портала (portal.html).

Формат обмена — тот же, что в прототипе портала: {"items": [...], "requests": [...]}.
  изделие: id, title, type, status (ready | magia | sold), klaf_batch_id, dio_batch_id, magia_summary,
           price, updated_at, photo_data (картинка data:image/...;base64 или пусто)
  заявка:  id, item_id, item_title, buyer_name, contact, comment, created_at

Кто что может:
  покупатель (без ключа) — видит изделия и оставляет заявку;
  владелец (с ключом)    — публикует, правит и снимает изделия, видит заявки. Ключ создаётся при первом запуске
                           и лежит в portal/owner_key.txt; ссылку с ключом показывает экран софера.
Заявки — это чужие имена и телефоны, поэтому без ключа они не отдаются никому.

На портал попадает только то, что софер сам подтвердил в карточке изделия. Журнал дня, заметки и
записи для магиа сюда не передаются.
"""
from __future__ import annotations

import hmac
import json
import os
import re
import secrets
import threading
import time
from pathlib import Path

STATUSES = ("ready", "magia", "reserved", "sold")
MAX_PHOTO = 1_500_000            # символов в data-URL (около 1 МБ картинки)
MAX_ITEMS, MAX_REQUESTS = 500, 2000
_PHOTO = re.compile(r"data:image/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+")
_ID = re.compile(r"[A-Za-z0-9_\-]{1,64}")


KINDS = ("mezuzah", "tefillin", "megillah", "sefer", "other")


class PortalError(ValueError):
    """Данные не приняты; текст можно показать человеку."""


def _text(raw: dict, key: str, limit: int, required: bool = False, default: str = "") -> str:
    v = raw.get(key, default)
    if v is None:
        v = default
    if not isinstance(v, (str, int, float)):
        raise PortalError(f"поле {key}: нужен текст")
    v = " ".join(str(v).split()) if key != "comment" else str(v).strip()
    if required and not v:
        raise PortalError(f"поле {key} не заполнено")
    if len(v) > limit:
        raise PortalError(f"поле {key} длиннее {limit} знаков")
    return v


class Portal:
    def __init__(self, folder: Path):
        self.folder = Path(folder)
        self.lock = threading.RLock()
        self.data = {"items": [], "requests": [], "scroll_item_id": ""}
        self.key = ""
        self._load()

    # --- файлы --------------------------------------------------------------------------------
    def _load(self):
        try:
            d = json.loads((self.folder / "portal.json").read_text(encoding="utf-8"))
            if isinstance(d.get("items"), list) and isinstance(d.get("requests"), list):
                self.data = {"items": d["items"], "requests": d["requests"], "scroll_item_id": d.get("scroll_item_id", "")}
        except (OSError, ValueError):
            pass
        try:
            self.key = (self.folder / "owner_key.txt").read_text(encoding="utf-8").strip()
        except OSError:
            self.key = ""

    def owner_key(self) -> str:
        """Ключ владельца; создаётся при первом обращении."""
        with self.lock:
            if not self.key:
                self.key = secrets.token_urlsafe(18)
                self.folder.mkdir(parents=True, exist_ok=True)
                (self.folder / "owner_key.txt").write_text(self.key + "\n", encoding="utf-8")
            return self.key

    def _save(self):
        self.folder.mkdir(parents=True, exist_ok=True)
        path = self.folder / "portal.json"
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(self.data, ensure_ascii=False, indent=1), encoding="utf-8")
        os.replace(tmp, path)

    # --- чтение -------------------------------------------------------------------------------
    def is_owner(self, key: str) -> bool:
        return bool(key) and bool(self.key) and hmac.compare_digest(str(key).encode(), self.key.encode())

    def view(self, owner: bool) -> dict:
        with self.lock:
            out = {"owner": owner, "items": json.loads(json.dumps(self.data["items"]))}
            if owner:
                out["requests"] = json.loads(json.dumps(self.data["requests"]))
            return out

    def counts(self) -> dict:
        with self.lock:
            last = self.data["requests"][0]["created_at"] if self.data["requests"] else ""
            return {"items": len(self.data["items"]), "requests": len(self.data["requests"]), "last_request": last}

    def scroll_item(self):
        """Карточка свитка, который сейчас пишется (если уже опубликована)."""
        with self.lock:
            sid = self.data.get("scroll_item_id")
            return next((dict(i) for i in self.data["items"] if i["id"] == sid), None) if sid else None

    # --- запись -------------------------------------------------------------------------------
    def save_item(self, raw: dict, now: float = None) -> dict:
        """Опубликовать новое изделие или обновить существующее (по id)."""
        if not isinstance(raw, dict):
            raise PortalError("нужен объект JSON")
        now = now or time.time()
        item = {
            "title": _text(raw, "title", 120, required=True),
            "type": _text(raw, "type", 80, required=True),
            "status": raw.get("status") if raw.get("status") in STATUSES else "magia",
            "klaf_batch_id": _text(raw, "klaf_batch_id", 80),
            "dio_batch_id": _text(raw, "dio_batch_id", 80),
            "magia_summary": _text(raw, "magia_summary", 500),
            "price": _text(raw, "price", 80) or "По запросу",
            "updated_at": time.strftime("%Y-%m-%d", time.localtime(now)),
            # для фильтров покупателя и отметок «что указал софер» — как на общем портале
            "kind": raw.get("kind") if raw.get("kind") in KINDS else "",
            "size": _text(raw, "size", 20), "magiah": _text(raw, "magiah", 80), "checked": 1 if raw.get("checked") else 0,
        }
        photo = raw.get("photo_data") or ""
        if photo:
            if not isinstance(photo, str) or len(photo) > MAX_PHOTO or not _PHOTO.fullmatch(photo):
                raise PortalError("фото: нужна картинка png, jpeg, webp или gif не больше 1 МБ")
        with self.lock:
            rid = raw.get("id") or ""
            old = next((i for i in self.data["items"] if i["id"] == rid), None) if rid else None
            if old is not None:
                item["id"] = old["id"]
                item["photo_data"] = photo if "photo_data" in raw else old.get("photo_data", "")
                self.data["items"][self.data["items"].index(old)] = item
            else:
                if len(self.data["items"]) >= MAX_ITEMS:
                    raise PortalError("слишком много изделий")
                item["id"] = rid if isinstance(rid, str) and _ID.fullmatch(rid) else f"item_{int(now * 1000)}"
                item["photo_data"] = photo
                self.data["items"].insert(0, item)
            if raw.get("source") == "sofer_helper":
                self.data["scroll_item_id"] = item["id"]
            self._save()
            return dict(item)

    def remove_item(self, item_id: str) -> dict:
        """Снять изделие с витрины. Заявки по нему остаются у владельца: это история переписки."""
        with self.lock:
            item = next((i for i in self.data["items"] if i["id"] == item_id), None)
            if item is None:
                raise PortalError("такого изделия на портале нет")
            self.data["items"].remove(item)
            if self.data.get("scroll_item_id") == item_id:
                self.data["scroll_item_id"] = ""
            self._save()
            return {"id": item_id, "title": item["title"]}

    def add_request(self, raw: dict, now: float = None) -> dict:
        """Заявка покупателя на изделие."""
        if not isinstance(raw, dict):
            raise PortalError("нужен объект JSON")
        now = now or time.time()
        with self.lock:
            item = next((i for i in self.data["items"] if i["id"] == raw.get("item_id")), None)
            if item is None:
                raise PortalError("такого изделия на портале нет")
            req = {
                "id": f"req_{int(now * 1000)}", "item_id": item["id"], "item_title": item["title"],
                "buyer_name": _text(raw, "buyer_name", 100, required=True),
                "contact": _text(raw, "contact", 120, required=True),
                "comment": _text(raw, "comment", 1000),
                "kind": "question" if raw.get("kind") == "question" else "order",
                "created_at": time.strftime("%Y-%m-%d %H:%M", time.localtime(now)),
            }
            if req["kind"] == "question" and not req["comment"]:
                raise PortalError("напишите вопрос")
            self.data["requests"].insert(0, req)
            del self.data["requests"][MAX_REQUESTS:]
            self._save()
            return dict(req)
