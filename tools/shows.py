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

ALIASES = "tools/aliases.json"

def parse_link(ln):
    """Имя файла → (название, сезон, серия, дата файла или ''). Понимает S02E03, s2.ep03, S05.E01, Name.e07, 05..Name..2022, Name.05.seriya."""
    f = urllib.parse.unquote(ln.rsplit("/", 1)[-1])
    f = re.sub(r"^[0-9a-z]{1,3}_", "", f, flags=re.I)
    d = re.search(r"\.(\d{2})\.(\d{2})\.(\d{2})\.\w+$", f)
    day = f"20{d.group(3)}-{d.group(2)}-{d.group(1)}" if d else ""
    for rx, order in ((r"^(.+?)[. _-]+S(\d{1,2})[. _-]*EP?(\d{1,3})(?!\d)", "nse"),
                      (r"^(.+?)[. _-]+E(\d{1,3})(?!\d)", "ne"),
                      (r"^(\d{1,3})[. _-]+(.+?)[. _-]+(?:(?:19|20)\d\d|HDTV|WEB|\d{3,4}p)", "en"),
                      (r"^(.+?)[. _-]+(\d{1,3})[. _-]+seriya", "ne")):
        m = re.search(rx, f, re.I)
        if not m:
            continue
        g = m.groups()
        if order == "nse":
            return g[0], int(g[1]), int(g[2]), day
        if order == "ne":
            return g[0], 1, int(g[1]), day
        return g[1], 1, int(g[0]), day
    return None

def load_links(shows, path="links.txt"):
    """links.txt: прямые ссылки на серии → {slug: {(сезон, серия): (url, дата)}}.
    Сериал узнаётся по названию из имени файла; свои варианты названий — в tools/aliases.json."""
    try:
        lines = open(path, encoding="utf-8").read().splitlines()
    except FileNotFoundError:
        return {}
    try:
        aliases = json.load(open(ALIASES, encoding="utf-8"))
    except FileNotFoundError:
        aliases = {}
    keys = {}
    for sh in shows:
        for k in [sh.get("alt"), sh.get("tvmaze"), sh.get("title"), sh["slug"]] + aliases.get(sh["slug"], []):
            if norm(k):
                keys.setdefault(norm(k), sh["slug"])
    res, missing = {}, {}
    for ln in lines:
        ln = ln.strip()
        t = re.match(r"^\[(\S+) (\d+)x(\d+)\]\s+(https?://\S+)", ln)
        if t:  # [slug 1x3] url — метка от scripts/seasonvar_updater.py
            # самая свежая ссылка главнее; временная (temp-cdn) не заменяет постоянную
            d, k, u = res.setdefault(t.group(1), {}), (int(t.group(2)), int(t.group(3))), t.group(4)
            if k not in d or "temp-cdn" not in u or "temp-cdn" in d[k][0]:
                d[k] = (u, "")
            continue
        if not ln.startswith("http"):
            continue
        p = parse_link(ln)
        slug = p and keys.get(norm(p[0]))
        if not slug:
            name = p[0] if p else ln.rsplit("/", 1)[-1]
            missing[name] = missing.get(name, 0) + 1; continue
        res.setdefault(slug, {}).setdefault((p[1], p[2]), (ln, p[3]))
    for name, n in sorted(missing.items()):
        print("link: no tile for", repr(name), n, "lines")
    for slug, v in res.items():
        print(slug, "links", len(v))
    return res

def ep_footer(airdate):
    return airdate[8:10] + "." + airdate[5:7] + "." + airdate[:4] if airdate and airdate[:4] != "0000" else "по ссылке"

def dump(name, data):
    with open(f"{OUT}/{name}", "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)

def eps_myshows(sid):
    """{сезон: [{number, airdate}]} — вышедшие серии показа по MyShows."""
    try:
        eps = (rpc("shows.GetById", {"showId": sid, "withEpisodes": True}) or {}).get("episodes") or []
    except Exception as e:
        print("watched", sid, "myshows episodes error", e); return {}
    now = time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime())
    res = {}
    for e in sorted(eps, key=lambda e: (e.get("seasonNumber") or 0, e.get("episodeNumber") or 0)):
        n, k = e.get("seasonNumber") or 0, e.get("episodeNumber") or 0
        if e.get("isSpecial") or n <= 0 or k <= 0 or (e.get("airDateUTC") or e.get("airDate") or "") > now:
            continue
        if not any(x["number"] == k for x in res.get(n, [])):
            res.setdefault(n, []).append({"number": k, "airdate": (e.get("airDate") or "")[:10] or "0000-00-00"})
    return res

# Ручные поправки поиска на seasonvar для сериалов из MyShows (если название там другое)
SV_FIX = {
    84840: {"query": "Гарри Поттер и философский камень", "match": "философский камень"},  # HBO, сезон 1 на seasonvar
}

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
            shows[-1].update(SV_FIX.get(sid, {}))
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
        mine = videos.get(sh["slug"], {})
        season_items = []
        for n in sorted(set(sv) | {k[0] for k in mine}):
            s = sv.get(n)
            eps = list(tm.get(n, []))
            have = {e["number"] for e in eps}
            eps += [{"number": e, "airdate": d} for (sn, e), (_, d) in mine.items() if sn == n and e not in have]
            eps.sort(key=lambda e: e["number"])
            if not s and not eps:
                continue
            item = {"title": f"{n} сезон", "image": f"https://cdn.svstat.net/oblojka/{s['id']}.jpg" if s else poster, "imageFiller": "cover"}
            if eps:
                ep_items = []
                for e in eps:
                    it = {"title": f"Серия {e['number']}", "titleFooter": ep_footer(e.get("airdate"))}
                    if s:
                        it["action"] = f"link:{s['url']}#rewind={e['number']}_seriya_na_0_minute_1_sekunde"
                    vid = mine.get((n, e["number"]))
                    if vid:
                        it["action"] = "video:" + vid[0]
                    elif not s:
                        continue
                    if pr and (n, e["number"]) in pr["seen"]:
                        it.update(title=f"✓ Серия {e['number']}", titleFooter="просмотрено", color="msx-gray")
                    elif pr and pr["next"] == (n, e["number"]):
                        it.update(title=f"▶ Серия {e['number']}", titleFooter="Следующая", color="msx-green")
                    ep_items.append(it)
                if s:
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
    # Просмотренные полностью (по отметкам MyShows) — отдельный список для папки «Сериалы».
    # Как у текущих сериалов: плитка → сезоны → страница сезона на seasonvar.
    done = []
    for sid, (w, total, show, status) in watched.items():
        if not (total and w >= total):
            continue
        title = (show.get("title") or show.get("titleOriginal") or "").strip()
        item = {"title": title, "titleFooter": f"✓ просмотрено · {total} серий",
                "image": show.get("image") or "", "action": f"link:https://myshows.me/view/{sid}/"}
        sv = {}
        for q in [title, (show.get("titleOriginal") or "").strip()]:
            if not q:
                continue
            try:
                sv = seasons_sv({"query": q, "match": "^" + re.escape(q) + r"( /| \(|$)" if q == title else re.escape("/ " + q)})
            except Exception as e:
                print("watched", sid, "seasonvar error", e)
            time.sleep(0.3)
            if sv:
                break
        if sv:
            last = max(sv)
            item["image"] = f"https://cdn.svstat.net/oblojka/{sv[last]['id']}.jpg"
            # Внутри сезона — плитки по сериям (как у текущих сериалов), все отмечены просмотренными
            eps = eps_myshows(sid)
            if len(sv) == 1 and len(eps) > 1 and 1 in sv:  # на seasonvar один сезон, а на MyShows несколько — нумеруем подряд
                eps = {1: [{"number": i + 1, "airdate": e["airdate"]} for i, e in enumerate(e for n in sorted(eps) for e in eps[n])]}
            seasons = []
            for n in sorted(sv):
                season = {"title": f"{n} сезон", "image": f"https://cdn.svstat.net/oblojka/{sv[n]['id']}.jpg", "imageFiller": "cover", "color": "msx-gray"}
                if eps.get(n):
                    mine = videos.get(f"w{sid}", {})  # прямые ссылки на серии (links.txt, метка [w<id> 1x3])
                    ep_items = [{"title": f"✓ Серия {e['number']}", "titleFooter": ep_footer(e["airdate"]), "color": "msx-gray",
                                 "action": ("video:" + mine[(n, e["number"])][0]) if (n, e["number"]) in mine
                                 else f"link:{sv[n]['url']}#rewind={e['number']}_seriya_na_0_minute_1_sekunde"} for e in eps[n]]
                    ep_items.append({"title": "Весь сезон", "titleFooter": "страница на seasonvar", "color": "msx-glass", "action": "link:" + sv[n]["url"]})
                    dump(f"show-w{sid}-s{n}.json", {"type": "list", "headline": f"{title} · {n} сезон",
                         "template": {"type": "separate", "layout": "0,0,2,2", "color": "msx-blue"}, "items": [BACK] + ep_items})
                    season.update(titleFooter=f"✓ {len(eps[n])} серий", action=f"content:{BASE}show-w{sid}-s{n}.json")
                else:
                    season.update(titleFooter="открыть на seasonvar", action="link:" + sv[n]["url"])
                seasons.append(season)
            dump(f"show-w{sid}.json", {"type": "list", "headline": title,
                 "template": {"type": "separate", "layout": "0,0,2,4", "color": "msx-glass"}, "items": [BACK] + seasons})
            item["action"] = f"content:{BASE}show-w{sid}.json"
        else:
            print("watched", sid, title, "not found on seasonvar")
        done.append(item)
    done.sort(key=lambda i: i["title"])
    dump("watched.json", {"type": "list", "headline": "Просмотренные", "items": done})
    print("watched:", len(done))
    dump("series.json", {"type": "list", "headline": "Мои сериалы",
         "template": {"type": "separate", "layout": "0,0,3,5", "imageFiller": "cover", "color": "msx-glass"}, "items": series_items})

main()
