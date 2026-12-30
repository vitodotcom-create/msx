#!/usr/bin/env python3
"""Обновляет счёт и время в плитках матчей (data/liveball.json) на серверах GitHub, без компьютера.
Список матчей и их номера приходят с liveball.sx, когда компьютер ищет ссылки. Здесь только счёт, минута
и завершение матча — из открытых данных ESPN. Если матч нельзя определить уверенно, его счёт не меняется."""
import json, re, subprocess, sys, unicodedata, urllib.request
from datetime import datetime, timedelta, timezone
from difflib import SequenceMatcher

FILE = sys.argv[1] if len(sys.argv) > 1 else "data/liveball.json"
API = "https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard?limit=900&dates="
TZ = timezone(timedelta(hours=4))   # Ереван
DURATION = 150 * 60                 # после этого матч точно закончен
DONE = {"post"}

RU = dict(zip("абвгдеёжзийклмнопрстуфхцчшщъыьэюя",
              "a b v g d e e zh z i i k l m n o p r s t u f h ts ch sh sh _ i _ e yu ya".replace("_", "").split(" ")))
SPECIAL = {"бешикташ": "besiktas", "фенербахче": "fenerbahce", "данди": "dundee", "хартс": "heart midlothian", "црвена": "red",
           "звезда": "star", "порту": "porto", "псж": "paris germain", "псв": "psv eindhoven", "аек": "aek", "лион": "lyon",
           "ницца": "nice", "кельн": "cologne", "кёльн": "cologne", "мюнхен": "munich", "бавария": "bayern", "ювентус": "juventus",
           "манчестер": "manchester", "юнайтед": "united", "сити": "city", "севилья": "sevilla", "вильярреал": "villarreal",
           "хуарес": "juarez", "рейнджерс": "rangers", "ньюкасл": "newcastle", "джонстон": "johnstone", "сент": "st", "уиком": "wycombe",
           "джонстоун": "johnstone", "челси": "chelsea", "лестер": "leicester", "суонси": "swansea", "кпр": "queens park rangers", "стивенидж": "stevenage", "виченца": "vicenza",
           "лёвен": "leuven", "ауд": "oh", "хеверле": "", "уондерерс": "wanderers", "вулверхэмптон": "wolverhampton", "вестерло": "westerlo", "рединг": "reading"}
DROP = {"fc", "afc", "cf", "sc", "ac", "fk", "sk", "cd", "ud", "club", "de", "the", "и"}


def words(s):
    s = s.lower()
    out = []
    for w in re.findall(r"[^\W_]+", s):
        w = SPECIAL[w] if w in SPECIAL else "".join(RU.get(c, c) for c in w)
        w = "".join(c for c in unicodedata.normalize("NFKD", w) if not unicodedata.combining(c))
        out += [x for x in w.split() if x not in DROP]
    return out


def skeleton(w):
    """сглаживаем разницу написания: Хапоэль/Hapoel, Уиком/Wycombe, Шеффилд/Sheffield"""
    for a, b in (("sch", "sh"), ("ck", "k"), ("ph", "f"), ("kh", "h"), ("wh", "u"), ("w", "v"), ("y", "i"), ("j", "i"), ("c", "k"), ("q", "k"), ("x", "ks"), ("ou", "u"), ("ee", "i"), ("oo", "u")):
        w = w.replace(a, b)
    return re.sub(r"(.)\1+", r"\1", w)


def youth(s):
    return bool(re.search(r"\bU-?\d\d\b|\(б\)|\bII\b|\bB\b|\(ж\)|women|жен", s, re.I))


def like(a, b):
    """похожесть названий команд 0..1: каждое слово короткого названия ищем в другом"""
    if youth(a) != youth(b):
        return 0
    A, B = [skeleton(w) for w in words(a)], [skeleton(w) for w in words(b)]
    if not A or not B:
        return 0
    common = {"iunaited", "united", "unaited", "siti", "kiti", "sitii", "real", "taun", "tovn"}   # общие слова ничего не доказывают
    A2, B2 = [w for w in A if w not in common], [w for w in B if w not in common]
    A, B = A2 or A, B2 or B
    if len(A) > len(B):
        A, B = B, A
    return sum(max(SequenceMatcher(None, x, y).ratio() for y in B) for x in A) / len(A)


def events(days):
    ev = {}
    for d in sorted(days):
        with urllib.request.urlopen(urllib.request.Request(API + d, headers={"User-Agent": "Mozilla/5.0"}), timeout=40) as r:
            for x in json.loads(r.read().decode()).get("events", []):
                try:
                    c = x["competitions"][0]
                    t = {k["homeAway"]: k for k in c["competitors"]}
                    st = c["status"]
                    ev[x["id"]] = {"ts": datetime.fromisoformat(x["date"].replace("Z", "+00:00")).timestamp(),
                                   "home": t["home"]["team"]["displayName"], "away": t["away"]["team"]["displayName"],
                                   "hs": t["home"].get("score", "0"), "as": t["away"].get("score", "0"),
                                   "state": st["type"]["state"], "name": st["type"]["name"], "clock": st.get("displayClock", "")}
                except (KeyError, IndexError, ValueError):
                    continue
    return list(ev.values())


def kickoff(footer, now):
    m = re.search(r"(\d{2})\.(\d{2}) · (\d{2}):(\d{2})", footer or "")
    if not m:
        return None
    d, mo, h, mi = map(int, m.groups())
    return min((datetime(y, mo, d, h, mi, tzinfo=TZ).timestamp() for y in (now.year - 1, now.year, now.year + 1)),
               key=lambda t: abs(t - now.timestamp()))


def find(item, ev, now):
    """событие ESPN для плитки: обе команды похожи, и второй кандидат заметно хуже"""
    home, _, away = item["title"].partition(" — ")
    ts = item.get("ts")
    best = []
    for e in ev:
        if ts:
            if abs(e["ts"] - ts) > 15 * 60:
                continue
        elif not 0 <= now.timestamp() - e["ts"] <= 24 * 3600:   # плитка LIVE без времени начала
            continue
        a, b = like(home, e["home"]), like(away, e["away"])
        if min(a, b) >= 0.6 and (a + b) / 2 >= 0.72:
            best.append(((a + b) / 2, e))
    best.sort(key=lambda x: -x[0])
    if not best or (len(best) > 1 and best[0][0] - best[1][0] < 0.08):
        return None
    return best[0][1]


def update(data, ev, now, listed):
    """новые плитки; listed — когда список матчей последний раз пришёл с сайта"""
    out, log = [], []
    for i in data["items"][1:]:
        if "/match/" not in i.get("action", ""):
            out.append(i)
            continue
        i = dict(i)
        if not i.get("ts"):
            k = kickoff(i.get("titleFooter"), now)
            if k:
                i["ts"] = int(k)
        e = find(i, ev, now)
        if e and not i.get("ts"):
            i["ts"] = int(e["ts"])
        started = i.get("ts") or listed   # для LIVE без времени отсчитываем от списка
        if e and e["state"] in DONE:
            log.append(f"{i['title']}: закончен, убираю")
            continue
        if now.timestamp() - started > DURATION and not (e and e["state"] == "in"):
            log.append(f"{i['title']}: время вышло, убираю")
            continue
        if e and e["state"] == "in":
            half = e["name"] == "STATUS_HALFTIME"
            minute = "Перерыв" if half else re.sub(r"['’].*", "", e["clock"]) + "′"
            i["titleFooter"] = f"● LIVE {minute} · {e['hs']} : {e['as']}"
            i["color"] = "msx-red"
            log.append(f"{i['title']}: {i['titleFooter']}  ({e['home']} — {e['away']})")
        elif i.get("ts") and now.timestamp() >= i["ts"] and "LIVE" not in i["titleFooter"] and not e:
            i["titleFooter"], i["color"] = "● LIVE", "msx-red"   # начался, но счёта у ESPN нет
            log.append(f"{i['title']}: идёт, счёта нет")
        out.append(i)
    out.sort(key=lambda i: (0 if "LIVE" in i.get("titleFooter", "") else 1, i.get("ts") or 0))
    if not out:
        out = [{"title": "Сейчас матчей нет", "titleFooter": "Новые появятся, когда сайт их выставит", "icon": "event-busy",
                "color": "msx-glass", "action": "link:https://liveball.sx/"}]
    return out, log


def main():
    now = datetime.now(TZ)
    data = json.load(open(FILE, encoding="utf-8"))
    if data.get("listAt"):
        listed = data["listAt"]
    else:   # файл только что записал компьютер
        listed = int(subprocess.run(["git", "log", "-1", "--format=%ct", "--", FILE], capture_output=True, text=True).stdout or 0)
        if now.timestamp() - listed < 4 * 60:
            print("Плитки только что обновил компьютер — не мешаю")
            return
    ev = events({(now + timedelta(days=d)).strftime("%Y%m%d") for d in (-1, 0)})
    items, log = update(data, ev, now, listed)
    print("\n".join(log) or "Изменений по матчам нет")
    if items == data["items"][1:] and data.get("listAt"):
        return
    data["items"][0]["titleFooter"] = "Все матчи · обновлено " + now.strftime("%H:%M")
    data["items"] = [data["items"][0], *items]
    data["listAt"] = listed
    json.dump(data, open(FILE, "w", encoding="utf-8"), ensure_ascii=False, indent=1)


if __name__ == "__main__":
    main()
