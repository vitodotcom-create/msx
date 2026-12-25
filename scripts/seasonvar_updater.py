#!/usr/bin/env python3
"""
Автоматически добирает в links.txt прямые ссылки на серии, которых нет на плитках.

Откуда берутся нужные серии: tools/shows.py уже нашёл для каждой плитки точные
страницы сезонов на seasonvar и записал их в data/show-<slug>-s<N>.json.
Серия без ссылки там выглядит как action "link:<страница сезона>#rewind=<N>_seriya...".
Значит, поиск по названию не нужен: берём ровно эту страницу сезона, её плейлист
и серию с этим номером. Так не бывает чужих сериалов («Паук» вместо «Паук-Нуар»).

Каждая ссылка пишется с меткой плитки:  [ms89037 1x3] https://...mp4
По метке tools/shows.py прикрепляет её к нужной плитке, даже если файл назван иначе.
"""

import base64, glob, json, os, re, sys, time
from typing import Dict, List, Optional
import requests

GITHUB_OWNER = "vitodotcom-create"
GITHUB_REPO = "msx"
GITHUB_BRANCH = "claude/focused-ritchie-npbods"
LINKS_PATH = "links.txt"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data")
HEADERS = {"User-Agent": "Mozilla/5.0 (SMART-TV; Linux) AppleWebKit/537.36 Chrome/112 Safari/537.36", "Accept": "*/*"}
TAG = re.compile(r"^\[(\S+) (\d+)x(\d+)\]\s+(https?://\S+)")


def decode(encoded: str) -> Optional[str]:
    if not encoded:
        return None
    if encoded.startswith("http") or encoded.startswith("//"):
        d = encoded
    elif encoded.startswith("#2"):
        c = encoded[2:].replace("\\/", "/").replace("//b2xvbG8=", "").replace("b2xvbG8=", "")
        c = re.sub(r"//+", "", c)
        c = re.sub(r"[^A-Za-z0-9+/=]", "", c)
        try:
            d = base64.b64decode(c + "=" * ((4 - len(c) % 4) % 4)).decode()
        except Exception:
            return None
    else:
        return None
    if d.startswith("//"):
        d = "https:" + d
    d = d.split(" or ")[0].strip()
    return d if ".mp4" in d else None


def flat(items):
    for it in items or []:
        if isinstance(it, dict) and it.get("folder"):
            yield from flat(it["folder"])
        elif isinstance(it, dict):
            yield it


def ep_of(item: dict, url: str) -> Optional[int]:
    m = re.search(r"(\d+)\s*сери", item.get("title", ""), re.I)
    if m:
        return int(m.group(1))
    name = url.rsplit("/", 1)[-1]
    m = re.search(r"[Ss]\d+[. _-]*[Ee][Pp]?(\d+)", name) or re.search(r"[. _-][Ee](\d{1,3})(?!\d)", name) \
        or re.search(r"^(?:\w{1,3}_)?(\d{1,3})[. _-]", name) or re.search(r"[. _-](\d{1,3})[. _-]+seriya", name, re.I)
    return int(m.group(1)) if m else None


def season_videos(page: str) -> Dict[int, str]:
    """Страница сезона seasonvar → {номер серии: прямая ссылка mp4}."""
    r = requests.get(page, headers=HEADERS, timeout=20)
    r.raise_for_status()
    m = re.search(r'((?:https?://seasonvar\.ru)?/playls2/[^"\'\s]+?/plist\.txt[^"\'\s]*)', r.text)
    if not m:
        return {}
    plist = m.group(1)
    if plist.startswith("/"):
        plist = "https://seasonvar.ru" + plist
    pr = requests.get(plist, headers={**HEADERS, "Referer": page}, timeout=20)
    pr.raise_for_status()
    res = {}
    for it in flat(pr.json()):
        u = decode(it.get("file", ""))
        n = u and ep_of(it, u)
        if n:
            res.setdefault(n, u)
    return res


def wanted() -> Dict[str, List[tuple]]:
    """{страница сезона: [(slug, сезон, серия), ...]} — непросмотренные серии без ссылки."""
    try:
        tiles = json.load(open(os.path.join(DATA, "series.json"), encoding="utf-8"))["items"]
        on_screen = {re.search(r"show-(.+?)\.json", t["action"]).group(1) for t in tiles if "show-" in t.get("action", "")}
        # и просмотренные сериалы (show-w<id>): у них тоже нужны ссылки под каждой серией
        tiles = json.load(open(os.path.join(DATA, "watched.json"), encoding="utf-8"))["items"]
        on_screen |= {re.search(r"show-(.+?)\.json", t["action"]).group(1) for t in tiles if "show-" in t.get("action", "")}
    except Exception:
        on_screen = None
    need = {}
    for f in sorted(glob.glob(os.path.join(DATA, "show-*-s*.json"))):
        m = re.search(r"show-(.+)-s(\d+)\.json$", f)
        slug, season = m.group(1), int(m.group(2))
        # берём все сериалы, у которых есть страницы сезонов, — даже если их плитки сейчас нет в списке
        items = json.load(open(f, encoding="utf-8")).get("items", [])
        page = next((re.match(r"link:(https://seasonvar\S+?\.html)$", i.get("action", "")).group(1) for i in items
                     if re.match(r"link:(https://seasonvar\S+?\.html)$", i.get("action", ""))), None)
        for it in items:
            a, t = it.get("action", ""), it.get("title", "")
            # временная ссылка (temp-cdn) — серия ещё обрабатывается на seasonvar: перезапрашиваем постоянную
            n = re.search(r"Серия (\d+)", t)
            if page and n and a.startswith("video:") and "temp-cdn" in a:
                need.setdefault(page, []).append((slug, season, int(n.group(1))))
            r = re.match(r"link:(\S+?)#rewind=(\d+)_seriya", a)
            if r:  # просмотренные серии (✓) тоже получают ссылки
                need.setdefault(r.group(1), []).append((slug, season, int(r.group(2))))
    return need


def push(add: List[str], token: str):
    api = f"https://api.github.com/repos/{GITHUB_OWNER}/{GITHUB_REPO}/contents/{LINKS_PATH}"
    h = {"Authorization": f"token {token}", "Accept": "application/vnd.github.v3+json"}
    for attempt in range(3):
        r = requests.get(api, headers=h, params={"ref": GITHUB_BRANCH})
        if r.status_code != 200:
            print("links.txt:", r.status_code); return
        cur = r.json()
        cont = base64.b64decode(cur["content"]).decode()
        have = {l.strip() for l in cont.splitlines()}
        new = [l for l in add if l not in have]
        if not new:
            print("всё уже есть в links.txt"); return
        body = cont.rstrip() + "\n\n# авто: seasonvar " + time.strftime("%d.%m.%Y %H:%M") + "\n" + "\n".join(new) + "\n"
        pl = {"message": f"links: +{len(new)} с seasonvar", "content": base64.b64encode(body.encode()).decode(),
              "sha": cur["sha"], "branch": GITHUB_BRANCH}
        r = requests.put(api, headers=h, json=pl)
        if r.status_code in (200, 201):
            print(f"добавлено в links.txt: {len(new)}"); return
        print("ошибка записи", r.status_code, "— повтор"); time.sleep(3)


def main():
    need = wanted()
    if not need:
        print("Все непросмотренные серии уже со ссылками."); return
    lines = []
    for page, eps in need.items():
        slug, season = eps[0][0], eps[0][1]
        print(f"\n{slug} {season} сезон: нужно {len(eps)} — {page}")
        try:
            vids = season_videos(page)
        except Exception as e:
            print("  ошибка seasonvar:", e); continue
        if not vids:
            print("  плейлист пуст или не найден"); continue
        miss = []
        for s, sn, n in eps:
            if n in vids:
                lines.append(f"[{s} {sn}x{n}] {vids[n]}")
            else:
                miss.append(n)
        print(f"  нашёл {len(eps) - len(miss)}" + (f", нет серий: {miss}" if miss else ""))
        time.sleep(1)
    print(f"\nВсего ссылок: {len(lines)}")
    tok = os.environ.get("GITHUB_TOKEN") or os.environ.get("GH_TOKEN")
    if lines and tok:
        push(lines, tok)
    else:
        print("\n".join(lines))


if __name__ == "__main__":
    main()
