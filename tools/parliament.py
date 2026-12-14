#!/usr/bin/env python3
"""Идёт ли прямая трансляция на YouTube-канале парламента Армении → data/parliament.json.

Запускается вместе с liveball.yml на серверах GitHub: оттуда YouTube стабильно отдаёт
страницу /live (из Cloudflare рядом с Арменией он отдаёт её без пометки эфира).
"""
import json, re, sys, urllib.request
from datetime import datetime, timezone

OUT = sys.argv[1] if len(sys.argv) > 1 else "data/parliament.json"
H = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36",
     "Accept-Language": "hy,ru;q=0.8,en;q=0.6", "Cookie": "SOCS=CAI; CONSENT=YES+1"}

out = {"live": False}
try:
    h = urllib.request.urlopen(urllib.request.Request("https://www.youtube.com/@ParliamentofArmenia/live", headers=H), timeout=30).read().decode("utf-8", "replace")
    m = re.search(r'<link rel="canonical" href="https://www\.youtube\.com/watch\?v=([\w-]{11})"', h)
    if m and '"isLiveNow":true' in h:
        t = re.search(r'<meta name="title" content="([^"]*)"', h)
        out = {"live": True, "id": m.group(1), "title": (t.group(1) if t else "").replace("&amp;", "&").replace("&quot;", '"')}
except Exception as e:
    print("parliament error:", e)
    sys.exit(0)  # при ошибке старый файл не трогаем
out["checked"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
old = {}
try:
    old = json.load(open(OUT, encoding="utf-8"))
except Exception:
    pass
# Время проверки меняется каждый раз; пишем файл, только если изменился сам статус — меньше коммитов.
if {k: v for k, v in old.items() if k != "checked"} != {k: v for k, v in out.items() if k != "checked"}:
    json.dump(out, open(OUT, "w", encoding="utf-8"), ensure_ascii=False)
print("parliament:", out)
