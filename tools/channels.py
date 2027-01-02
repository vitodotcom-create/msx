"""Все каналы плейлиста iLook для tv.html: python3 tools/channels.py плейлист.m3u8 epg.xml.gz
Пишет data/channels.json: группы в порядке плейлиста, каналы в порядке плейлиста,
[название, качество, номер потока, номер канала в программе передач (для логотипа) или 0, дней архива].
И tools/epg_all.json для tools/epg.py: номер потока → [имя в плейлисте, дней архива, группа]."""
import sys, re, json, gzip
import xml.etree.ElementTree as ET
NAMES = {"новости": "Новости", "кино": "Кино", "музыка": "Музыка", "познавательные": "Познавательные",
         "детские": "Детские", "развлекательные": "Развлекательные", "спорт": "Спорт", "другие": "Другие",
         "HD": "HD", "Հայկական": "Армянские"}
KEYS = {"новости": "news", "кино": "kino", "музыка": "music", "познавательные": "docs", "детские": "kids",
        "развлекательные": "fun", "спорт": "sport", "другие": "other", "HD": "hd", "Հայկական": "am"}
def main(pl, epg):
    L = open(pl, encoding="utf-8").read().splitlines()
    icon = {}
    for _, el in ET.iterparse(gzip.open(epg), events=("end",)):
        if el.tag == "channel":
            for d in el.findall("display-name"):
                icon.setdefault((d.text or "").strip().lower(), el.get("id"))
            el.clear()
        elif el.tag == "programme":
            break
    groups, allc = {}, {}
    for i, l in enumerate(L):
        if not l.startswith("#EXTINF"): continue
        name = l.split(",", 1)[1].strip(); g = ""; sid = None
        r = re.search(r'tvg-rec="(\d+)"', l); rec = int(r.group(1)) if r else 0
        for j in range(i + 1, min(i + 4, len(L))):
            if L[j].startswith("#EXTGRP:"): g = L[j][8:]
            elif L[j] and not L[j].startswith("#"):
                m = re.search(r"/(\d+)/index\.m3u8$", L[j]); sid = m.group(1) if m else None; break
        if not sid: continue
        q = "4K" if re.search(r"\b(UHD|4K)\b", name) else "Full HD" if re.search(r"\bFHD\b", name) else "HD" if re.search(r"\bHD\b", name) else "SD"
        title = re.sub(r"\s+(UHD|4K|F?HD|orig)\b", "", name).strip()
        title = re.sub(r"\s+AM$", "", title)
        groups.setdefault(g, []).append([title, q, sid, int(icon.get(name.lower(), 0)), rec])
        allc[sid] = [name, rec, KEYS.get(g, "other")]
    out = [{"k": KEYS.get(g, "g%d" % n), "n": NAMES.get(g, g), "c": c} for n, (g, c) in enumerate(groups.items())]
    json.dump({"base": "https://gmjfe8g0.nexeraso.top/iptv/R3QU4VS75GHKL5/", "groups": out},
              open("data/channels.json", "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    json.dump(allc, open("tools/epg_all.json", "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    for o in out: print(o["k"], o["n"], len(o["c"]), sum(1 for c in o["c"] if c[3]), "with logo")
if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
