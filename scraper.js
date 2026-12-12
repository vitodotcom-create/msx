const { chromium } = require('playwright');
const fs = require('fs');

// Сайт отдаёт безголовому браузеру заглушку «Сервис временно недоступен»,
// поэтому представляемся обычным Chrome на Windows.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const SITE = 'https://liveball.sx';

// ID матча: аргумент командной строки или переменная MATCH_ID.
// Если не задан — берётся первый матч, который сейчас идёт в прямом эфире.
const wantedId = (process.argv[2] || process.env.MATCH_ID || '').trim();

(async () => {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ userAgent: UA, locale: 'ru-RU', viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();

  let streamUrl = '';
  // Слушаем все сетевые запросы и ловим плейлист трансляции
  page.on('request', request => {
    const url = request.url();
    if (url.includes('play.m3u8') && url.includes('sha=1')) streamUrl = url;
  });

  try {
    let matchId = wantedId;
    if (!matchId) {
      await page.goto(SITE + '/', { waitUntil: 'domcontentloaded', timeout: 60000 });
      const href = await page.getAttribute('a.lb-fixture[data-st="live"]', 'href', { timeout: 15000 }).catch(() => null);
      if (!href) {
        console.log('Сейчас нет матчей в прямом эфире.');
        return;
      }
      matchId = href.split('/').pop();
    }

    const matchUrl = `${SITE}/match/${matchId}`;
    console.log('Открываю', matchUrl);
    await page.goto(matchUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
    console.log('Страница:', await page.title());

    // Ждём до 30 секунд, пока плеер запросит плейлист
    for (let i = 0; i < 30 && !streamUrl; i++) await page.waitForTimeout(1000);

    if (streamUrl) {
      console.log('Найдена ссылка:', streamUrl);
      fs.writeFileSync('index.m3u8', `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1280000\n${streamUrl}\n`);
    } else {
      console.log('Ссылка не найдена. Возможно, трансляция ещё не началась или уже закончилась.');
    }
  } catch (err) {
    console.error('Ошибка при парсинге:', err);
  } finally {
    await browser.close();
  }
})();
