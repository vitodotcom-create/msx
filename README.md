# msx — «Мои сериалы» для Media Station X (Philips Titan OS)

- ТВ: Philips 65PUS7810/12, Titan OS (APK не ставится). Media Station X 0.1.169.
- Параметр запуска MSX: `vitodotcom-create.github.io` (с замком HTTPS) → `start.json` → `data/menu.json`.
- GitHub Pages: ветка `claude/focused-ritchie-npbods`, корень.
- `data/series.json` — плитки сериалов, `link:` открывает страницу сезона на seasonvar.ru (проверено, работает).
- `data/ott.json` — OTTPlayer (исходный параметр был `widget.ottplayer.tv` без замка).
- Поиск ссылок seasonvar: `https://seasonvar.ru/autocomplete.php?query=...`, постеры `https://cdn.svstat.net/oblojka/{id}.jpg`.
- Дальше: MyShows API v2 (JSON-RPC, OAuth) — запрос ключа отправлен на api@myshows.me. Список «Смотрю» и следующие серии брать из MyShows через посредника (ключи не хранить на ТВ).
- LiveBall: `tools/liveball.py` → `data/liveball.json`. Расписание в `main` (`.github/workflows/liveball.yml`, каждые 30 мин) обновляет ветку Pages `claude/focused-ritchie-npbods` — перед своими правками делать `git pull`.
- Dzri TV: из интернета 403 (видимо, только Армения). `dz.html` — проверка чтения сайта прямо с ТВ.
