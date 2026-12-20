#!/usr/bin/env python3
"""
Связь программы софера с общим порталом изделий (Cloudflare Worker, папка portal-worker/).

Каждый софер получает от администратора портала свой ключ и один раз вводит его на экране софера
(карточка «Портал изделий» → «Общий портал»). После этого:
  - «Опубликовать на портале» отправляет карточку свитка на общий портал, а не в портал своей сети;
  - счётчик изделий и заявок на экране софера берётся с общего портала;
  - ссылка «Открыть портал» ведёт на общий портал, где софер видит свои изделия и заявки на них.

Ключ хранится в portal/remote.json рядом с программой и уходит только на адрес общего портала.
Журнал дня, заметки и записи для магиа на портал не передаются — только поля карточки.
"""
from __future__ import annotations

import calendar
import json
import os
import ssl
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

DEFAULT_PORTAL_API = "https://sofer-portal.niflaot.workers.dev"
TIMEOUT = 15


class RemoteError(RuntimeError):
    """Общий портал не ответил или отказал; текст можно показать человеку."""


def _ssl_context():
    try:
        import certifi  # в собранной программе на macOS системных сертификатов может не быть
        return ssl.create_default_context(cafile=certifi.where())
    except ImportError:
        return ssl.create_default_context()


class RemotePortal:
    def __init__(self, folder: Path, api: str = DEFAULT_PORTAL_API):
        self.folder = Path(folder)
        self.api = api.rstrip("/")
        self.lock = threading.RLock()
        self.conf = {"key": "", "scroll_item_id": "", "slug": ""}
        self.cache = {"sofer": None, "items": [], "requests": [], "checked": 0.0, "error": ""}
        self._ctx = _ssl_context()
        try:
            d = json.loads((self.folder / "remote.json").read_text(encoding="utf-8"))
            if isinstance(d, dict):
                self.conf.update({k: str(d.get(k, "")) for k in self.conf})
        except (OSError, ValueError):
            pass

    # --- настройки ----------------------------------------------------------------------------
    @property
    def connected(self) -> bool:
        return bool(self.conf["key"])

    def _save(self):
        self.folder.mkdir(parents=True, exist_ok=True)
        path = self.folder / "remote.json"
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(self.conf, ensure_ascii=False, indent=1), encoding="utf-8")
        os.replace(tmp, path)

    def connect(self, key: str) -> dict:
        """Проверить ключ на общем портале и запомнить его."""
        key = (key or "").strip()
        if "key=" in key:                      # вставили целую ссылку-приглашение
            key = urllib.parse.parse_qs(urllib.parse.urlparse(key).query).get("key", [""])[0]
        if not key:
            raise RemoteError("введите ключ софера")
        d = self._call("GET", "/api/portal", key=key)
        if not d.get("owner"):
            raise RemoteError("портал не узнал ключ")
        slug = (d.get("sofer") or {}).get("slug", "")
        with self.lock:
            if slug != self.conf["slug"]:      # другой софер — карточка свитка у него своя
                self.conf["scroll_item_id"] = ""
            self.conf["key"] = key
            self.conf["slug"] = slug
            self._save()
            self._store(d)
        return self.status()

    def disconnect(self):
        with self.lock:
            self.conf["key"] = ""                 # связь со свитком на портале помним до входа другого софера
            self._save()
            self.cache = {"sofer": None, "items": [], "requests": [], "checked": 0.0, "error": ""}

    # --- обмен --------------------------------------------------------------------------------
    def _call(self, method: str, path: str, body: dict = None, key: str = None) -> dict:
        data = json.dumps(body, ensure_ascii=False).encode() if body is not None else None
        req = urllib.request.Request(self.api + path, data=data, method=method, headers={
            "Authorization": f"Bearer {key if key is not None else self.conf['key']}",
            "Content-Type": "application/json", "User-Agent": "sofer-helper",
        })
        try:
            with urllib.request.urlopen(req, timeout=TIMEOUT, context=self._ctx) as r:
                return json.loads(r.read())
        except urllib.error.HTTPError as e:
            try:
                reason = json.loads(e.read()).get("reason", "")
            except ValueError:
                reason = ""
            raise RemoteError(reason or f"общий портал ответил {e.code}") from None
        except (urllib.error.URLError, TimeoutError, OSError) as e:
            raise RemoteError(f"нет связи с общим порталом ({getattr(e, 'reason', e)})") from None
        except ValueError:
            raise RemoteError("общий портал ответил непонятно") from None

    def _store(self, d: dict):
        self.cache.update(sofer=d.get("sofer"), items=d.get("items") or [], requests=d.get("requests") or [],
                          checked=time.time(), error="")

    def refresh(self) -> None:
        """Обновить счётчики с общего портала (вызывается из фонового потока)."""
        if not self.connected:
            return
        try:
            d = self._call("GET", "/api/portal")
            with self.lock:
                self._store(d)
        except RemoteError as e:
            with self.lock:
                self.cache["error"] = str(e)
                self.cache["checked"] = time.time()

    def publish(self, card: dict) -> dict:
        """Опубликовать или обновить карточку свитка на общем портале."""
        body = {k: v for k, v in card.items() if k != "source"}
        body["id"] = self.conf["scroll_item_id"] or ""
        item = self._call("POST", "/api/portal/items", body)
        with self.lock:
            self.conf["scroll_item_id"] = item.get("id", "")
            self._save()
        self.refresh()
        return item

    # --- для экрана софера --------------------------------------------------------------------
    def scroll_item(self):
        with self.lock:
            sid = self.conf["scroll_item_id"]
            return next((dict(i) for i in self.cache["items"] if i.get("id") == sid), None) if sid else None

    def counts(self) -> dict:
        with self.lock:
            reqs = self.cache["requests"]
            last = reqs[0]["created_at"] if reqs else ""
            if last.endswith("Z"):
                try:
                    t = calendar.timegm(time.strptime(last[:19], "%Y-%m-%dT%H:%M:%S"))
                    last = time.strftime("%Y-%m-%d %H:%M", time.localtime(t))
                except ValueError:
                    pass
            return {"items": len(self.cache["items"]), "requests": len(reqs), "last_request": last,
                    "remote": True, "error": self.cache["error"]}

    def status(self) -> dict:
        with self.lock:
            s = self.cache["sofer"] or {}
            link = ""
            if s.get("page") and self.conf["key"]:
                u = urllib.parse.urlparse(s["page"])
                link = urllib.parse.urlunparse(u._replace(query=urllib.parse.urlencode({"key": self.conf["key"]})))
            return {"connected": self.connected, "api": self.api, "name": s.get("name", ""), "slug": s.get("slug", ""),
                    "page": s.get("page", ""), "owner_link": link, "error": self.cache["error"]}
