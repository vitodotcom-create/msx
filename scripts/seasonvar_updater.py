#!/usr/bin/env python3
"""
Seasonvar → links.txt updater (полностью автоматический)
Сам ищет страницы сериалов на seasonvar.ru по названию,
достаёт непросмотренные серии и обновляет links.txt.

Не требует ручного маппинга.
В CI берёт токен из переменной окружения GITHUB_TOKEN.
"""

import os
import requests
import base64
import re
import json
import time
from typing import List, Optional, Tuple
from urllib.parse import quote

# ==================== КОНФИГУРАЦИЯ ====================
SERIES_JSON_URL = "https://vitodotcom-create.github.io/msx/data/series.json"
GITHUB_OWNER = "vitodotcom-create"
GITHUB_REPO = "msx"
GITHUB_BRANCH = "claude/focused-ritchie-npbods"
LINKS_PATH = "links.txt"

HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    "Accept": "*/*",
    "Accept-Language": "ru-RU,ru;q=0.9,en;q=0.8",
}

_page_cache = {}

def find_seasonvar_page(title: str) -> Optional[str]:
    """Ищет страницу сериала на seasonvar по названию."""
    if title in _page_cache:
        return _page_cache[title]
    
    search_title = title.split("—")[0].split("-")[0].strip()
    query = quote(search_title)
    search_url = f"https://seasonvar.ru/search?q={query}"
    
    try:
        r = requests.get(search_url, headers=HEADERS, timeout=15)
        r.raise_for_status()
        
        matches = re.findall(r'href="(/serial-\d+-[^"]+\.html)"', r.text)
        if not matches:
            print(f"  Не найдено страниц для «{title}»")
            _page_cache[title] = None
            return None
        
        page_path = matches[0]
        page_url = "https://seasonvar.ru" + page_path
        print(f"  Найдена страница: {page_url}")
        _page_cache[title] = page_url
        return page_url
    except Exception as e:
        print(f"  Ошибка поиска для «{title}»: {e}")
        _page_cache[title] = None
        return None


def decode_seasonvar_file(encoded: str) -> Optional[str]:
    """Декодирует обфусцированную ссылку seasonvar."""
    if not encoded or not encoded.startswith("#2"):
        return None
    
    clean = encoded[2:]
    clean = clean.replace("\\/", "/")
    clean = clean.replace("//b2xvbG8=", "").replace("b2xvbG8=", "")
    clean = re.sub(r"//+", "", clean)
    # Исправлено: закрытый класс символов
    clean = re.sub(r"[^A-Za-z0-9+/=]", "", clean)
    
    pad = (4 - len(clean) % 4) % 4
    try:
        decoded = base64.b64decode(clean + "=" * pad).decode("utf-8")
        if decoded.startswith("//"):
            decoded = "https:" + decoded
        return decoded if ".mp4" in decoded else None
    except Exception:
        return None


def extract_playlist_url(page_url: str) -> Optional[str]:
    """Находит URL плейлиста на странице сериала."""
    try:
        r = requests.get(page_url, headers=HEADERS, timeout=15)
        r.raise_for_status()
        match = re.search(r'(https?://seasonvar\.ru/playls2/[a-f0-9]+/trans/\d+/plist\.txt[^"\']*)', r.text)
        if match:
            return match.group(1)
        match = re.search(r'(/playls2/[a-f0-9]+/trans/\d+/plist\.txt[^"\']*)', r.text)
        if match:
            return "https://seasonvar.ru" + match.group(1)
    except Exception as e:
        print(f"  Ошибка при загрузке страницы: {e}")
    return None


def get_episode_links(page_url: str) -> List[str]:
    """Возвращает список прямых MP4-ссылок."""
    playlist_url = extract_playlist_url(page_url)
    if not playlist_url:
        print(f"  Не найден playlist")
        return []
    
    try:
        r = requests.get(playlist_url, headers={**HEADERS, "Referer": page_url}, timeout=15)
        r.raise_for_status()
        data = r.json()
        links = []
        for item in data:
            url = decode_seasonvar_file(item.get("file", ""))
            if url:
                links.append(url)
        return links
    except Exception as e:
        print(f"  Ошибка плейлиста: {e}")
        return []


def parse_next_episode(title_footer: str) -> Optional[Tuple[int, int]]:
    """Парсит 'след. 4×7' → (4, 7)."""
    match = re.search(r"след\.\s*(\d+)×(\d+)", title_footer)
    if match:
        return int(match.group(1)), int(match.group(2))
    return None


def filter_from_episode(links: List[str], start_season: int, start_ep: int) -> List[str]:
    """Оставляет только серии начиная с указанной. Поддерживает SxxExx и простые номера."""
    result = []
    for link in links:
        # Формат S04E07
        match = re.search(r"S(\d+)E(\d+)", link, re.IGNORECASE)
        if match:
            s, e = int(match.group(1)), int(match.group(2))
            if (s > start_season) or (s == start_season and e >= start_ep):
                result.append(link)
            continue
        # Простой номер (01, 02 или [AniMaunt]01)
        match = re.search(r"(?:\]|\.|_)(\d{1,3})(?:\.|v|\.|$)", link)
        if match and start_season == 1:
            e = int(match.group(1))
            if e >= start_ep:
                result.append(link)
    return result


def update_links_file(new_links: List[str], github_token: str):
    """Обновляет links.txt через GitHub API."""
    if not new_links:
        print("Нет новых ссылок для добавления.")
        return
    
    api = f"https://api.github.com/repos/{GITHUB_OWNER}/{GITHUB_REPO}/contents/{LINKS_PATH}"
    headers = {
        "Authorization": f"token {github_token}",
        "Accept": "application/vnd.github.v3+json",
    }
    
    r = requests.get(api, headers=headers, params={"ref": GITHUB_BRANCH})
    if r.status_code != 200:
        print(f"Не удалось получить links.txt: {r.status_code}")
        return
    
    current = r.json()
    sha = current["sha"]
    content = base64.b64decode(current["content"]).decode("utf-8")
    
    existing = set(line.strip() for line in content.splitlines() if line.strip().startswith("http"))
    to_add = [link for link in new_links if link not in existing]
    
    if not to_add:
        print("Все ссылки уже есть в файле.")
        return
    
    new_content = content.rstrip() + "\n\n" + "\n".join(to_add) + "\n"
    
    payload = {
        "message": f"Auto-update: added {len(to_add)} episode links",
        "content": base64.b64encode(new_content.encode()).decode(),
        "sha": sha,
        "branch": GITHUB_BRANCH,
    }
    
    r = requests.put(api, headers=headers, json=payload)
    if r.status_code in (200, 201):
        print(f"Успешно добавлено {len(to_add)} ссылок.")
    else:
        print(f"Ошибка обновления: {r.status_code} {r.text}")


def main():
    print("Загрузка списка сериалов...")
    try:
        series_data = requests.get(SERIES_JSON_URL, timeout=10).json()
    except Exception as e:
        print(f"Не удалось загрузить series.json: {e}")
        return
    
    all_new_links = []
    
    for item in series_data.get("items", []):
        title = item.get("title", "")
        footer = item.get("titleFooter", "")
        
        if "Осталось" not in footer and "след." not in footer:
            continue
        
        next_ep = parse_next_episode(footer)
        if not next_ep:
            continue
        
        print(f"\nОбработка: {title} (с {next_ep[0]}×{next_ep[1]})")
        
        candidates = find_seasonvar_candidates(title)
        if not candidates:
            print("  Не найдено страниц")
            continue
        
        found = False
        for page_url in candidates:
            print(f"  Пробую: {page_url}")
            links = get_episode_links(page_url)
            if not links:
                continue
            needed = filter_from_episode(links, next_ep[0], next_ep[1])
            if needed:
                print(f"  Найдено {len(needed)} нужных серий")
                all_new_links.extend(needed)
                found = True
                break
        if not found:
            print("  Нет подходящих серий ни на одной странице")
        
        time.sleep(1.5)
    
    if all_new_links:
        print(f"\nВсего новых ссылок: {len(all_new_links)}")
        
        token = os.environ.get("GITHUB_TOKEN") or os.environ.get("GH_TOKEN")
        if not token:
            try:
                token = input("GitHub Personal Access Token (или Enter для пропуска): ").strip() or None
            except EOFError:
                token = None
        
        if token:
            update_links_file(all_new_links, token)
        else:
            print("\n--- Новые ссылки ---")
            for link in all_new_links:
                print(link)
    else:
        print("\nНет новых серий для добавления.")


if __name__ == "__main__":
    main()
