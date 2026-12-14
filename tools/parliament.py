#!/usr/bin/env python3
"""Идёт ли прямая трансляция на YouTube-канале парламента Армении → data/parliament.json.

Запускается вместе с liveball.yml на серверах GitHub. Смотрит вкладку «Трансляции» канала:
у идущего эфира там значок LIVE. Запасной вариант — страница /live канала.
"""
import json, re, sys, urllib.request
from datetime import datetime, timezone

OUT = sys.argv[1] if len(sys.argv) > 1 else "data/parliament.json"
CH = "https://www.youtube.com/@ParliamentofArmenia"
H = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36",
     "Accept-Language": "hy,ru;q=0.8,en;q=0.6", "Cookie": "SOCS=CAI; CONSENT=YES+1"}


def get(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers=H), timeout=30).read().decode("utf-8", "replace")


def unq(s):
    try:
        return json.loads('"' + s + '"')
    except Exception:
        return s


def from_streams(h):
    # новая разметка YouTube: lockupViewModel со значком THUMBNAIL_OVERLAY_BADGE_STYLE_LIVE
    for part in h.split('"lockupViewModel":{')[1:]:
        part = part[:12000]
        vid = re.search(r'"contentId":"([\w-]{11})"', part)
        if vid and "BADGE_STYLE_LIVE" in part:
            t = re.search(r'"lockupMetadataViewModel":\{"title":\{"content":"((?:[^"\\]|\\.)*)"', part)
            return vid.group(1), unq(t.group(1)) if t else ""
    # старая разметка: videoRenderer со стилем LIVE
    for part in h.split('"videoRenderer":{')[1:]:
        part = part[:12000]
        vid = re.search(r'"videoId":"([\w-]{11})"', part)
        if vid and ('"style":"LIVE"' in part or "BADGE_STYLE_TYPE_LIVE_NOW" in part):
            t = re.search(r'"title":\{"runs":\[\{"text":"((?:[^"\\]|\\.)*)"', part)
            return vid.group(1), unq(t.group(1)) if t else ""
    return None


def from_live(h):
    m = re.search(r'<link rel="canonical" href="https://www\.youtube\.com/watch\?v=([\w-]{11})"', h)
    if m and '"isLiveNow":true' in h:
        t = re.search(r'<meta name="title" content="([^"]*)"', h)
        return m.group(1), (t.group(1) if t else "").replace("&amp;", "&").replace("&quot;", '"')
    return None


def main():
    if len(sys.argv) > 2:  # тест: python3 parliament.py out.json сохранённая_страница.html
        print(from_streams(open(sys.argv[2], encoding="utf-8").read()))
        return
    found, ok = None, False
    for url, fn in ((CH + "/streams", from_streams), (CH + "/live", from_live)):
        try:
            found = fn(get(url)); ok = True
        except Exception as e:
            print("parliament error:", url, e)
        if found:
            break
    if not ok:
        return  # YouTube недоступен — старый файл не трогаем
    out = {"live": True, "id": found[0], "title": found[1]} if found else {"live": False}
    try:
        old = json.load(open(OUT, encoding="utf-8"))
    except Exception:
        old = None
    if old != out:  # пишем только при смене статуса — меньше коммитов
        json.dump(out, open(OUT, "w", encoding="utf-8"), ensure_ascii=False)
    print("parliament:", out, datetime.now(timezone.utc).strftime("%H:%M:%SZ"))


main()
