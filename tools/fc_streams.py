#!/usr/bin/env python3
"""Тест: ссылки на потоки LiveBall через Firecrawl (браузер через посредника в Армении), без компьютера.
Ничего не коммитит — только печатает, что нашлось."""
import base64, json, os, re, sys, time, urllib.request

KEY = os.environ["FIRECRAWL_API_KEY"]
SITE = "https://liveball.sx"
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0.0.0 Safari/537.36"
LIMIT = int(os.environ.get("LIMIT", "3"))
PROXY = os.environ.get("PROXY", "auto")

# Скрипт в браузере: ждём плеер, жмём Play, собираем адреса m3u8 из загруженных ресурсов страницы.
CLICK = r"""(function(){var b=document.querySelector('#player .lb-play')||document.querySelector('#player');if(b)b.click();return !!b;})()"""
# Синхронный скрипт (Firecrawl не ждёт await): адреса m3u8 из загруженных ресурсов страницы.
JS = r"""(function(){var f=[];performance.getEntriesByType('resource').forEach(function(e){if(/play\.m3u8|pugovka/.test(e.name))f.push(e.name);});
return JSON.stringify({found:f,title:document.title,player:!!document.querySelector('#player')});})()"""


def live_matches():
    # Список матчей в эфире берём из data/liveball.json (его обновляет liveball.yml).
    u = "https://raw.githubusercontent.com/vitodotcom-create/msx/claude/focused-ritchie-npbods/data/liveball.json?t=%d" % time.time()
    d = json.loads(urllib.request.urlopen(u, timeout=30).read())
    out = []
    for i in d["items"]:
        m = re.search(r"/match/(?:[a-z0-9-]*-)?(\d+)", i.get("action", ""))
        if m and "LIVE" in i.get("titleFooter", "") and m.group(1) not in out:
            out.append(m.group(1))
    return out


def fc(url):
    body = {"url": url, "formats": ["rawHtml"], "onlyMainContent": False, "proxy": PROXY,
            "location": {"country": "AM", "languages": ["ru-RU"]}, "timeout": 90000,
            "actions": [{"type": "wait", "milliseconds": 4000}, {"type": "executeJavascript", "script": CLICK}, {"type": "wait", "milliseconds": 9000}, {"type": "executeJavascript", "script": JS}]}
    req = urllib.request.Request("https://api.firecrawl.dev/v2/scrape", data=json.dumps(body).encode(),
                                 headers={"Authorization": "Bearer " + KEY, "Content-Type": "application/json"})
    try:
        r = json.loads(urllib.request.urlopen(req, timeout=120).read())
    except urllib.error.HTTPError as e:
        return {"error": e.code, "body": e.read().decode()[:300]}
    d = r.get("data", {})
    js = [x.get("value") for x in ((d.get("actions") or {}).get("javascriptReturns") or [])]
    js = js[-1] if js else None
    try:
        js = json.loads(js) if isinstance(js, str) else js
    except Exception:
        pass
    raw = d.get("rawHtml") or ""
    api = re.findall(r'"d":"([A-Za-z0-9+/=]{40,})"', raw)
    return {"js": js, "status": (d.get("metadata") or {}).get("statusCode"), "proxy": (d.get("metadata") or {}).get("proxyUsed"),
            "credits": (d.get("metadata") or {}).get("creditsUsed"), "api_b64": [base64.b64decode(a).decode("utf-8", "replace")[:120] for a in api[:2]]}


ids = live_matches()
print("Матчей в эфире:", len(ids), ids[:LIMIT])
for mid in ids[:LIMIT]:
    t = time.time()
    res = fc(f"{SITE}/match/{mid}")
    print(mid, f"{time.time()-t:.0f}s", json.dumps(res, ensure_ascii=False)[:900])
