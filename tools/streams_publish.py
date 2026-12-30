#!/usr/bin/env python3
"""Публикует ссылки с сервера GitHub: берёт свежий streams/ из main, добавляет найденное
компьютером (папка из первого аргумента, если есть), убирает просроченное и отправляет."""
import json, os, re, subprocess, sys, time

new_dir = sys.argv[1] if len(sys.argv) > 1 else ""

def sh(*a, check=True):
    return subprocess.run(a, check=check, capture_output=True, text=True)

def load(p):
    try:
        d = json.load(open(p, encoding="utf-8"))
        return d if isinstance(d, dict) else {}
    except (OSError, ValueError):
        return {}

def valid(u):  # то же правило, что stillValid в scraper.js
    if not isinstance(u, str) or ".m3u8" not in u or re.search(r"none\.m3u8|liveball\.sx/video/hls/live/index\.m3u8", u):
        return False
    m = re.search(r"\.(\d{10})\.(\d{10})\.", u)
    return not m or int(m.group(2)) - time.time() > 30 * 60

def merge(cur, new, cur_none, new_none):
    links = {k: v for k, v in cur.items() if valid(v)}
    for k, v in new.items():       # уже стоящую рабочую ссылку (в том числе добавленную вручную) не трогаем
        if valid(v) and k not in links:
            links[k] = v
    none = new_none if new_none is not None else cur_none
    return links, {k: v for k, v in none.items() if k not in links}

def titles():
    try:
        s = open("streams/all.m3u8", encoding="utf-8").read()
    except OSError:
        return {}
    return {u.strip(): t.strip() for t, u in re.findall(r"#EXTINF:-1,(.*)\n(\S+)", s)}

def write(links, none, names):
    pl = lambda u: f"#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1280000\n{u}\n"
    os.makedirs("streams", exist_ok=True)
    for f in os.listdir("streams"):
        if re.fullmatch(r"\d+\.m3u8", f) and f[:-5] not in links:
            os.remove(f"streams/{f}")
    for k, u in links.items():
        open(f"streams/{k}.m3u8", "w", encoding="utf-8").write(pl(u))
    json.dump(links, open("streams/list.json", "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    json.dump(none, open("streams/none.json", "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    open("streams/all.m3u8", "w", encoding="utf-8").write(
        "#EXTM3U\n" + "".join(f"#EXTINF:-1,{names.get(u, 'Матч ' + k)}\n{u}\n" for k, u in links.items()))
    if links:
        open("index.m3u8", "w", encoding="utf-8").write(pl(next(iter(links.values()))))

def main():
    has_new = bool(new_dir) and os.path.exists(f"{new_dir}/list.json")
    new = load(f"{new_dir}/list.json") if has_new else {}
    new_none = load(f"{new_dir}/none.json") if has_new else None
    for _ in range(4):
        sh("git", "fetch", "-q", "origin", "main")
        sh("git", "reset", "-q", "--hard", "origin/main")
        links, none = merge(load("streams/list.json"), new, load("streams/none.json"), new_none)
        write(links, none, titles())
        sh("git", "add", "-A", "--", "streams", "index.m3u8")
        if sh("git", "diff", "--cached", "--quiet", check=False).returncode == 0:
            print("Ссылки: изменений нет"); return
        if os.environ.get("DRY_RUN") == "1":
            print("Проверка без отправки:\n" + sh("git", "diff", "--cached", "--stat").stdout); return
        sh("git", "commit", "-q", "-m", "Update stream links")
        if sh("git", "push", "-q", "origin", "HEAD:main", check=False).returncode == 0:
            print(f"Отправлено: рабочих ссылок {len(links)}"); return
        time.sleep(3)
    sys.exit("Не удалось отправить ссылки")

if __name__ == "__main__":
    main()
