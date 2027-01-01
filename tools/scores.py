#!/usr/bin/env python3
"""Обновляет счёт и время в плитках матчей (data/liveball.json) на серверах GitHub, без компьютера.
Счёт, минута, завершение и новые матчи — из открытых данных ESPN. Плитки с liveball.sx (у них есть номер
матча, под который ставится ссылка) приходят, когда компьютер ищет ссылки, и заменяют такие же плитки ESPN.
Если матч нельзя определить уверенно, его счёт не меняется. Русские названия — в tools/names.json.
Если ESPN не отвечает, счёт крупных лиг берём из football-data.org (официальный API, ключ — секрет FOOTBALL_DATA_TOKEN)."""
import json, os, re, subprocess, sys, time, unicodedata, urllib.request
from datetime import datetime, timedelta, timezone
from difflib import SequenceMatcher

FILE = sys.argv[1] if len(sys.argv) > 1 else "data/liveball.json"
API = "https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard?limit=900&dates="
TZ = timezone(timedelta(hours=4))   # Ереван
DURATION = 150 * 60                 # после этого матч точно закончен
DONE = {"post"}
AHEAD = 36 * 3600                   # на сколько вперёд показывать матчи
MAX = 60
NAMES = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "names.json"), encoding="utf-8"))

RU = dict(zip("абвгдеёжзийклмнопрстуфхцчшщъыьэюя",
              "a b v g d e e zh z i i k l m n o p r s t u f h ts ch sh sh _ i _ e yu ya".replace("_", "").split(" ")))
SPECIAL = {"бешикташ": "besiktas", "фенербахче": "fenerbahce", "данди": "dundee", "хартс": "heart midlothian", "црвена": "red",
           "звезда": "star", "порту": "porto", "псж": "paris germain", "псв": "psv eindhoven", "аек": "aek", "лион": "lyon",
           "ницца": "nice", "кельн": "cologne", "кёльн": "cologne", "мюнхен": "munich", "бавария": "bayern", "ювентус": "juventus",
           "манчестер": "manchester", "юнайтед": "united", "сити": "city", "севилья": "sevilla", "вильярреал": "villarreal",
           "хуарес": "juarez", "рейнджерс": "rangers", "ньюкасл": "newcastle", "джонстон": "johnstone", "сент": "st", "уиком": "wycombe",
           "джонстоун": "johnstone", "челси": "chelsea", "лестер": "leicester", "суонси": "swansea", "кпр": "queens park rangers", "стивенидж": "stevenage", "виченца": "vicenza",
           "лёвен": "leuven", "ауд": "oh", "хеверле": "", "уондерерс": "wanderers", "вулверхэмптон": "wolverhampton", "вестерло": "westerlo", "рединг": "reading", "лацио": "lazio", "интер": "internazionale"}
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


def team(name, e, side):
    """похожесть названия с плитки на команду события: по-английски или по выученному русскому названию"""
    ru = NAMES["teams"].get(str(e.get("hid" if side == "home" else "aid")))
    return max(like(name, e[side]), like(name, ru) if ru else 0)


def events(days):
    ev = {}
    for d in sorted(days):
        with urllib.request.urlopen(urllib.request.Request(API + d, headers={"User-Agent": "Mozilla/5.0"}), timeout=40) as r:
            for x in json.loads(r.read().decode()).get("events", []):
                try:
                    c = x["competitions"][0]
                    t = {k["homeAway"]: k for k in c["competitors"]}
                    st = c["status"]
                    ev[x["id"]] = {"id": x["id"], "lid": (re.search(r"~l:(\d+)", x.get("uid", "")) or [0, ""])[1],
                                   "hid": t["home"]["team"].get("id"), "aid": t["away"]["team"].get("id"),
                                   "ts": datetime.fromisoformat(x["date"].replace("Z", "+00:00")).timestamp(),
                                   "home": t["home"]["team"]["displayName"], "away": t["away"]["team"]["displayName"],
                                   "hs": t["home"].get("score", "0"), "as": t["away"].get("score", "0"),
                                   "state": st["type"]["state"], "name": st["type"]["name"], "clock": st.get("displayClock", "")}
                except (KeyError, IndexError, ValueError):
                    continue
    return list(ev.values())


def backup_events(now):
    """запасной источник: football-data.org, бесплатный тариф — 12 крупных турниров, счёт с задержкой"""
    key = os.environ.get("FOOTBALL_DATA_TOKEN", "").strip()
    if not key:
        raise RuntimeError("ESPN не отвечает, а ключ запасного источника FOOTBALL_DATA_TOKEN не задан")
    day = lambda d: (now.astimezone(timezone.utc) + timedelta(days=d)).strftime("%Y-%m-%d")
    q = urllib.request.Request(f"https://api.football-data.org/v4/matches?dateFrom={day(-1)}&dateTo={day(2)}", headers={"X-Auth-Token": key})
    with urllib.request.urlopen(q, timeout=40) as r:
        ms = json.loads(r.read().decode())["matches"]
    state = {"IN_PLAY": "in", "LIVE": "in", "PAUSED": "in", "FINISHED": "post", "AWARDED": "post"}
    out = []
    for m in ms:
        try:
            ft = (m.get("score") or {}).get("fullTime") or {}
            out.append({"id": f"fd{m['id']}", "lid": "", "hid": None, "aid": None,   # номера команд здесь свои, не как у ESPN
                        "ts": datetime.fromisoformat(m["utcDate"].replace("Z", "+00:00")).timestamp(),
                        "home": m["homeTeam"]["name"], "away": m["awayTeam"]["name"],
                        "hs": str(ft.get("home") or 0), "as": str(ft.get("away") or 0), "state": state.get(m["status"], "pre"),
                        "name": {"PAUSED": "STATUS_HALFTIME", "TIMED": "STATUS_SCHEDULED", "SCHEDULED": "STATUS_SCHEDULED"}.get(m["status"], m["status"]),
                        "clock": str(m.get("minute") or "")})
        except (KeyError, TypeError, ValueError):
            continue
    return out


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
        a, b = team(home, e, "home"), team(away, e, "away")
        if min(a, b) >= 0.6 and (a + b) / 2 >= 0.72:
            best.append(((a + b) / 2, e))
    best.sort(key=lambda x: -x[0])
    if not best or (len(best) > 1 and best[0][0] - best[1][0] < 0.08):
        return None
    return best[0][1]


def footer(e):
    if e["state"] == "in":
        if e["name"] != "STATUS_HALFTIME" and not e["clock"]:   # запасной источник не всегда даёт минуту
            return f"● LIVE · {e['hs']} : {e['as']}"
        minute = "Перерыв" if e["name"] == "STATUS_HALFTIME" else re.sub(r"['’].*", "", e["clock"]) + "′"
        return f"● LIVE {minute} · {e['hs']} : {e['as']}"
    return datetime.fromtimestamp(e["ts"], TZ).strftime("%d.%m · %H:%M")


def fresh(ev, tiles, used, now):
    """плитки для матчей ESPN, которых нет среди плиток с сайта"""
    out = []
    for e in sorted(ev, key=lambda e: e["ts"]):
        lg = NAMES["leagues"].get(e["lid"])
        t = now.timestamp()
        if not lg or e["id"] in used or e["state"] not in ("pre", "in") or e["name"] in ("STATUS_POSTPONED", "STATUS_CANCELED"):
            continue
        if e["ts"] > t + AHEAD or (e["state"] == "pre" and e["ts"] < t - 1800):
            continue
        same = False
        for i in tiles:   # тот же матч под непохожим названием: хватает времени и одной команды
            if i.get("ts") and abs(i["ts"] - e["ts"]) <= 15 * 60:
                h, _, a = i["title"].partition(" — ")
                same = same or max(team(h, e, "home"), team(a, e, "away")) >= 0.75
        if same:
            continue
        name = lambda k, n: NAMES["teams"].get(str(k)) or n.strip()
        live = e["state"] == "in"
        out.append({"title": f"{name(e['hid'], e['home'])} — {name(e['aid'], e['away'])}", "titleHeader": lg[0], "titleFooter": footer(e),
                    "image": lg[1], "imageFiller": "smart", "color": "msx-red" if live else "msx-glass",
                    "action": "link:https://liveball.sx/", "ts": int(e["ts"]), "src": "espn"})
    return out


def update(data, ev, now, listed, backup=False):
    """новые плитки; listed — когда список матчей последний раз пришёл с сайта;
    backup — ESPN не отвечает: его плитки не собираем заново, а обновляем на месте"""
    out, log, used = [], [], set()
    for i in data["items"][1:]:
        if (i.get("src") == "espn" and not backup) or i.get("icon") == "event-busy":   # эти плитки собираем заново
            continue
        if "/match/" not in i.get("action", "") and i.get("src") != "espn":
            out.append(i)
            continue
        i = dict(i)
        if not i.get("ts"):
            k = kickoff(i.get("titleFooter"), now)
            if k:
                i["ts"] = int(k)
        e = find(i, ev, now)
        if e:
            used.add(e["id"])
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
            i["titleFooter"] = footer(e)
            i["color"] = "msx-red"
            log.append(f"{i['title']}: {i['titleFooter']}  ({e['home']} — {e['away']})")
        elif (i.get("ts") and "LIVE" not in i["titleFooter"] and now.timestamp() >= i["ts"] + (600 if e else 0)
              and (not e or e["name"] == "STATUS_SCHEDULED")):   # ESPN бывает не ведёт матч: он так и висит «не начался»
            i["titleFooter"], i["color"] = "● LIVE", "msx-red"   # начался, но счёта у ESPN нет
            log.append(f"{i['title']}: идёт, счёта нет")
        out.append(i)
    new = [] if backup else fresh(ev, [i for i in out if i.get("ts")], used, now)
    if new:
        log.append(f"Из ESPN добавлено матчей: {len(new)}")
    out += new
    out.sort(key=lambda i: (0 if "LIVE" in i.get("titleFooter", "") else 1, i.get("ts") or 0))
    out = out[:MAX]
    if not out:
        out = [{"title": "Сейчас матчей нет", "titleFooter": "Новые появятся, когда сайт их выставит", "icon": "event-busy",
                "color": "msx-glass", "action": "link:https://liveball.sx/"}]
    return out, log


def ended(ev, now):
    """недавно закончившиеся матчи: страница не показывает их снова, пока ссылка на поток ещё действует"""
    name = lambda k, n: NAMES["teams"].get(str(k)) or n.strip()
    return sorted(f"{name(e['hid'], e['home'])} — {name(e['aid'], e['away'])}" for e in ev
                  if e["state"] in DONE and e["lid"] in NAMES["leagues"] and 0 <= now.timestamp() - e["ts"] <= 6 * 3600)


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
    days, backup = {(now + timedelta(days=d)).strftime("%Y%m%d") for d in (-1, 0, 1, 2)}, False
    try:
        try:
            ev = events(days)
        except Exception:
            time.sleep(5)
            ev = events(days)
        if not ev:
            raise RuntimeError("пустой ответ")
    except Exception as x:
        print(f"ESPN не отвечает ({x}) — беру счёт из запасного источника")
        ev, backup = backup_events(now), True
    items, log = update(data, ev, now, listed, backup)
    print("\n".join(log) or "Изменений по матчам нет")
    left = {i["title"] for i in items}
    over = ended(ev, now) if not backup else sorted({*data.get("ended", []), *(i["title"] for i in data["items"][1:] if i["title"] not in left and i.get("ts"))})
    if items == data["items"][1:] and data.get("listAt") and set(over) <= set(data.get("ended", [])):
        return
    data["items"][0]["titleFooter"] = "Все матчи · обновлено " + now.strftime("%H:%M")
    data["items"] = [data["items"][0], *items]
    data["listAt"] = listed
    data["ended"] = over
    json.dump(data, open(FILE, "w", encoding="utf-8"), ensure_ascii=False, indent=1)


if __name__ == "__main__":
    main()
