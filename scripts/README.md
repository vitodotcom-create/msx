# Seasonvar Updater

Автоматически достаёт непросмотренные серии с seasonvar.ru и добавляет их в `links.txt`.

## Запуск

```bash
cd scripts
pip install -r requirements.txt
python seasonvar_updater.py
```

## Как работает

1. Читает `series.json` (список «Смотрю»).
2. Для каждого сериала из маппинга `TITLE_TO_SEASONVAR` открывает страницу на seasonvar.
3. Достаёт плейлист, декодирует обфусцированные ссылки → прямые `.mp4`.
4. Берёт только серии начиная с следующей непросмотренной.
5. Добавляет их в `links.txt` (нужен GitHub token с правами `repo`).

## Добавление новых сериалов

В файле `seasonvar_updater.py` есть словарь `TITLE_TO_SEASONVAR`.  
Добавь туда строку:

```python
"Название из series.json": "https://seasonvar.ru/serial-XXXXX-....html",
```

## GitHub Token

Создай Personal Access Token с правом `repo` → https://github.com/settings/tokens

## Замечания

- Ссылки CDN временные — лучше запускать скрипт непосредственно перед просмотром.
- Если сериал не в маппинге — он пропускается.
- Декодер учитывает текущую обфускацию seasonvar (`//b2xvbG8=` и т.п.).
