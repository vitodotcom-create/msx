js
const axios = require('axios');
const { HttpsProxyAgent } = require('https-proxy-agent');

/**
 * ФУНКЦИЯ АВТОМАТИЧЕСКОГО ПОИСКА ПРОКСИ
 * Находит бесплатные рабочие IP России
 */
async function getRussianProxyList() {
    console.log("--- Поиск бесплатных прокси РФ... ---");
    try {
        // Запрос к бесплатному API списков прокси (регион RU, протокол HTTP/HTTPS)
        const url = 'https://api.proxyscrape.com/v2/?request=displayproxies&protocol=http&timeout=10000&country=ru&ssl=all&anonymity=all';
        const res = await axios.get(url);
        const list = res.data.trim().split('\r\n');
        console.log(`Найдено потенциальных прокси: ${list.length}`);
        return list;
    } catch (err) {
        console.error("Ошибка при получении списка прокси:", err.message);
        return [];
    }
}

/**
 * ГЛАВНАЯ ФУНКЦИЯ ЗАПУСКА (ОБЕРТКА)
 */
async function runWithProxy() {
    const proxies = await getRussianProxyList();
    const cookies = process.env.SITE_COOKIES || ''; // Считываем куки из настроек GitHub

    if (proxies.length === 0) {
        console.error("Список прокси пуст. Попробуйте запустить позже.");
        return;
    }

    for (let proxy of proxies) {
        console.log(`\nПробую зайти через: ${proxy}...`);
        const agent = new HttpsProxyAgent(`http://${proxy}`);

        try {
            const response = await axios.get('https://liveball.sx', {
                httpsAgent: agent,
                timeout: 12000, // Таймаут 12 секунд для медленных прокси
                headers: {
                    'Cookie': cookies,
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
                    'Accept-Language': 'ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7',
                    'Referer': 'https://liveball.sx/'
                }
            });

            // Проверяем, есть ли на странице ссылки на матчи (значит прокси пропустил нас)
            if (response.data.includes('/match/')) {
                console.log("УСПЕХ! Ссылки на матчи видны.");
                
                // --- ЗДЕСЬ НАЧИНАЕТСЯ ВАШ СТАРЫЙ КОД СКРЕЙПЕРА ---
                // Вы можете передать response.data в вашу функцию парсинга
                // parseMyData(response.data); 
                
                return; // Завершаем работу, так как данные получены
            } else {
                console.log("Сайт открылся, но ссылок нет (возможно, прокси не РФ или куки устарели).");
            }
        } catch (error) {
            console.log(`Прокси ${proxy} не ответил или заблокирован.`);
        }
    }
    console.error("\n--- Не удалось найти рабочий прокси в этом запуске. ---");
}

// Запускаем всё
runWithProxy();
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
// С cookie сессии работаем через liveball.im (там живёт вход через Telegram),
// без них — через liveball.sx. Можно переопределить переменной SITE_URL.
const HAS_COOKIES = !!(process.env.SITE_COOKIES || '').trim();
const SITE = (process.env.SITE_URL || (HAS_COOKIES ? 'https://liveball.im' : 'https://liveball.sx')).replace(/\/+$/, '');
const SITE_HOST = new URL(SITE).hostname;
const OUT_DIR = 'streams';
const MAX_MATCHES = 20;   // не больше стольких матчей за запуск
const WAIT_SEC = 20;      // сколько ждать плейлист на одной странице

// Можно передать конкретные ID через аргументы или MATCH_ID="1,2,3";
// иначе берутся все матчи, которые сейчас идут в прямом эфире.
const wanted = (process.argv.slice(2).join(',') || process.env.MATCH_ID || '')
  .split(/[\s,]+/).filter(Boolean);

const playlist = url => `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1280000\n${url}\n`;

(async () => {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ userAgent: UA, locale: 'ru-RU', viewport: { width: 1280, height: 900 } });

  // Cookie вашей сессии на сайте (секрет SITE_COOKIES в GitHub).
  // Формат — как в заголовке Cookie: "name1=value1; name2=value2"
  const rawCookies = (process.env.SITE_COOKIES || '').trim().replace(/^cookie:\s*/i, '');
  if (rawCookies) {
    const cookies = rawCookies.split(';').map(s => s.trim()).filter(s => s.includes('=')).map(s => {
      const i = s.indexOf('=');
      return { name: s.slice(0, i).trim(), value: s.slice(i + 1).trim(), domain: '.' + SITE_HOST, path: '/', secure: true };
    });
    await context.addCookies(cookies);
    console.log(`Cookie из SITE_COOKIES: ${cookies.length} шт., сайт ${SITE}`);
  } else {
    console.log('SITE_COOKIES не задан — заходим без входа.');
  }

  const page = await context.newPage();
  // Сработал ли вход, видно по строке [api]: 200 {"d":...} — да, 403 {"e":"auth"} — нет.

  // Отладка: что отвечает сайт на запрос плеера (первые 3 ответа)
  let apiLogged = 0;
  page.on('response', async r => {
    if (apiLogged < 3 && r.url().includes('/api/c/')) {
      apiLogged++;
      const body = await r.text().catch(() => '');
      console.log(`  [api] ${r.status()} ${r.url().split('?')[0]} → ${body.slice(0, 150).replace(/\s+/g, ' ')}`);
    }
  });

  let matches = wanted.map(id => ({ id, title: `Матч ${id}` }));
  const found = [];

  try {
    if (!matches.length) {
      await page.goto(SITE + '/', { waitUntil: 'domcontentloaded', timeout: 60000 });
      console.log('Главная:', await page.title(), '|', page.url());
      if (page.url().includes('/login')) console.log('Сайт перенаправил на /login — cookie не приняты (сессия истекла или не та).');
      matches = await page.$$eval('a.lb-fixture[data-st="live"]', links => links.map(a => {
        const t = s => (a.querySelector(s)?.textContent || '').trim();
        const home = t('.lb-fixture__home span'), away = t('.lb-fixture__away span');
        return { id: a.getAttribute('href').split('/').pop(), title: home && away ? `${home} — ${away}` : '' };
      }));
      matches = matches.filter((m, i, a) => m.id && a.findIndex(x => x.id === m.id) === i).slice(0, MAX_MATCHES);
      console.log('Матчей в прямом эфире:', matches.length);
    }

    for (const m of matches) {
      let streamUrl = '';
      const onRequest = r => { const u = r.url(); if (u.includes('play.m3u8') && u.includes('sha=1')) streamUrl = u; };
      page.on('request', onRequest);
      try {
        await page.goto(`${SITE}/match/${m.id}`, { waitUntil: 'domcontentloaded', timeout: 45000 });
        for (let i = 0; i < WAIT_SEC && !streamUrl; i++) {
          await page.waitForTimeout(1000);
          // Через 8 секунд без ссылки пробуем нажать Play в плеере
          if (i === 8 && !streamUrl) await page.click('#player .lb-play, #player', { timeout: 3000 }).catch(() => {});
        }
        if (!streamUrl) {
          const hasPlayer = await page.$('#player') !== null;
          console.log(`  ${m.id}: заголовок «${await page.title()}», плеер на странице: ${hasPlayer ? 'да' : 'нет'}`);
          // Скриншот первой страницы без ссылки — для отладки (артефакт в Actions)
          if (!fs.existsSync('debug_screen.png')) await page.screenshot({ path: 'debug_screen.png', fullPage: true }).catch(() => {});
        }
      } catch (err) {
        console.log(`  ${m.id}: ошибка — ${err.message.split('\n')[0]}`);
      }
      page.off('request', onRequest);
      if (streamUrl) {
        found.push({ ...m, url: streamUrl });
        console.log(`  ${m.id} ${m.title}: ссылка найдена`);
      } else {
        console.log(`  ${m.id} ${m.title}: ссылки нет`);
      }
    }
  } catch (err) {
    console.error('Ошибка при парсинге:', err);
  } finally {
    await browser.close();
  }

  // Ничего не нашли (сайт недоступен или матчей нет) — старые файлы не трогаем.
  if (!found.length) {
    console.log('Ни одной ссылки не найдено, файлы не изменены.');
    return;
  }

  // Пересобираем папку: файлы закончившихся матчей удаляются.
  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });
  for (const m of found) fs.writeFileSync(path.join(OUT_DIR, `${m.id}.m3u8`), playlist(m.url));
  fs.writeFileSync(path.join(OUT_DIR, 'all.m3u8'),
    '#EXTM3U\n' + found.map(m => `#EXTINF:-1,${m.title || 'Матч ' + m.id}\n${m.url}\n`).join(''));
  // index.m3u8 — первый найденный матч, чтобы старая ссылка тоже работала.
  fs.writeFileSync('index.m3u8', playlist(found[0].url));
  console.log(`Готово: ${found.length} из ${matches.length} матчей.`);
})();
