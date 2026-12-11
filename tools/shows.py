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

MYSHOWS_LOGIN = "ВиталийМурадян"

def rpc(method, params):
    body = json.dumps({"jsonrpc": "2.0", "method": method, "params": params, "id": 1}).encode()
    req = urllib.request.Request("https://api.myshows.me/v2/rpc/", body, {"Content-Type": "application/json", **UA})
    return json.load(urllib.request.urlopen(req, timeout=30)).get("result")

def myshows_watched():
    """{id показа: сколько серий отмечено} из открытого профиля MyShows."""
    try:
        return {s["show"]["id"]: (s["watchedEpisodes"], s["totalEpisodes"], s["show"], s["watchStatus"])
                for s in rpc("profile.Shows", {"login": MYSHOWS_LOGIN}) or []}
    except Exception as e:
        print("myshows profile error", e); return {}

def myshows_progress(show, watched):
    """Отметки по сериям MyShows без входа не отдаёт, поэтому считаем: N отмеченных = первые N серий по порядку."""
    sid = show.get("myshows")
    if not sid or sid not in watched:
        return None
    try:
        eps = (rpc("shows.GetById", {"showId": sid, "withEpisodes": True}) or {}).get("episodes") or []
    except Exception as e:
        print(show["slug"], "myshows episodes error", e); return None
    now = time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime())
    order = sorted(set((e["seasonNumber"], e["episodeNumber"]) for e in eps
                   if not e.get("isSpecial") and (e.get("episodeNumber") or 0) > 0 and (e.get("seasonNumber") or 0) > 0
                   and (e.get("airDateUTC") or e.get("airDate") or "") <= now))
    w, total = watched[sid][:2]
    print(show["slug"], "myshows watched", w, "of", total, "episodes listed", len(eps), "aired", len(order))
    if not order:
        return None
    n = min(w, len(order))
    by_season = {}
    for e in sorted(eps, key=lambda e: (e["seasonNumber"], e["episodeNumber"])):
        if (e["seasonNumber"], e["episodeNumber"]) in order and not any(x["number"] == e["episodeNumber"] for x in by_season.get(e["seasonNumber"], [])):
            by_season.setdefault(e["seasonNumber"], []).append({"number": e["episodeNumber"], "airdate": (e.get("airDate") or "")[:10] or "0000-00-00"})
    return {"eps": by_season, "seen": set(order[:n]), "next": order[n] if n < len(order) else None, "left": max(total - w, len(order) - n)}

def norm(t):
    return re.sub(r"[^a-z0-9а-яё]", "", (t or "").lower())

def load_links(shows, path="links.txt"):
    """links.txt: прямые ссылки на серии. Name.S04E05 в имени файла → {slug: {"4x5": url}}."""
    try:
        lines = open(path, encoding="utf-8").read().splitlines()
    except FileNotFoundError:
        return {}
    keys = {}
    for sh in shows:
        for k in (sh.get("alt"), sh.get("tvmaze"), sh.get("title"), sh["slug"]):
            if norm(k):
                keys.setdefault(norm(k), sh["slug"])
    res = {}
    for ln in lines:
        ln = ln.strip()
        if not ln.startswith("http"):
            continue
        m = re.search(r"/(?:[0-9a-z]{1,3}_)?([^/]+?)[. _-]S(\d{1,2})E(\d{1,3})\b", ln, re.I)
        slug = m and keys.get(norm(m.group(1)))
        if not slug:
            print("link: show not found", ln); continue
        res.setdefault(slug, {})[f"{int(m.group(2))}x{int(m.group(3))}"] = ln
    for slug, v in res.items():
        print(slug, "links", len(v))
    return res

def dump(name, data):
    with open(f"{OUT}/{name}", "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)

def main():
    shows = json.load(open("tools/shows.json", encoding="utf-8"))
    series_items = []
    watched = myshows_watched()
    manual = {s.get("myshows") for s in shows}
    for sid, (w, total, show, status) in watched.items():
        if status == "watching" and total > w and sid not in manual:
            shows.append({"slug": f"ms{sid}", "title": show["title"].strip(), "footer": "", "query": show["title"].strip(),
                          "match": "^" + re.escape(show["title"].strip()) + r"( /| \(|$)", "myshows": sid,
                          "alt": show.get("titleOriginal"), "auto": True})
    videos = load_links(shows)
    for sh in shows:
        pr = myshows_progress(sh, watched)
        if pr and not pr["next"]:
            print(sh["slug"], "all watched, hidden"); continue
        if sh.get("auto") and not pr:
            continue
        try:
            sv = seasons_sv(sh)
            if not sv and sh.get("alt"):
                sv = seasons_sv({"query": sh["alt"], "match": re.escape("/ " + sh["alt"])})
        except Exception as e:
            print(sh["slug"], "seasonvar error", e); sv = {}
        if sh.get("auto") and not sv:
            print(sh["slug"], sh["title"], "not found on seasonvar, skipped"); continue
        try:
            tm = episodes_tvmaze(sh)
        except Exception as e:
            print(sh["slug"], "tvmaze error", e); tm = {}
        if not tm and pr:
            tm = pr["eps"]
        last = max(sv) if sv else None
        poster = f"https://cdn.svstat.net/oblojka/{sv[last]['id']}.jpg" if last else None
        season_items = []
        for n in sorted(sv):
            s = sv[n]
            eps = tm.get(n, [])
            item = {"title": f"{n} сезон", "image": f"https://cdn.svstat.net/oblojka/{s['id']}.jpg", "imageFiller": "cover"}
            if eps:
                ep_items = []
                for e in eps:
                    it = {"title": f"Серия {e['number']}", "titleFooter": e["airdate"][8:10] + "." + e["airdate"][5:7] + "." + e["airdate"][:4],
                          "action": f"link:{s['url']}#rewind={e['number']}_seriya_na_0_minute_1_sekunde"}
                    vid = videos.get(sh["slug"], {}).get(f"{n}x{e['number']}")
                    if vid:
                        it["action"] = "video:" + vid
                    if pr and (n, e["number"]) in pr["seen"]:
                        it.update(title=f"✓ Серия {e['number']}", titleFooter="просмотрено", color="msx-gray")
                    elif pr and pr["next"] == (n, e["number"]):
                        it.update(title=f"▶ Серия {e['number']}", titleFooter="Следующая", color="msx-green")
                    ep_items.append(it)
                ep_items.append({"title": "Весь сезон", "titleFooter": "страница на seasonvar", "color": "msx-glass", "action": "link:" + s["url"]})
                dump(f"show-{sh['slug']}-s{n}.json", {"type": "list", "headline": f"{sh['title']} · {n} сезон",
                     "template": {"type": "separate", "layout": "0,0,2,2", "color": "msx-blue"}, "items": [BACK] + ep_items})
                item["titleFooter"] = f"{len(eps)} серий"
                if pr:
                    left = sum(1 for e in eps if (n, e["number"]) not in pr["seen"])
                    item["titleFooter"] = "✓ просмотрен" if not left else f"осталось {left} из {len(eps)}"
                    if not left:
                        item["color"] = "msx-gray"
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
        item = {"title": sh["title"], "titleFooter": sh["footer"], "image": poster, "action": action}
        if pr and pr["next"]:
            item["titleFooter"] = f"Осталось {pr['left']} · след. {pr['next'][0]}×{pr['next'][1]}"
            item["color"] = "msx-green"
        elif pr:
            item["titleFooter"] = "Всё просмотрено · ждём новые"
            item["color"] = "msx-gray"
        series_items.append(item)
        print(sh["slug"], "seasons", sorted(sv), "tvmaze seasons", sorted(tm))
    rank = {"msx-green": 0, None: 1, "msx-gray": 2}
    series_items.sort(key=lambda i: rank.get(i.get("color"), 1))
    dump("series.json", {"type": "list", "headline": "Мои сериалы",
         "template": {"type": "separate", "layout": "0,0,3,5", "imageFiller": "cover", "color": "msx-glass"}, "items": series_items})

main()
