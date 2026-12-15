const { execFileSync } = require('child_process');
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const SITE = 'https://liveball.sx';
const OUT_DIR = 'streams';
const MAX_MATCHES = 20;   // не больше стольких матчей за запуск
const WAIT_SEC = +process.env.WAIT_SEC || 45; // сколько ждать плейлист на одной странице (новый плеер сначала крутит рекламу)

// Можно передать конкретные ID через аргументы или MATCH_ID="1,2,3";
// иначе берутся все матчи, которые сейчас идут в прямом эфире.
const wanted = (process.argv.slice(2).join(',') || process.env.MATCH_ID || '')
  .split(/[\s,]+/).filter(Boolean);

// Уже найденные ссылки (с прошлого запуска). Матч длится не больше ~2 часов, а ссылка живёт ~4 часа,
// поэтому рабочую ссылку не ищем заново — только если до конца её срока осталось меньше 30 минут.
let known = {};
try { known = JSON.parse(fs.readFileSync(path.join(OUT_DIR, 'list.json'), 'utf8')); if (Array.isArray(known)) known = {}; } catch (e) {}
// Матчи, где ссылку не нашли: не мучаем их каждый запуск, повтор не раньше чем через 20 минут.
let noLink = {};
try { noLink = JSON.parse(fs.readFileSync(path.join(OUT_DIR, 'none.json'), 'utf8')); } catch (e) {}
const stillValid = url => { const m = url.match(/\.(\d{10})\.(\d{10})\./); return !m || +m[2] * 1000 - Date.now() > 30 * 60 * 1000; };


// Запись файлов со ссылками (вызывается после каждого круга поиска и в конце).
let ctx = null; // { found, matches, wanted }
function writeOut(final) {
  if (!ctx) return false;
  const { found, matches } = ctx;
  if (!found.length) {
    // Запомним, где ссылок не было, чтобы не проверять их снова каждые 10 минут.
    fs.mkdirSync(OUT_DIR, { recursive: true });
    fs.writeFileSync(path.join(OUT_DIR, 'none.json'), JSON.stringify(noLink));
    console.log('Ни одной ссылки не найдено, файлы не изменены.');
    return false;
  }

  // Пересобираем папку: файлы закончившихся матчей удаляются.
  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });
  // Ручной запуск по номерам матчей: остальные найденные раньше ссылки не теряем.
  if (wanted.length) for (const [id, u] of Object.entries(known)) if (!found.some(m => String(m.id) === id) && stillValid(u)) found.push({ id, title: `Матч ${id}`, url: u });
  const liveIds = new Set(matches.map(m => String(m.id)));
  for (const id of Object.keys(noLink)) if (!wanted.length && !liveIds.has(id)) delete noLink[id];
  fs.writeFileSync(path.join(OUT_DIR, 'none.json'), JSON.stringify(noLink));
  for (const m of found) fs.writeFileSync(path.join(OUT_DIR, `${m.id}.m3u8`), playlist(m.url));
  fs.writeFileSync(path.join(OUT_DIR, 'all.m3u8'),
    '#EXTM3U\n' + found.map(m => `#EXTINF:-1,${m.title || 'Матч ' + m.id}\n${m.url}\n`).join(''));
  // list.json — {номер матча: ссылка на поток}, по ней tv.html запускает видео.
  fs.writeFileSync(path.join(OUT_DIR, 'list.json'), JSON.stringify(Object.fromEntries(found.map(m => [String(m.id), m.url]))));
  // index.m3u8 — первый найденный матч, чтобы старая ссылка тоже работала.
  fs.writeFileSync('index.m3u8', playlist(found[0].url));
  return true;
}

// Сразу отправить найденное на GitHub, не дожидаясь конца запуска (поиск может идти до 15 минут).
function publish() {
  try {
    const tok = process.env.GH_TOKEN;
    if (!tok) return;
    const auth = 'AUTHORIZATION: basic ' + Buffer.from('x-access-token:' + tok).toString('base64');
    const g = (...a) => execFileSync('git', a, { stdio: 'pipe' }).toString();
    g('add', '-A', 'index.m3u8', OUT_DIR);
    try { g('-c', 'user.name=github-actions[bot]', '-c', 'user.email=github-actions[bot]@users.noreply.github.com', 'commit', '-q', '-m', 'Update stream links'); } catch (e) { return; }
    for (let i = 0; i < 3; i++) {
      try { g('-c', 'http.extraheader=' + auth, 'pull', '-q', '--rebase', 'origin', 'main'); g('-c', 'http.extraheader=' + auth, 'push', '-q', 'origin', 'HEAD:main'); console.log('  → отправлено на GitHub'); return; }
      catch (e) { }
    }
  } catch (e) { console.log('  publish:', e.message.split('\n')[0]); }
}

const playlist = url => `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1280000\n${url}\n`;

(async () => {
  // HEADED=1 — обычный видимый браузер (сайт хуже отличает его от зрителя). Пробуем установленный Chrome, иначе Chromium.
  const headed = process.env.HEADED !== '0'; // по умолчанию видимый: невидимому сайт чаще отдаёт P2P без ссылки
  // Окно ставим за пределы экрана: его не видно, только значок на панели задач. Флаги — чтобы Chrome
  // не «усыплял» страницу, которую никто не видит (иначе плеер может не запуститься).
  const args = headed ? ['--mute-audio', '--window-position=-32000,-32000', '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--no-first-run', '--no-default-browser-check'] : [];
  // Постоянный профиль Chrome (как у обычного зрителя): сайт помнит прошлые визиты, настройки плеера,
  // «Плеер 1» и cookies. В свежем пустом профиле сайт почти всегда включает P2P без ссылки.
  const profile = path.join(require('os').homedir(), 'liveball-chrome-profile2');
  const opts = { headless: !headed, args, locale: 'ru-RU', viewport: { width: 1280, height: 900 }, ...(headed ? {} : { userAgent: UA }) };
  const context = await chromium.launchPersistentContext(profile, { ...opts, channel: headed ? 'chrome' : undefined })
    .catch(() => chromium.launchPersistentContext(profile, opts));
  const browser = context; // для browser.close() ниже
  console.log(`Браузер: ${headed ? 'видимый' : 'невидимый'}, профиль ${profile}`);
  const page = context.pages()[0] || await context.newPage();

  // Отладка: что отвечает сайт на запрос плеера (первые 3 ответа)
  let apiLogged = 0, apiSeen = false, searched = 0;
  page.on('response', r => { if (r.url().includes('/api/c/')) apiSeen = true; });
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
      // Сайт иногда долго не отвечает: до 3 попыток, прежде чем сдаться.
      for (let a = 1; ; a++) {
        try { await page.goto(SITE + '/', { waitUntil: 'domcontentloaded', timeout: 45000 }); break; }
        catch (e) { if (a >= 3) throw e; console.log(`Главная не открылась (попытка ${a}), пробую ещё раз…`); await new Promise(r => setTimeout(r, 5000)); }
      }
      console.log('Главная:', await page.title());
      matches = await page.$$eval('a.lb-fixture[data-st="live"]', links => links.map(a => {
        const t = s => (a.querySelector(s)?.textContent || '').trim();
        const home = t('.lb-fixture__home span'), away = t('.lb-fixture__away span');
        return { id: a.getAttribute('href').split('/').pop(), title: home && away ? `${home} — ${away}` : '' };
      }));
      matches = matches.filter((m, i, a) => m.id && a.findIndex(x => x.id === m.id) === i).slice(0, MAX_MATCHES);
      console.log('Матчей в прямом эфире:', matches.length);
    }

    // Поиск одной ссылки: страница матча, до 2 открытий по 45 секунд.
    const search = async m => {
      let streamUrl = '';
      // Поток: раньше .../live/<id>/play.m3u8?t=...&sha=1, с 14.12.2026 часто сразу .../t/<токен>/<id>/s/<hash>/0/index.m3u8?sha=1
      let dbgN = 0;
      const onDbg = r => { const u = r.url(); if (dbgN < 10 && /m3u8|pugovka|relay|p2p|\/t\/v2|\/k\//.test(u)) { dbgN++; console.log('    [req] ' + u.slice(0, 160)); } };
      context.on('request', onDbg); // на уровне контекста: видны и запросы из воркеров плеера
      const onRequest = r => { const u = r.url(); if (/\.m3u8/.test(u) && u.includes('sha=1') && /pugovka|\/t\/v2\.|\/live\//.test(u)) { if (!streamUrl || u.includes('play.m3u8')) streamUrl = u; } };
      context.on('request', onRequest);
      try {
        // Сайт то отдаёт обычный поток, то P2P: если за 45 секунд ссылки нет — открываем страницу ещё раз.
        for (let attempt = 1; attempt <= 2 && !streamUrl; attempt++) {
        if (attempt > 1) console.log(`  ${m.id}: повторная попытка`);
        await page.goto(`${SITE}/match/${m.id}`, { waitUntil: 'domcontentloaded', timeout: 45000 });
        for (let i = 0; i < WAIT_SEC && !streamUrl; i++) {
          await page.waitForTimeout(1000);
          // Через 8 секунд без ссылки пробуем нажать Play в плеере
          // На сайте две кнопки: «Плеер 1» (обычный поток, даёт ссылку /t/…/index.m3u8) и «Плеер 2» (P2P, без общей ссылки).
          // Если плеер выбрал P2P — переключаемся на «Плеер 1».
          if ((i === 4 || i === 14 || i === 26) && !streamUrl) {
            // Кнопка может быть скрыта до наведения мыши — нажимаем её прямо в странице.
            const sw = await page.evaluate(() => { const b = document.querySelector('button[data-p2o="0"]'); if (b) b.click(); return !!b; }).catch(() => false);
            console.log(`    «Плеер 1»: ${sw ? 'нажата' : 'кнопки нет'}`);
          }
          if (i >= 6 && i % 8 === 6 && !streamUrl) await page.click('#player .lb-play, #player, button[class*=skip], [class*=skip]', { timeout: 2000 }).catch(() => {});
        }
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
      context.off('request', onRequest); context.off('request', onDbg);
      return streamUrl;
    };

    // noLink[id] = { first: когда впервые не нашли, gaveUp: искали 15 минут — считаем, что на сайте трансляции нет }
    for (const [id, v] of Object.entries(noLink)) if (typeof v === 'number') noLink[id] = { first: v };
    const GIVE_UP = 15 * 60 * 1000, ROUND = 2 * 60 * 1000;
    ctx = { found, matches };
    let pending = [];
    for (const m of matches) {
      if (known[m.id] && stillValid(known[m.id])) {
        found.push({ ...m, url: known[m.id] });
        console.log(`  ${m.id} ${m.title}: ссылка уже есть, не трогаю`);
      } else pending.push(m);
    }
    // Ненайденные — снова каждые 2 минуты, пока не найдём или не пройдёт 15 минут с первой попытки.
    // Ищем, пока матч идёт: круг каждые 2 минуты. Один запуск — не дольше 24 минут, дальше продолжит следующий.
    const runStart = Date.now();
    for (let round = 1; (pending.length || round === 1 || !wanted.length) && Date.now() - runStart < 24 * 60 * 1000; round++) {
      const t0 = Date.now(), left = [];
      if (round > 1) {
        // Закончившиеся матчи больше не ищем
        try {
          await page.goto(SITE + '/', { waitUntil: 'domcontentloaded', timeout: 45000 });
          const liveList = await page.$$eval('a.lb-fixture[data-st="live"]', links => links.map(a => {
            const t = s => (a.querySelector(s)?.textContent || '').trim();
            const home = t('.lb-fixture__home span'), away = t('.lb-fixture__away span');
            return { id: a.getAttribute('href').split('/').pop(), title: home && away ? `${home} — ${away}` : '' };
          }));
          const liveNow = liveList.map(x => String(x.id));
          if (liveNow.length) pending = pending.filter(m => liveNow.includes(String(m.id)));
          // Матчи, которые начались уже во время этого запуска, тоже ищем сразу
          if (!wanted.length) for (const x of liveList) {
            if (!x.id || found.some(f => String(f.id) === x.id) || pending.some(p => String(p.id) === x.id)) continue;
            if (known[x.id] && stillValid(known[x.id])) { found.push({ ...x, url: known[x.id] }); continue; }
            pending.push(x); matches.push(x); console.log(`  ${x.id} ${x.title}: начался — ищу`);
          }
        } catch (e) {}
        if (!pending.length) break;
        console.log(`— круг ${round}: ищу ещё ${pending.length}`);
      }
      for (const m of pending) {
        searched++;
        const url = await search(m);
        if (url) {
          found.push({ ...m, url });
          delete noLink[m.id];
          console.log(`  ${m.id} ${m.title}: ссылка найдена`);
          continue;
        }
        const nl = noLink[m.id] = noLink[m.id] || { first: Date.now() };
        if (Date.now() - nl.first >= GIVE_UP) nl.gaveUp = true; // только для пометки на странице — искать продолжаем
        left.push(m); console.log(`  ${m.id} ${m.title}: ссылки нет, повторю через 2 минуты`);
      }
      pending = left;
      if (pending.length && writeOut(false)) publish(); // найденное — сразу на страницу
      if (pending.length) await page.waitForTimeout(Math.max(0, ROUND - (Date.now() - t0)));
    }
  } catch (err) {
    console.error('Ошибка при парсинге:', err);
  } finally {
    await browser.close();
  }
  // Плеер ни разу не обратился к сайту за потоком — профиль Chrome «сломался». Удаляем его:
  // следующий запуск начнёт с чистого профиля (с ним сайт снова отдаёт ссылки).
  if (searched && !apiSeen) {
    try { fs.rmSync(profile, { recursive: true, force: true }); console.log('Плеер не запускался — профиль Chrome сброшен'); } catch (e) {}
  }

  writeOut(true);
  console.log(`Готово: ${found.length} из ${matches.length} матчей.`);
})();
