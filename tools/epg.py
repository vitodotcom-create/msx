"""Программа передач для каналов на tv.html.
Берёт XMLTV из плейлиста (cdn.epg.one), оставляет только наши каналы (tools/epg_channels.json:
номер потока → [имя канала в плейлисте, дней архива]) и передачи до 36 часов вперёд;
назад — 2 часа, а у каналов с архивом — столько дней, сколько хранит архив.
Пишет data/epg.json: {номер потока: [[начало, конец, название], ...], "_rec": {номер потока: дней архива}} (время — unix)."""
import gzip, io, json, sys, time, urllib.request, datetime
import xml.etree.ElementTree as ET
SRC = "https://cdn.epg.one/epg.xml.gz"
def ts(s):
    return int(datetime.datetime.strptime(s.strip(), "%Y%m%d%H%M%S %z").timestamp())
def main(src=None):
    want = json.load(open("tools/epg_channels.json", encoding="utf-8"))
    byname = {v[0].lower(): k for k, v in want.items()}
    rec = {k: v[1] for k, v in want.items() if v[1]}
    data = open(src, "rb").read() if src else urllib.request.urlopen(urllib.request.Request(SRC, headers={"User-Agent": "msx-epg"}), timeout=300).read()
    now = time.time(); hi = now + 36 * 3600
    lo = {k: now - max(7200, rec.get(k, 0) * 86400) for k in want}
    ids = {}; out = {}
    import os; os.makedirs("data/epg", exist_ok=True)
    alls = json.load(open("tools/epg_all.json", encoding="utf-8"))
    allby = {v[0].lower(): k for k, v in alls.items()}
    aids = {}; grp = {}; alo, ahi = now - 3 * 3600, now + 12 * 3600
    for _, el in ET.iterparse(gzip.GzipFile(fileobj=io.BytesIO(data)), events=("end",)):
        if el.tag == "channel":
            for d in el.findall("display-name"):
                nm = (d.text or "").strip().lower()
                sid = byname.get(nm)
                if sid: ids.setdefault(el.get("id"), []).append(sid)
                a = allby.get(nm)
                if a and a not in want: aids.setdefault(el.get("id"), set()).add(a)
            el.clear()
        elif el.tag == "programme":
            asids = aids.get(el.get("channel"))
            if asids:
                a, b = ts(el.get("start")), ts(el.get("stop"))
                if b > alo and a < ahi:
                    title = (el.findtext("title") or "").strip()
                    for sid in asids: grp.setdefault(alls[sid][2], {}).setdefault(sid, []).append([a, b, title])
            sids = ids.get(el.get("channel"))
            if sids:
                a, b = ts(el.get("start")), ts(el.get("stop"))
                title = (el.findtext("title") or "").strip()
                for sid in sids:
                    if b > lo[sid] and a < hi: out.setdefault(sid, []).append([a, b, title])
            el.clear()
    for v in out.values(): v.sort()
    out["_rec"] = rec
    # Все остальные каналы плейлиста (tools/epg_all.json): по файлу на группу, окно −3…+12 часов
    for g, v in grp.items():
        for x in v.values(): x.sort()
        json.dump(v, open(f"data/epg/{g}.json", "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    json.dump(out, open("data/epg.json", "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    print(len(out) - 1, "of", len(want), "channels have a guide")
if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else None)
