#!/usr/bin/env python3
"""Аккуратно отправляет результат fc_streams.py на GitHub, не затирая ссылки,
которые за это время добавили другие (runner, addlink.sh, ручная правка).
list.json: объединение (свежие с GitHub + найденные сейчас), none.json: наш результат."""
import json, os, re, shutil, subprocess, sys, time

def sh(*a, check=True):
    return subprocess.run(a, check=check, capture_output=True, text=True)

def valid(u):
    if not isinstance(u, str) or not u or "none.m3u8" in u:
        return False
    m = re.search(r"\.(\d{10})\.(\d{10})\.", u)
    return not m or int(m.group(2)) - time.time() > 30 * 60

ours_list = json.load(open("streams/list.json"))
ours_none = json.load(open("streams/none.json")) if os.path.exists("streams/none.json") else {}
pl = lambda u: f"#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1280000\n{u}\n"
for attempt in range(4):
    sh("git", "fetch", "-q", "origin", "main")
    sh("git", "reset", "-q", "--hard", "origin/main")
    try:
        theirs = json.load(open("streams/list.json"))
    except Exception:
        theirs = {}
    merged = {k: v for k, v in theirs.items() if valid(v)}
    for k, v in ours_list.items():
        if valid(v) and k not in merged:
            merged[k] = v
    none = {k: v for k, v in ours_none.items() if k not in merged}
    os.makedirs("streams", exist_ok=True)
    json.dump(merged, open("streams/list.json", "w"), ensure_ascii=False)
    json.dump(none, open("streams/none.json", "w"), ensure_ascii=False)
    for k, v in merged.items():
        open(f"streams/{k}.m3u8", "w").write(pl(v))
    sh("git", "add", "-A", "streams")
    if sh("git", "diff", "--cached", "--quiet", check=False).returncode == 0:
        print("изменений нет"); sys.exit(0)
    sh("git", "commit", "-q", "-m", "Update stream links (Firecrawl)")
    if sh("git", "push", "-q", "origin", "HEAD:main", check=False).returncode == 0:
        print(f"отправлено: ссылок {len(merged)}, пометок «нет трансляции» {len(none)}"); sys.exit(0)
    time.sleep(3)
print("не удалось отправить"); sys.exit(1)
