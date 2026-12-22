#!/usr/bin/env python3
"""Ссылки на потоки матчей LiveBall через Firecrawl — без компьютера.

Firecrawl открывает страницу матча в браузере через посредника в Армении, нажимает Play
и забирает адрес потока (play.m3u8). Ссылка не привязана к адресу, поэтому играет дома.

Правила, чтобы тратить меньше кредитов (1 кредит = 1 страница матча):
- матч с рабочей ссылкой не трогаем, пока до конца её срока больше 30 минут;
- матч, где трансляции нет, перепроверяем не чаще раза в 20 минут.

Пишет то же, что scraper.js: streams/list.json, streams/<id>.m3u8, streams/all.m3u8, index.m3u8.
"""
import glob, json, os, re, sys, time, urllib.request, urllib.error

KEY = os.environ["FIRECRAWL_API_KEY"]
SITE = "https://liveball.sx"
OUT = "streams"
PROXY = os.environ.get("PROXY", "auto")
RETRY_NONE = 20 * 60
os.makedirs(OUT, exist_ok=True)

CLICK = r"""(function(){var b=document.querySelector('#player .lb-play')||document.querySelector('#player');if(b)b.click();return !!b;})()"""
JS = r"""(function(){var f=[];performance.getEntriesByType('resource').forEach(function(e){if(/play\.m3u8/.test(e.name)&&/sha=1/.test(e.name))f.push(e.name);});
var t=(document.body&&document.body.innerText)||'';
return JSON.stringify({found:f,player:!!document.querySelector('#player'),nostream:/не найдено ни одной трансляции/i.test(t)});})()"""


def load(p, default):
    try:
        return json.load(open(p, encoding="utf-8"))
    except Exception:
        return default


def valid(url):
    m = re.search(r"\.(\d{10})\.(\d{10})\.", url)
    return not m or int(m.group(2)) - time.time() > 30 * 60


def live_matches():
    u = "https://raw.githubusercontent.com/vitodotcom-create/msx/claude/focused-ritchie-npbods/data/liveball.json?t=%d" % time.time()
    d = json.loads(urllib.request.urlopen(u, timeout=30).read())
    out = {}
    for i in d["items"]:
        m = re.search(r"/match/(?:[a-z0-9-]*-)?(\d+)", i.get("action", ""))
        if m and "LIVE" in i.get("titleFooter", ""):
            out.setdefault(m.group(1), i.get("title") or "Матч " + m.group(1))
    return out


def fetch_stream(mid):
    body = {"url": f"{SITE}/match/{mid}", "formats": ["links"], "onlyMainContent": False, "proxy": PROXY,
            "location": {"country": "AM", "languages": ["ru-RU"]}, "timeout": 90000,
            "actions": [{"type": "wait", "milliseconds": 4000}, {"type": "executeJavascript", "script": CLICK},
                        {"type": "wait", "milliseconds": 9000}, {"type": "executeJavascript", "script": JS}]}
    req = urllib.request.Request("https://api.firecrawl.dev/v2/scrape", data=json.dumps(body).encode(),
                                 headers={"Authorization": "Bearer " + KEY, "Content-Type": "application/json"})
    try:
        r = json.loads(urllib.request.urlopen(req, timeout=120).read())
    except urllib.error.HTTPError as e:
        print(f"  {mid}: Firecrawl ошибка {e.code} {e.read().decode()[:200]}")
        return None
    except Exception as e:
        print(f"  {mid}: ошибка {e}")
        return None
    vals = [x.get("value") for x in ((r.get("data") or {}).get("actions") or {}).get("javascriptReturns") or []]
    try:
        js = json.loads(vals[-1])
    except Exception:
        js = {}
    found = js.get("found") or []
    if found:
        return found[0]
    return "NOSTREAM" if js.get("nostream") else ""


known = load(f"{OUT}/list.json", {})
known = known if isinstance(known, dict) else {}
none = load(f"{OUT}/none.json", {})
# {номер: время} или {номер: {"t": время, "noPlayer": true}} — noPlayer: сайт пишет «не найдено ни одной трансляции»
nt = lambda v: v.get("t", v.get("first", 0) / 1000) if isinstance(v, dict) else (v or 0)
live = live_matches()
print("Матчей в эфире:", len(live))
result, used = {}, 0
for mid, title in live.items():
    if known.get(mid) and valid(known[mid]):
        result[mid] = known[mid]
        print(f"  {mid} {title}: ссылка уже есть")
        continue
    if time.time() - nt(none.get(mid)) < RETRY_NONE:
        print(f"  {mid} {title}: трансляции не было, проверю позже")
        continue
    used += 1
    url = fetch_stream(mid)
    if url and url != "NOSTREAM":
        result[mid] = url
        none.pop(mid, None)
        print(f"  {mid} {title}: ссылка найдена")
    elif url == "NOSTREAM":
        none[mid] = {"t": time.time(), "noPlayer": True}
        print(f"  {mid} {title}: на сайте «не найдено ни одной трансляции»")
    elif url == "":
        none[mid] = {"t": time.time()}
        print(f"  {mid} {title}: трансляции нет")
print(f"Ссылок: {len(result)} из {len(live)}, страниц через Firecrawl: {used}")

none = {k: v for k, v in none.items() if k in live}
json.dump(none, open(f"{OUT}/none.json", "w"))
for f in glob.glob(f"{OUT}/*.m3u8"):
    mid = os.path.basename(f)[:-5]
    if mid.isdigit() and mid not in result:
        os.remove(f)
pl = lambda u: f"#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1280000\n{u}\n"
for mid, u in result.items():
    open(f"{OUT}/{mid}.m3u8", "w").write(pl(u))
open(f"{OUT}/all.m3u8", "w").write("#EXTM3U\n" + "".join(f"#EXTINF:-1,{live[m]}\n{u}\n" for m, u in result.items()))
json.dump(result, open(f"{OUT}/list.json", "w"))
if result:
    open("index.m3u8", "w").write(pl(next(iter(result.values()))))
