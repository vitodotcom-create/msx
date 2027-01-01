#!/usr/bin/env python3
"""Заметка с iPhone -> streams/list.json. Текст приходит в событии repository_dispatch.
В заметке: номер матча (или ссылка liveball.sx/match/<номер>) и ссылка .m3u8 — в одной строке или в двух подряд.
Между ними может стоять название: 1557541 | Фулхэм — Арсенал | https://… — оно идёт в streams/names.json, по нему
tv.html находит плитку, если у неё нет номера. Формат list.json (номер → ссылка) не меняется: его читают другие программы."""
import json, os, re, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import streams_publish as sp

def parse(text):
    links, names, mid, skipped = {}, {}, None, 0
    for line in text.splitlines():
        url = re.search(r"https?://[^\s\"'«»“”<>]+\.m3u8[^\s\"'«»“”<>,}]*", line)
        rest = line.replace(url.group(0), " ") if url else line
        m = re.search(r"/match/(\d+)", rest) or re.search(r"(?<!\d)(\d{5,9})(?!\d)", rest)
        if m:
            mid = m.group(1)
            name = re.sub(r"\s+", " ", rest[m.end():]).strip(" \t|:;,\"'«»“”")
            if re.fullmatch(r"[^<>|]{2,50} [—–-] [^<>|]{2,50}", name) and re.search(r"[^\W\d_]{2}", name):
                names[mid] = re.sub(r" [–-] ", " — ", name, count=1)
        if url:
            if mid and sp.valid(url.group(0)):
                links[mid] = url.group(0)
            else:
                skipped += 1
            mid = None
    return links, {k: v for k, v in names.items() if k in links}, skipped

def main():
    event = json.load(open(os.environ["GITHUB_EVENT_PATH"], encoding="utf-8"))
    text = str((event.get("client_payload") or {}).get("text") or "")
    # только размеры, без содержимого: журнал открытый. 0 символов — «Команды» не нашли заметку; есть символы, но нет http — взяли не ту
    print(f"Пришло: символов {len(text)}, строк {len(text.splitlines())}, http {text.count('http')}, m3u8 {text.count('.m3u8')}")
    new, names, skipped = parse(text)
    print(f"В заметке рабочих ссылок: {len(new)}, пропущено (просрочены или без номера матча): {skipped}")
    if not new:
        return
    for _ in range(5):
        sp.sh("git", "fetch", "-q", "origin", "main")
        sp.sh("git", "reset", "-q", "--hard", "origin/main")
        cur = sp.load("streams/list.json")
        known = sp.load("streams/names.json")
        if all(cur.get(k) == v for k, v in new.items()) and all(known.get(k) == v for k, v in names.items()):
            print("Нового нет"); return
        links = {**{k: v for k, v in cur.items() if sp.valid(v)}, **new}
        none = {k: v for k, v in sp.load("streams/none.json").items() if k not in links}
        known = {k: v for k, v in {**known, **names}.items() if k in links}
        sp.write(links, none, {**sp.titles(), **{links[k]: v for k, v in known.items()}})
        json.dump(known, open("streams/names.json", "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
        sp.sh("git", "add", "-A", "--", "streams", "index.m3u8")
        sp.sh("git", "commit", "-q", "-m", "Ссылки из заметки iPhone")
        if sp.sh("git", "push", "-q", "origin", "HEAD:main", check=False).returncode == 0:
            print("Отправлено"); return
        time.sleep(3)
    sys.exit("Не удалось отправить ссылки")

if __name__ == "__main__":
    main()
