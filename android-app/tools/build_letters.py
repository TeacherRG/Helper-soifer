#!/usr/bin/env python3
"""«Буква дня» — сборка данных из блога «פורום לנושאי סת"ם» (hebrewstam.blogspot.com), с разрешения автора.

Берутся записи, отмеченные ровно одной буквой (метки блога: אל"ף … תי"ו, с конечными формами), с фото.
Они распределяются по учебным дням года (без Шабата и праздников) по порядку от א до ת: каждой букве —
доля дней по числу её записей в блоге, но не меньше MIN_PER_LETTER. Внутри буквы записи берутся равномерно
по годам блога. Текст псака хранится в приложении (работает без интернета), фото — ссылкой на blogger,
у каждой записи — ссылка на оригинал.

Запуск:  python3 tools/build_letters.py [--days 303] [--cache DIR]
Результат: www/data/letters.json
"""
import argparse, html, json, re, sys, time, urllib.request
from pathlib import Path

BLOG = 'https://hebrewstam.blogspot.com'
LETTERS = [  # метка блога → буква
    ('אל"ף', 'א'), ('בי"ת', 'ב'), ('גימ"ל', 'ג'), ('דלי"ת', 'ד'), ('ה"א', 'ה'), ('וי"ו', 'ו'), ('זיי"ן', 'ז'),
    ('חי"ת', 'ח'), ('טי"ת', 'ט'), ('יו"ד', 'י'), ('כ"ף כפופה', 'כ'), ('כ"ף פשוטה', 'ך'), ('למ"ד', 'ל'),
    ('מ"ם פתוחה', 'מ'), ('מ"ם סתומה', 'ם'), ('נו"ן כפופה', 'נ'), ('נו"ן פשוטה', 'ן'), ('סמ"ך', 'ס'),
    ('עיי"ן', 'ע'), ('פ"א כפופה', 'פ'), ('פ"א פשוטה', 'ף'), ('צד"י כפופה', 'צ'), ('צד"י פשוטה', 'ץ'),
    ('קו"ף', 'ק'), ('רי"ש', 'ר'), ('שי"ן', 'ש'), ('תי"ו', 'ת'),
]
LABELS = {lab for lab, _ in LETTERS}
MIN_PER_LETTER = 6
MIN_TEXT, MAX_TEXT = 40, 1400


def get(url, cache, name):
    p = cache / name if cache else None
    if p and p.exists():
        return p.read_text(encoding='utf-8')
    req = urllib.request.Request(url, headers={'User-Agent': 'sofer-day-builder'})
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                text = r.read().decode('utf-8')
            break
        except Exception as e:  # сеть — несколько попыток
            if attempt == 3:
                raise
            time.sleep(2 * (attempt + 1))
    if p:
        p.write_text(text, encoding='utf-8')
    time.sleep(0.3)  # бережно к блогу
    return text


def summaries(cache):
    posts = {}
    start = 1
    while True:
        j = json.loads(get(f'{BLOG}/feeds/posts/summary?alt=json&max-results=150&start-index={start}', cache, f's_{start}.json'))
        entries = j['feed'].get('entry', [])
        if not entries:
            break
        for e in entries:
            posts[e['id']['$t']] = {
                'title': e['title']['$t'], 'date': e['published']['$t'][:10],
                'labels': [c['term'] for c in e.get('category', [])], 'img': 'media$thumbnail' in e,
                'link': next((l['href'] for l in e['link'] if l['rel'] == 'alternate'), ''),
            }
        start += 150
    return posts


def parse_post(page):
    m = re.search(r"<div class='post-body entry-content'[^>]*>(.*?)<div class='post-footer'", page, re.S)
    if not m:
        return None
    body = m.group(1)
    big = re.findall(r'<a[^>]+href="(https://blogger\.googleusercontent\.com/[^"]+)"[^>]*>\s*<img', body)
    small = re.findall(r'<img[^>]+src="(https://blogger\.googleusercontent\.com/[^"]+)"', body)
    imgs = []
    for u in big or small:
        u = re.sub(r'/s\d+(-[a-z0-9-]+)?/', '/s800/', u)
        if u not in imgs:
            imgs.append(u)
    text = re.sub(r'<br\s*/?>|</div>|</p>|</li>', '\n', body)
    text = html.unescape(re.sub(r'<[^>]+>', '', text)).replace('\xa0', ' ')
    paras = [re.sub(r'\s+', ' ', x).strip() for x in text.split('\n')]
    paras = [x for x in paras if x]
    return {'imgs': imgs, 'text': paras}


def quotas(counts, days):
    total = sum(counts.values())
    q = {k: max(MIN_PER_LETTER, days * v / total) for k, v in counts.items()}
    scale = (days - MIN_PER_LETTER * len(q)) / sum(max(0, x - MIN_PER_LETTER) for x in q.values())
    exact = {k: MIN_PER_LETTER + max(0, x - MIN_PER_LETTER) * scale for k, x in q.items()}
    out = {k: int(v) for k, v in exact.items()}
    rest = days - sum(out.values())
    for k in sorted(exact, key=lambda k: exact[k] - out[k], reverse=True)[:rest]:
        out[k] += 1
    return out


def spread(items, n):
    """n элементов, равномерно по списку (порядок сохраняется)"""
    if n >= len(items):
        return list(items)
    return [items[round(i * (len(items) - 1) / max(1, n - 1))] for i in range(n)]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--days', type=int, default=303)
    ap.add_argument('--cache', type=Path)
    ap.add_argument('--out', type=Path, default=Path(__file__).resolve().parent.parent / 'www' / 'data' / 'letters.json')
    a = ap.parse_args()
    if a.cache:
        a.cache.mkdir(parents=True, exist_ok=True)
    posts = summaries(a.cache)
    by = {lab: [] for lab, _ in LETTERS}
    for pid, p in posts.items():
        labs = [x for x in p['labels'] if x in LABELS]
        if len(labs) == 1 and p['img']:
            by[labs[0]].append((pid, p))
    for lab in by:
        by[lab].sort(key=lambda x: x[1]['date'])
    q = quotas({lab: len(v) for lab, v in by.items()}, a.days)
    days = []
    for lab, glyph in LETTERS:
        want = q[lab]
        cands = by[lab]
        # равномерно по годам; если запись не подходит — следующая по порядку
        picked = []
        idx = [cands.index(x) for x in spread(cands, min(len(cands), want * 2))]
        tried = set()
        for i in idx + list(range(len(cands))):
            if len(picked) >= want:
                break
            if i in tried:
                continue
            tried.add(i)
            pid, p = cands[i]
            num = pid.rsplit('-', 1)[-1]
            page = get(p['link'], a.cache, f'p_{num}.html')
            post = parse_post(page)
            if not post or not post['imgs']:
                continue
            n = sum(len(x) for x in post['text'])
            if not (MIN_TEXT <= n <= MAX_TEXT) or any('לפתוח את הפורום' in x for x in post['text']):
                continue  # слишком коротко или длинно; вступительная запись форума
            picked.append({'letter': glyph, 'label': lab, 'title': p['title'], 'date': p['date'], 'link': p['link'],
                           'imgs': post['imgs'][:4], 'text': post['text']})
        picked.sort(key=lambda x: x['date'])
        print(f'{glyph} {lab}: {len(picked)}/{want} (в блоге {len(cands)})', file=sys.stderr)
        days.extend(picked)
    data = {
        'source': {'name': 'פורום לנושאי סת"ם', 'url': BLOG + '/', 'note': 'с разрешения автора блога'},
        'start': '2026-12-28', 'count': len(days), 'days': days,
    }
    a.out.parent.mkdir(parents=True, exist_ok=True)
    a.out.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    print(f'{a.out}: {len(days)} дней, {a.out.stat().st_size // 1024} КБ', file=sys.stderr)


if __name__ == '__main__':
    main()
