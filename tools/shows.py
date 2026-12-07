#!/usr/bin/env python3
"""Собирает плитки «сериал → сезоны → серии» для Media Station X.
Сезоны и ссылки — seasonvar (поиск), список вышедших серий — TVmaze (открытое API)."""
import json, re, sys, time, urllib.parse, urllib.request
from datetime import date

BASE = "https://vitodotcom-create.github.io/msx/data/"
BACK = {"title": "← Назад", "titleFooter": "к предыдущему экрану", "icon": "arrow-back", "color": "msx-gray", "action": "back"}
SV = "https://seasonvar.ru/"
UA = {"User-Agent": "Mozilla/5.0 (SMART-TV; Linux) AppleWebKit/537.36 Chrome/112 Safari/537.36"}
OUT = sys.argv[1] if len(sys.argv) > 1 else "data"

def get(url):
    for i in range(3):
        try:
            return urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=30).read().decode("utf-8", "replace")
        except Exception as e:
            err = e; time.sleep(2)
    raise err

def seasons_sv(show):
    raw = get(SV + "autocomplete.php?query=" + urllib.parse.quote(show["query"]))
    raw = raw[raw.find("{"):raw.rfind("}") + 1]
    d = json.loads(raw)
    res = {}
    for label, url, sid in zip(d["suggestions"]["valu"], d["data"], d["id"]):
        if not re.search(show["match"], label):
            continue
        m = re.search(r"\((\d+) сезон\)", label)
        n = int(m.group(1)) if m else 1
        res.setdefault(n, {"url": SV + url, "id": sid})
    return res

def episodes_tvmaze(show):
    if not show.get("tvmaze"):
        return {}
    found = json.loads(get("https://api.tvmaze.com/search/shows?q=" + urllib.parse.quote(show["tvmaze"])))
    pick = None
    for f in found:
        s = f["show"]
        if show.get("tvmaze_year") and not (s.get("premiered") or "").startswith(show["tvmaze_year"]):
            continue
        pick = s; break
    if not pick:
        return {}
    eps = json.loads(get(f"https://api.tvmaze.com/shows/{pick['id']}/episodes"))
    today = date.today().isoformat()
    res = {}
    for e in eps:
        if e.get("number") and e.get("airdate") and e["airdate"] <= today:
            res.setdefault(e["season"], []).append(e)
    return res

def dump(name, data):
    with open(f"{OUT}/{name}", "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)

def main():
    shows = json.load(open("tools/shows.json", encoding="utf-8"))
    series_items = []
    for sh in shows:
        try:
            sv = seasons_sv(sh)
        except Exception as e:
            print(sh["slug"], "seasonvar error", e); sv = {}
        try:
            tm = episodes_tvmaze(sh)
        except Exception as e:
            print(sh["slug"], "tvmaze error", e); tm = {}
        last = max(sv) if sv else None
        poster = f"https://cdn.svstat.net/oblojka/{sv[last]['id']}.jpg" if last else None
        season_items = []
        for n in sorted(sv):
            s = sv[n]
            eps = tm.get(n, [])
            item = {"title": f"{n} сезон", "image": f"https://cdn.svstat.net/oblojka/{s['id']}.jpg", "imageFiller": "cover"}
            if eps:
                ep_items = [{"title": f"Серия {e['number']}", "titleFooter": e["airdate"][8:10] + "." + e["airdate"][5:7] + "." + e["airdate"][:4],
                             "action": f"link:{s['url']}#rewind={e['number'] - 1}_seriya"} for e in eps]
                ep_items.append({"title": "Весь сезон", "titleFooter": "страница на seasonvar", "color": "msx-glass", "action": "link:" + s["url"]})
                dump(f"show-{sh['slug']}-s{n}.json", {"type": "list", "headline": f"{sh['title']} · {n} сезон",
                     "template": {"type": "separate", "layout": "0,0,2,2", "color": "msx-blue"}, "items": [BACK] + ep_items})
                item["titleFooter"] = f"{len(eps)} серий"
                item["action"] = f"content:{BASE}show-{sh['slug']}-s{n}.json"
            else:
                item["titleFooter"] = "открыть на seasonvar"
                item["action"] = "link:" + s["url"]
            season_items.append(item)
        if season_items:
            dump(f"show-{sh['slug']}.json", {"type": "list", "headline": sh["title"],
                 "template": {"type": "separate", "layout": "0,0,2,4", "color": "msx-glass"}, "items": [BACK] + season_items})
            action = f"content:{BASE}show-{sh['slug']}.json"
        else:
            action = "link:" + SV
        series_items.append({"title": sh["title"], "titleFooter": sh["footer"], "image": poster, "action": action})
        print(sh["slug"], "seasons", sorted(sv), "tvmaze seasons", sorted(tm))
    dump("series.json", {"type": "list", "headline": "Мои сериалы",
         "template": {"type": "separate", "layout": "0,0,3,5", "imageFiller": "cover", "color": "msx-glass"}, "items": series_items})

main()
