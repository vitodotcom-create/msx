"""Программа передач для каналов на tv.html.
Берёт XMLTV из плейлиста (cdn.epg.one), оставляет только наши каналы (tools/epg_channels.json:
номер потока → имя канала в плейлисте) и передачи с 2 часов назад до 36 часов вперёд.
Пишет data/epg.json: {номер потока: [[начало, конец, название], ...]} (время — unix)."""
import gzip, io, json, sys, time, urllib.request, datetime
import xml.etree.ElementTree as ET
SRC = "https://cdn.epg.one/epg.xml.gz"
def ts(s):
    return int(datetime.datetime.strptime(s.strip(), "%Y%m%d%H%M%S %z").timestamp())
def main(src=None):
    want = json.load(open("tools/epg_channels.json", encoding="utf-8"))
    byname = {v.lower(): k for k, v in want.items()}
    data = open(src, "rb").read() if src else urllib.request.urlopen(urllib.request.Request(SRC, headers={"User-Agent": "msx-epg"}), timeout=300).read()
    now = time.time(); lo, hi = now - 7200, now + 36 * 3600
    ids = {}; out = {}
    for _, el in ET.iterparse(gzip.GzipFile(fileobj=io.BytesIO(data)), events=("end",)):
        if el.tag == "channel":
            for d in el.findall("display-name"):
                sid = byname.get((d.text or "").strip().lower())
                if sid: ids.setdefault(el.get("id"), []).append(sid)
            el.clear()
        elif el.tag == "programme":
            sids = ids.get(el.get("channel"))
            if sids:
                a, b = ts(el.get("start")), ts(el.get("stop"))
                if b > lo and a < hi:
                    title = (el.findtext("title") or "").strip()
                    for sid in sids: out.setdefault(sid, []).append([a, b, title])
            el.clear()
    for v in out.values(): v.sort()
    json.dump(out, open("data/epg.json", "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    print(len(out), "of", len(want), "channels have a guide")
if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else None)
