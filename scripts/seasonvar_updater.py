#!/usr/bin/env python3
"""
Полностью автоматический updater.
Каждый запуск читает series.json → ищет на seasonvar → пишет в links.txt.
Никаких ручных словарей.
"""

import os, requests, base64, re, time
from typing import List, Optional, Tuple
from urllib.parse import quote

SERIES_JSON_URL = "https://vitodotcom-create.github.io/msx/data/series.json"
GITHUB_OWNER = "vitodotcom-create"
GITHUB_REPO = "msx"
GITHUB_BRANCH = "claude/focused-ritchie-npbods"
LINKS_PATH = "links.txt"
HEADERS = {"User-Agent": "Mozilla/5.0", "Accept": "*/*"}

def search(query: str, limit: int = 10) -> List[str]:
    try:
        r = requests.get(f"https://seasonvar.ru/search?q={quote(query)}", headers=HEADERS, timeout=15)
        r.raise_for_status()
        matches = re.findall(r'href="(/serial-\d+-[^"]+\.html)"', r.text)
        seen = []
        for m in matches:
            if m not in seen:
                seen.append(m)
            if len(seen) >= limit:
                break
        return ["https://seasonvar.ru" + p for p in seen]
    except Exception:
        return []

def decode(encoded: str) -> Optional[str]:
    if not encoded or not encoded.startswith("#2"):
        return None
    c = encoded[2:].replace("\\/", "/").replace("//b2xvbG8=", "").replace("b2xvbG8=", "")
    c = re.sub(r"//+", "", c)
    c = re.sub(r"[^A-Za-z0-9+/=]", "", c)
    pad = (4 - len(c) % 4) % 4
    try:
        d = base64.b64decode(c + "=" * pad).decode()
        if d.startswith("//"):
            d = "https:" + d
        return d if ".mp4" in d else None
    except Exception:
        return None

def get_links(page: str) -> List[str]:
    try:
        r = requests.get(page, headers=HEADERS, timeout=12)
        r.raise_for_status()
        m = re.search(r'(https?://seasonvar\.ru/playls2/[a-f0-9]+/trans/\d+/plist\.txt[^"\']*)', r.text)
        if not m:
            m = re.search(r'(/playls2/[a-f0-9]+/trans/\d+/plist\.txt[^"\']*)', r.text)
            if not m:
                return []
            plist = "https://seasonvar.ru" + m.group(1)
        else:
            plist = m.group(1)
        pr = requests.get(plist, headers={**HEADERS, "Referer": page}, timeout=12)
        pr.raise_for_status()
        return [u for it in pr.json() if (u := decode(it.get("file", "")))]
    except Exception:
        return []

def next_ep(footer: str) -> Optional[Tuple[int, int]]:
    m = re.search(r"след\.\s*(\d+)×(\d+)", footer)
    return (int(m.group(1)), int(m.group(2))) if m else None

def ep_num(url: str) -> Optional[Tuple[int, int]]:
    m = re.search(r"[Ss](\d+)[. ]?[Ee][Pp]?(\d+)", url)
    if m:
        return int(m.group(1)), int(m.group(2))
    m = re.search(r"(?:\]|\.|_)(\d{1,3})(?:\.|v|_|$)", url)
    if m:
        return 1, int(m.group(1))
    return None

def filter_eps(links: List[str], ss: int, se: int) -> List[str]:
    return [l for l in links if (ep := ep_num(l)) and (ep[0] > ss or (ep[0] == ss and ep[1] >= se))]

def update(new: List[str], token: str):
    if not new:
        return
    api = f"https://api.github.com/repos/{GITHUB_OWNER}/{GITHUB_REPO}/contents/{LINKS_PATH}"
    h = {"Authorization": f"token {token}", "Accept": "application/vnd.github.v3+json"}
    r = requests.get(api, headers=h, params={"ref": GITHUB_BRANCH})
    if r.status_code != 200:
        print("links.txt", r.status_code)
        return
    cur = r.json()
    cont = base64.b64decode(cur["content"]).decode()
    exist = {x.strip() for x in cont.splitlines() if x.strip().startswith("http")}
    add = [l for l in new if l not in exist]
    if not add:
        print("уже есть")
        return
    nc = cont.rstrip() + "\n\n" + "\n".join(add) + "\n"
    pl = {"message": f"Auto +{len(add)}", "content": base64.b64encode(nc.encode()).decode(), "sha": cur["sha"], "branch": GITHUB_BRANCH}
    r = requests.put(api, headers=h, json=pl)
    print(f"добавлено {len(add)}" if r.status_code in (200, 201) else f"err {r.status_code}")

def main():
    print("Читаю series.json...")
    data = requests.get(SERIES_JSON_URL, timeout=10).json()
    all_new = []
    for it in data.get("items", []):
        title = it.get("title", "")
        footer = it.get("titleFooter", "")
        if "Осталось" not in footer and "след." not in footer:
            continue
        nxt = next_ep(footer)
        if not nxt:
            continue
        print(f"\n{title} (с {nxt[0]}×{nxt[1]})")
        pages = search(title.split("—")[0].split("-")[0].strip())
        if not pages:
            print("  не нашёл страниц")
            continue
        ok = False
        for p in pages:
            print(f"  пробую {p}")
            links = get_links(p)
            if not links:
                continue
            need = filter_eps(links, nxt[0], nxt[1])
            if need:
                print(f"  нашёл {len(need)}")
                all_new.extend(need)
                ok = True
                break
        if not ok:
            print("  ничего не подошло")
        time.sleep(1)
    if all_new:
        print(f"\nВсего новых: {len(all_new)}")
        tok = os.environ.get("GITHUB_TOKEN") or os.environ.get("GH_TOKEN")
        if tok:
            update(all_new, tok)
        else:
            for l in all_new:
                print(l)
    else:
        print("\nНет новых")

if __name__ == "__main__":
    main()
