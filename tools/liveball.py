#!/usr/bin/env python3
"""Собирает data/liveball.json (плитки матчей для Media Station X) с главной liveball.sx."""
import html, json, re, sys, urllib.parse, urllib.request
from datetime import datetime, timezone, timedelta

URL = "https://liveball.sx/"
TZ = timezone(timedelta(hours=4))  # Ереван
OUT = sys.argv[1] if len(sys.argv) > 1 else "data/liveball.json"

def get(src=None):
    if src:
        return open(src, encoding="utf-8").read()
    req = urllib.request.Request(URL, headers={"User-Agent": "Mozilla/5.0 (SMART-TV; Linux) AppleWebKit/537.36 Chrome/112 Safari/537.36"})
    return urllib.request.urlopen(req, timeout=30).read().decode("utf-8", "replace")

def text(s):
    return html.unescape(re.sub(r"<[^>]+>", "", s)).strip()

def parse(h):
    items = []
    groups = re.split(r'<div class="lb-card lb-card--clip home-group', h)[1:]
    for g in groups:
        lg = re.search(r'class="home-group__name[^"]*"><a[^>]*>(.*?)</a>', g, re.S)
        league = text(lg.group(1)) if lg else ""
        logo = re.search(r'class="home-group__logo" src="([^"]+)"', g)
        for m in re.finditer(r'<a class="lb-fixture" href="([^"]+)" data-st="(\w+)" data-ts="(\d+)".*?</a>', g, re.S):
            url, st, ts, block = m.group(1), m.group(2), int(m.group(3)), m.group(0)
            home = re.search(r'lb-fixture__home"><span>(.*?)</span>', block, re.S)
            away = re.search(r'lb-fixture__away">.*?<span>(.*?)</span>', block, re.S)
            score = re.search(r'lb-fixture__score[^>]*>(.*?)</span>', block, re.S)
            minute = re.search(r'lb-fixture__time is-live">(.*?)</span>\s*\n', block, re.S)
            if not (home and away) or st in ("ft", "end", "fin"):
                continue
            t = datetime.fromtimestamp(ts, TZ)
            live = st == "live"
            when = ("● LIVE " + (text(minute.group(1)) + " · " if minute else "") + (text(score.group(1)) if score else "")) if live else t.strftime("%d.%m · %H:%M")
            items.append((0 if live else 1, ts, {
                "title": f"{text(home.group(1))} — {text(away.group(1))}",
                "titleHeader": league,
                "titleFooter": when,
                "image": logo.group(1) if logo else None,
                "imageFiller": "smart",
                "color": "msx-red" if live else "msx-glass",
                "action": "link:" + urllib.parse.urljoin(URL, url) + "#player_block",
            }))
    items.sort(key=lambda x: (x[0], x[1]))
    return [i[2] for i in items][:60]

def main():
    src = sys.argv[2] if len(sys.argv) > 2 else None
    items = parse(get(src))
    stamp = datetime.now(TZ).strftime("%H:%M")
    items.insert(0, {"title": "LiveBall", "titleFooter": "Все матчи · обновлено " + stamp,
                     "icon": "sports-soccer", "color": "msx-blue", "action": "link:" + URL})
    data = {"type": "list", "headline": "LiveBall · футбол",
            "template": {"type": "separate", "layout": "0,0,3,2", "color": "msx-glass"}, "items": items}
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
    print(len(items) - 1, "matches")

main()
