js
const { chromium } = require('playwright');
const fs = require('fs');

(async () => {
  // Запускаем браузер
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();

  let streamUrl = '';

  // Слушаем все сетевые запросы
  page.on('request', request => {
    const url = request.url();
    // Ищем запрос, который содержит плейлист трансляции
    if (url.includes('play.m3u8') && url.includes('sha=1')) {
      streamUrl = url;
    }
  });

  try {
    // Переходим на страницу матча (замените ID на нужный или автоматизируйте поиск ID)
    // Для примера возьмем ваш матч
    await page.goto('https://liveball.sx/match/1575250', { waitUntil: 'networkidle', timeout: 60000 });
    
    // Ждем немного, чтобы плеер успел инициализироваться
    await page.waitForTimeout(10000);

    if (streamUrl) {
      console.log('Найдена ссылка:', streamUrl);
      // Записываем ссылку в файл
      fs.writeFileSync('index.m3u8', `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1280000\n${streamUrl}`);
    } else {
      console.log('Ссылка не найдена. Возможно, трансляция еще не началась.');
    }
  } catch (err) {
    console.error('Ошибка при парсинге:', err);
  } finally {
    await browser.close();
  }
})();
