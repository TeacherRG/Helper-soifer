#!/usr/bin/env python3
"""
Администратор общего портала: выдаёт соферам ключи (приглашения), отключает и включает их.

    python portal_admin.py list                        # соферы, их изделия и заявки
    python portal_admin.py add ivan-petrov "Иван Петров"   # новый софер → ключ и ссылка-приглашение
    python portal_admin.py rekey ivan-petrov           # новый ключ (старый перестаёт работать)
    python portal_admin.py disable ivan-petrov         # отключить (его изделия скрыты, ключ не действует)
    python portal_admin.py enable ivan-petrov
    python portal_admin.py applications                # заявки соферов на регистрацию
    python portal_admin.py approve 3 ivan-petrov       # одобрить заявку № 3 → ключ и ссылка-приглашение
    python portal_admin.py approve 3 ivan-petrov "Иван Петров"   # то же, с другим именем для покупателей
    python portal_admin.py approve 3 ivan-petrov --beyond-free   # когда бесплатные места заняты: портал иначе откажет
    python portal_admin.py reject 3                    # отклонить заявку

Ключ администратора берётся из переменной PORTAL_ADMIN_KEY, иначе спрашивается при запуске.
Это тот же ключ, что в секрете репозитория PORTAL_ADMIN_KEY (см. README, «Общий портал»).
Ключ софера показывается один раз: передайте его соферу лично. Потерян — выдайте новый командой rekey.
"""
import argparse
import getpass
import json
import os
import sys
import urllib.error
import urllib.request

from portal_remote import DEFAULT_PORTAL_API, _ssl_context


def call(api, admin_key, method, path, body=None):
    data = json.dumps(body, ensure_ascii=False).encode() if body is not None else None
    req = urllib.request.Request(api.rstrip("/") + path, data=data, method=method, headers={
        "Authorization": f"Bearer {admin_key}", "Content-Type": "application/json", "User-Agent": "sofer-helper-admin"})
    try:
        with urllib.request.urlopen(req, timeout=20, context=_ssl_context()) as r:
            return json.loads(r.read())
    except urllib.error.HTTPError as e:
        try:
            reason = json.loads(e.read()).get("reason", "")
        except ValueError:
            reason = ""
        sys.exit(f"портал отказал: {reason or e.code}")
    except (urllib.error.URLError, OSError) as e:
        sys.exit(f"нет связи с порталом {api}: {getattr(e, 'reason', e)}")


def show_invite(d):
    print(f"\nсофер:   {d['name']} ({d['slug']})")
    print(f"ключ:    {d['key']}")
    print(f"ссылка для входа софера на портал: {d['owner_link']}")
    print(f"страница софера для покупателей:   {d['sofer_page']}")
    if d.get("free") is False:
        print("зарегистрирован сверх бесплатных мест")
    print("\nКлюч показывается один раз. Софер вставляет ключ или ссылку в программе:\n"
          "экран софера → «Портал изделий» → «Общий портал соферов» → «Подключить».")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--api", default=os.environ.get("PORTAL_API", DEFAULT_PORTAL_API), help="адрес общего портала")
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("list")
    a = sub.add_parser("add")
    a.add_argument("slug", help="латиница, цифры и дефис: часть адреса страницы софера")
    a.add_argument("name", help="имя, которое видят покупатели")
    a.add_argument("--beyond-free", action="store_true", help="зарегистрировать, когда бесплатные места уже заняты")
    for c in ("rekey", "disable", "enable", "verify", "unverify"):
        sub.add_parser(c).add_argument("slug")
    sub.add_parser("applications")
    a = sub.add_parser("approve")
    a.add_argument("id", type=int, help="номер заявки из команды applications")
    a.add_argument("slug", help="латиница, цифры и дефис: часть адреса страницы софера")
    a.add_argument("name", nargs="?", default="", help="имя для покупателей; по умолчанию — из заявки")
    a.add_argument("--beyond-free", action="store_true", help="одобрить, когда бесплатные места уже заняты")
    sub.add_parser("reject").add_argument("id", type=int)
    args = ap.parse_args()

    admin_key = os.environ.get("PORTAL_ADMIN_KEY") or getpass.getpass("ключ администратора портала: ")
    beyond = {"beyond_free": True} if getattr(args, "beyond_free", False) else {}
    if args.cmd == "list":
        rows = call(args.api, admin_key, "GET", "/api/admin/sofers")["sofers"]
        if not rows:
            print("соферов пока нет: добавьте командой add")
        for r in rows:
            print(f"{r['slug']:<24} {r['name']:<28} {'вкл ' if r['active'] else 'ОТКЛ'}  "
                  f"изделий {r['items']:>3}  заявок {r['requests']:>4}  с {r['created_at'][:10]}"
                  + ("  ✓ профиль подтверждён" if r.get("verified") else ""))
    elif args.cmd == "add":
        show_invite(call(args.api, admin_key, "POST", "/api/admin/sofers", dict({"slug": args.slug, "name": args.name}, **beyond)))
    elif args.cmd == "applications":
        d = call(args.api, admin_key, "GET", "/api/admin/applications")
        p = d.get("places") or {}
        print(f"бесплатных мест осталось: {p.get('left', '?')} из {p.get('total', '?')}")
        names = {"new": "НОВАЯ", "approved": "одобрена", "rejected": "отклонена"}
        for r in d["applications"] or []:
            print(f"№ {r['id']:<4} {names.get(r['status'], r['status']):<10} {r['created_at'][:10]}  {r['name']} · {r['contact']}"
                  + (f" → {r['slug']}" if r["slug"] else "") + (f"\n       {r['about']}" if r["about"] else ""))
        if not d["applications"]:
            print("заявок пока нет")
    elif args.cmd == "approve":
        show_invite(call(args.api, admin_key, "POST", f"/api/admin/applications/{args.id}/approve", dict({"slug": args.slug, "name": args.name}, **beyond)))
    elif args.cmd == "reject":
        call(args.api, admin_key, "POST", f"/api/admin/applications/{args.id}/reject", {})
        print(f"заявка № {args.id} отклонена")
    elif args.cmd in ("verify", "unverify"):
        d = call(args.api, admin_key, "POST", f"/api/admin/sofers/{args.slug}/verified", {"verified": args.cmd == "verify"})
        print(f"{d['slug']}: профиль {'подтверждён' if d['verified'] else 'не подтверждён'}")
    elif args.cmd == "rekey":
        show_invite(call(args.api, admin_key, "POST", f"/api/admin/sofers/{args.slug}/key"))
    else:
        d = call(args.api, admin_key, "POST", f"/api/admin/sofers/{args.slug}/active", {"active": args.cmd == "enable"})
        print(f"{d['slug']}: {'включён' if d['active'] else 'отключён'}")


if __name__ == "__main__":
    main()
