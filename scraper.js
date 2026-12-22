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
  if (!found.length && !Object.values(known).some(stillValid)) {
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
  // Все ещё действующие ссылки (найденные раньше или поставленные вручную) не теряем, даже если матча нет в списке «в эфире»
  for (const [id, u] of Object.entries(known)) if (!found.some(m => String(m.id) === id) && stillValid(u)) found.push({ id, title: `Матч ${id}`, url: u });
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

// ---- Плитки матчей (data/liveball.json на ветке страницы) — теперь их собирает этот компьютер ----
// Сайт перестал отвечать серверам GitHub (HTTP 500), а армянскому IP отвечает. Логика как в tools/liveball.py.
const PAGES_BRANCH = 'claude/focused-ritchie-npbods';
let lbSha = null, lbLastItems = '', lbLastPush = 0;
function buildLiveball(h) {
  const text = x => x.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').trim();
  const pad = n => String(n).padStart(2, '0');
  const yer = ts => new Date(ts * 1000 + 4 * 3600e3); // Ереван UTC+4
  const items = [];
  for (const g of h.split('<div class="lb-card lb-card--clip home-group').slice(1)) {
    const lg = g.match(/class="home-group__name[^"]*"><a[^>]*>([\s\S]*?)<\/a>/), logo = g.match(/class="home-group__logo" src="([^"]+)"/);
    for (const m of g.matchAll(/<a class="lb-fixture" href="([^"]+)" data-st="(\w+)" data-ts="(\d+)"[\s\S]*?<\/a>/g)) {
      const [block, url, st] = m, ts = +m[3];
      const home = block.match(/lb-fixture__home"><span>([\s\S]*?)<\/span>/), away = block.match(/lb-fixture__away">[\s\S]*?<span>([\s\S]*?)<\/span>/);
      const score = block.match(/lb-fixture__score[^>]*>([\s\S]*?)<\/span>/), minute = block.match(/lb-fixture__time is-live">([\s\S]*?)<\/span>\s*\n/);
      if (!home || !away || ['ft', 'end', 'fin'].includes(st)) continue;
      const live = st === 'live', d = yer(ts);
      const when = live ? '● LIVE ' + (minute ? text(minute[1]) + ' · ' : '') + (score ? text(score[1]) : '')
        : `${pad(d.getUTCDate())}.${pad(d.getUTCMonth() + 1)} · ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
      items.push([live ? 0 : 1, ts, { title: `${text(home[1])} — ${text(away[1])}`, titleHeader: lg ? text(lg[1]) : '', titleFooter: when,
        image: logo ? logo[1] : null, imageFiller: 'smart', color: live ? 'msx-red' : 'msx-glass', action: 'link:' + new URL(url, SITE + '/').href + '#player_block' }]);
    }
  }
  items.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  return items.map(x => x[2]).slice(0, 60);
}
async function pushLiveballJson(h) {
  const tok = process.env.GH_TOKEN, repo = process.env.GITHUB_REPOSITORY;
  if (!tok || !repo) return;
  const items = buildLiveball(h);
  if (!items.length) return;
  const key = JSON.stringify(items);
  if (key === lbLastItems && Date.now() - lbLastPush < 10 * 60e3) return; // ничего не поменялось
  if (Date.now() - lbLastPush < 60e3) return; // не чаще раза в минуту
  const now = new Date(Date.now() + 4 * 3600e3), stamp = `${String(now.getUTCHours()).padStart(2, '0')}:${String(now.getUTCMinutes()).padStart(2, '0')}`;
  const data = { type: 'list', headline: 'LiveBall · футбол', template: { type: 'separate', layout: '0,0,3,2', color: 'msx-glass' },
    items: [{ title: 'LiveBall', titleFooter: 'Все матчи · обновлено ' + stamp, icon: 'sports-soccer', color: 'msx-blue', action: 'link:' + SITE + '/' }, ...items] };
  const api = `https://api.github.com/repos/${repo}/contents/data/liveball.json`;
  const hdr = { Authorization: 'Bearer ' + tok, Accept: 'application/vnd.github+json', 'User-Agent': 'msx-scraper' };
  for (let i = 0; i < 2; i++) {
    if (!lbSha) lbSha = (await (await fetch(`${api}?ref=${encodeURIComponent(PAGES_BRANCH)}`, { headers: hdr })).json()).sha;
    const r = await fetch(api, { method: 'PUT', headers: hdr, body: JSON.stringify({ message: 'liveball: update (home PC)', branch: PAGES_BRANCH,
      sha: lbSha, content: Buffer.from(JSON.stringify(data, null, 1)).toString('base64'), committer: { name: 'msx-bot', email: 'msx-bot@users.noreply.github.com' } }) });
    if (r.ok) { lbSha = (await r.json()).content.sha; lbLastItems = key; lbLastPush = Date.now(); console.log(`  плитки матчей обновлены (${items.length})`); return; }
    lbSha = null; // файл успели поменять — возьмём свежий sha и повторим
    if (i) console.log('  liveball.json: HTTP ' + r.status);
  }
}

// Прячет окна «нашего» Chrome (запущенного с профилем liveball-chrome-profile*) — без значка на панели задач,
// на любом рабочем столе. Только Windows; работает через PowerShell и стандартный ShowWindow.
function hideWindows() {
  if (process.platform !== 'win32') return;
  const ps = `
Add-Type -Namespace W -Name U -MemberDefinition '[DllImport("user32.dll")] public static extern bool ShowWindow(System.IntPtr h, int c);
[DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, System.IntPtr p);
[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(System.IntPtr h, out uint pid);
[DllImport("user32.dll")] public static extern bool IsWindowVisible(System.IntPtr h);
public delegate bool EnumProc(System.IntPtr h, System.IntPtr p);'
$ids = @(Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -like '*liveball-chrome-profile*' } | ForEach-Object { [uint32]$_.ProcessId })
[W.U]::EnumWindows({ param($h, $p) $id = 0; [void][W.U]::GetWindowThreadProcessId($h, [ref]$id); if ($ids -contains $id -and [W.U]::IsWindowVisible($h)) { [void][W.U]::ShowWindow($h, 0) }; $true }, [System.IntPtr]::Zero) | Out-Null`;
  try { require('child_process').execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps], { stdio: 'ignore', timeout: 20000, windowsHide: true }); } catch (e) {}
}

function publish() {
  try {
    const tok = process.env.GH_TOKEN;
    if (!tok) return;
    const auth = 'AUTHORIZATION: basic ' + Buffer.from('x-access-token:' + tok).toString('base64');
    const g = (...a) => execFileSync('git', a, { stdio: 'pipe' }).toString();
    g('add', '-A', 'index.m3u8', OUT_DIR);
    try { g('-c', 'user.name=github-actions[bot]', '-c', 'user.email=github-actions[bot]@users.noreply.github.com', 'commit', '-q', '-m', 'Update stream links'); } catch (e) { return; }
    for (let i = 0; i < 3; i++) {
      try { g('-c', 'http.extraheader=' + auth, 'pull', '-q', '--rebase', '-X', 'theirs', 'origin', 'main'); g('-c', 'http.extraheader=' + auth, 'push', '-q', 'origin', 'HEAD:main'); console.log('  → отправлено на GitHub'); return; }
      catch (e) { try { g('rebase', '--abort'); } catch (e2) {} } // не оставляем git в полу-сделанном состоянии
    }
    console.log('  publish: не удалось отправить, отправлю в следующий раз');
  } catch (e) { console.log('  publish:', e.message.split('\n')[0]); }
}

const playlist = url => `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1280000\n${url}\n`;

(async () => {
  // Видимый Chrome за пределами экрана (только значок на панели задач), без звука.
  // Невидимому (headless) сайт почти всегда отдаёт P2P без ссылки.
  // Пока поиск ссылок выключен, браузер нужен только прочитать главную — без окна (headless), без звука,
  // отдельным Chromium, а не Chrome. Если сайт его не пустит — переключимся на Chrome за экраном.
  let headed = process.env.HEADED === '1' || (process.env.SEARCH === '1' && process.env.HEADED !== '0');
  const argsHeaded = ['--mute-audio', '--window-position=-32000,-32000', '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--no-first-run', '--no-default-browser-check'];
  // Постоянный профиль Chrome: сайт видит «знакомого» зрителя.
  const profile = path.join(require('os').homedir(), 'liveball-chrome-profile2');
  const optsFor = () => ({ headless: !headed, args: headed ? argsHeaded : ['--mute-audio'], locale: 'ru-RU', viewport: { width: 1280, height: 900 }, ...(headed ? {} : { userAgent: UA }) });

  // ---- Браузер открывается только когда есть что искать, и закрывается, когда искать нечего ----
  let context = null, page = null, apiLogged = 0, apiSeen = false, apiCount = 0, searchedInSession = 0;
  async function openBrowser() {
    if (context) return;
    const opts = optsFor();
    context = await (headed ? chromium.launchPersistentContext(profile, { ...opts, channel: 'chrome' }) : Promise.reject())
      .catch(() => chromium.launchPersistentContext(headed ? profile : profile + '-hl', opts)); // у невидимого свой профиль
    page = context.pages()[0] || await context.newPage();
    if (headed) { hideWindows(); setTimeout(hideWindows, 3000); } // окно Chrome прячем совсем: ни на экране, ни на панели задач
    apiSeen = false; searchedInSession = 0; // searchedInSession — страницы, где плеер есть
    page.on('response', async r => {
      if (!r.url().includes('/api/c/')) return;
      apiSeen = true; apiCount++;
      if (apiLogged < 6) { apiLogged++; const body = await r.text().catch(() => ''); console.log(`  [api] ${r.status()} ${r.url().split('?')[0]} → ${body.slice(0, 120).replace(/\s+/g, ' ')}`); }
    });
    console.log(`  (браузер открыт: ${headed ? 'видимый за экраном' : 'невидимый'})`);
  }
  async function closeBrowser() {
    if (!context) return;
    await context.close().catch(() => {});
    context = null; page = null;
    // Плеер ни разу не обратился к сайту — профиль Chrome «сломан». Удаляем: следующий раз начнём с чистого.
    if (searchedInSession >= 2 && !apiSeen) {
      try { fs.rmSync(profile, { recursive: true, force: true }); console.log('  Плеер не запускался — профиль Chrome сброшен'); } catch (e) {}
    }
    console.log('  (браузер закрыт)');
  }

  // ---- Список матчей в прямом эфире: обычный запрос к главной, без браузера (быстро и незаметно) ----
  const decode = s => s.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
  async function fetchLive() {
    const r = await fetch(SITE + '/', { headers: { 'User-Agent': UA, 'Accept-Language': 'ru-RU,ru;q=0.9' }, signal: AbortSignal.timeout(25000) });
    const h = await r.text();
    if (r.status === 200) pushLiveballJson(h).catch(e => console.log('  liveball.json:', e.message));
    const all = [];
    for (const m of h.matchAll(/<a class="lb-fixture" href="([^"]+)" data-st="(\w+)"(?: data-ts="(\d+)")?([\s\S]*?)<\/a>/g)) {
      const home = decode((m[4].match(/lb-fixture__home"><span>([\s\S]*?)<\/span>/) || [])[1] || '');
      const away = decode((m[4].match(/lb-fixture__away">[\s\S]*?<span>([\s\S]*?)<\/span>/) || [])[1] || '');
      all.push({ id: m[1].split('/').pop(), st: m[2], ts: +m[3] || 0, title: home && away ? `${home} — ${away}` : '' });
    }
    if (!all.length) throw new Error(`на главной нет матчей (HTTP ${r.status}, ${h.length} байт)`);
    return all.filter((m, i, a) => m.id && m.st === 'live' && a.findIndex(x => x.id === m.id) === i).slice(0, MAX_MATCHES);
  }
  // Запасной способ — через браузер (если обычный запрос не прошёл)
  async function browserLive() {
    await openBrowser();
    await page.goto(SITE + '/', { waitUntil: 'domcontentloaded', timeout: 45000 });
    const ok = await page.waitForSelector('a.lb-fixture', { timeout: 20000 }).then(() => true).catch(() => false); // защита сайта сначала показывает проверку
    if (!ok && !headed) { console.log('  главная: невидимый браузер не пустили — перехожу на Chrome за экраном'); await closeBrowser(); headed = true; return browserLive(); }
    pushLiveballJson(await page.content()).catch(e => console.log('  liveball.json:', e.message));
    const l = await page.$$eval('a.lb-fixture[data-st="live"]', links => links.map(a => {
      const t = s => (a.querySelector(s)?.textContent || '').trim();
      const home = t('.lb-fixture__home span'), away = t('.lb-fixture__away span');
      return { id: a.getAttribute('href').split('/').pop(), ts: +a.getAttribute('data-ts') || 0, title: home && away ? `${home} — ${away}` : '' };
    }));
    return l.filter((m, i, a) => m.id && a.findIndex(x => x.id === m.id) === i).slice(0, MAX_MATCHES);
  }

  // Свежий streams/list.json с GitHub: ссылку можно добавить вручную, и запуск её не затрёт
  async function refreshKnown() {
    const repo = process.env.GITHUB_REPOSITORY; if (!repo) return;
    try {
      const r = await fetch(`https://raw.githubusercontent.com/${repo}/main/streams/list.json?t=${Date.now()}`, { signal: AbortSignal.timeout(15000) });
      if (!r.ok) return;
      for (const [id, u] of Object.entries(await r.json())) if (typeof u === 'string' && stillValid(u) && known[id] !== u) { known[id] = u; const f = ctx && ctx.found.find(x => String(x.id) === id); if (f) f.url = u; console.log(`  ${id}: ссылка добавлена вручную — беру`); }
    } catch (e) {}
    // пометки «нет трансляции» ставит облачная проверка (tools/fc_streams.py) — берём свежие, чтобы не затереть их старой копией
    try {
      const r = await fetch(`https://raw.githubusercontent.com/${repo}/main/streams/none.json?t=${Date.now()}`, { signal: AbortSignal.timeout(15000) });
      if (r.ok) { const n = await r.json(); for (const k of Object.keys(noLink)) if (!(k in n)) delete noLink[k]; Object.assign(noLink, n); }
    } catch (e) {}
  }

  // ---- Поиск ссылки на одной странице матча ----
  const search = async (m, attempts) => {
    await openBrowser();
    let streamUrl = '', dbgN = 0, hasPlayer = false;
    const api0 = apiCount;
    const onDbg = r => { const u = r.url(); if (/p2p|pugovka|\/api\/c\//.test(u)) hasPlayer = true; if (dbgN < 6 && /m3u8|pugovka|p2p|\/t\/v2/.test(u)) { dbgN++; console.log('    [req] ' + u.slice(0, 140)); } };
    // Поток: …/live/<id>/play.m3u8?t=…&sha=1 или …/t/<токен>/<id>/s/<hash>/0/index.m3u8?sha=1 (слушаем весь браузер — запросы идут и из воркеров плеера)
    const onRequest = r => { const u = r.url(); if (/\.m3u8/.test(u) && u.includes('sha=1') && /pugovka|\/t\/v2\.|\/live\//.test(u)) { if (!streamUrl || u.includes('play.m3u8')) streamUrl = u; } };
    context.on('request', onDbg); context.on('request', onRequest);
    try {
      for (let attempt = 1; attempt <= attempts && !streamUrl; attempt++) {
        if (attempt > 1) console.log(`  ${m.id}: повторная попытка`);
        await page.goto(`${SITE}/match/${m.id}`, { waitUntil: 'domcontentloaded', timeout: 45000 });
        for (let i = 0; i < WAIT_SEC && !streamUrl; i++) {
          await page.waitForTimeout(1000);
          // «Плеер 1» — обычный поток со ссылкой («Плеер 2» — P2P без ссылки). Кнопка бывает скрыта — жмём в самой странице.
          if (i === 4 || i === 14 || i === 26) await page.evaluate(() => { const b = document.querySelector('button[data-p2o="0"]'); if (b) b.click(); }).catch(() => {});
          if (i >= 6 && i % 8 === 6 && !streamUrl) await page.click('#player .lb-play, #player, button[class*=skip], [class*=skip]', { timeout: 2000 }).catch(() => {});
        }
      }
    } catch (err) {
      console.log(`  ${m.id}: ошибка — ${err.message.split('\n')[0]}`);
      if (/closed|crash|Target page/i.test(err.message)) { context = null; page = null; } // браузер упал — откроем заново
    }
    if (page && !streamUrl && !hasPlayer) hasPlayer = await page.$('#player').then(x => !!x).catch(() => false);
    if (hasPlayer || streamUrl) searchedInSession++;
    if (context) { context.off('request', onRequest); context.off('request', onDbg); }
    // Плеера на странице нет и сайт ни разу не отдавал поток — значит, трансляции у матча на сайте нет
    m.noPlayer = !streamUrl && !hasPlayer && apiCount === api0;
    return streamUrl;
  };

  // ---- Основной цикл ----
  // Один запуск — 24 минуты (дальше продолжит следующий). Каждые ~20 секунд проверяем главную:
  // только что начавшийся матч ищется сразу, первым; ненайденные — повтор не чаще раза в 2 минуты.
  for (const [id, v] of Object.entries(noLink)) if (typeof v === 'number') noLink[id] = { first: v };
  // поиск выключен: пометки «нет трансляции» ставит облачный поиск (tools/fc_streams.py) — их не стираем
  const E = process.env; // переопределения — только для проверочного теста
  const GIVE_UP = +E.GIVE_UP_MS || 15 * 60 * 1000, RETRY = +E.RETRY_MS || 2 * 60 * 1000, LIMIT = +E.LIMIT_MS || 24 * 60 * 1000,
    // Сайт отдаёт автоматическому Chrome только P2P, поэтому сам поиск ссылок выключен (включить: SEARCH=1).
    // Компьютер обновляет плитки матчей; ссылки ставятся вручную в streams/list.json и не затираются.
    SEARCH = E.SEARCH === '1',
    CHECK = +E.CHECK_MS || (E.SEARCH === '1' ? 20000 : 60000), IDLE = +E.IDLE_MS || 10000, runStart = Date.now();
  const found = [], tries = {}, nextTry = {};
  let live = wanted.map(id => ({ id, ts: 0, title: `Матч ${id}` }));
  ctx = { found, matches: live };
  let homeByBrowser = false, lastCheck = 0, lastNonePublish = Date.now(), noneDirty = false;
  console.log(wanted.length ? `Ищу матчи: ${wanted.join(', ')}` : 'Слежу за матчами в прямом эфире 24 минуты');

  try {
    while (Date.now() - runStart < LIMIT) {
      if (!wanted.length && Date.now() - lastCheck > CHECK) {
        lastCheck = Date.now();
        let l = null;
        try { l = await fetchLive(); homeByBrowser = false; } catch (e) {
          homeByBrowser = true;
          console.log('  главная (запрос):', e.message.split('\n')[0]);
          try { l = await browserLive(); } catch (e2) { console.log('  главная (браузер):', e2.message.split('\n')[0]); }
        }
        await refreshKnown(); // ссылки, добавленные вручную на GitHub, тоже берём
        if (l) {
          const before = new Set(live.map(m => String(m.id)));
          for (const m of l) if (!before.has(String(m.id))) console.log(`  ${m.id} ${m.title}: в эфире`);
          live = l; ctx.matches = live;
          // Закончившиеся матчи убираем из найденных
          for (let i = found.length - 1; i >= 0; i--) if (!live.some(m => String(m.id) === String(found[i].id))) found.splice(i, 1);
        }
      }
      // Готовые ссылки с прошлых запусков не трогаем
      for (const m of live) {
        if (found.some(f => String(f.id) === String(m.id))) continue;
        if (known[m.id] && stillValid(known[m.id])) { found.push({ ...m, url: known[m.id] }); console.log(`  ${m.id} ${m.title}: ссылка уже есть, не трогаю`); }
      }
      const pending = live.filter(m => !found.some(f => String(f.id) === String(m.id)));
      if (wanted.length && !pending.length) break;
      const ready = !SEARCH ? [] : pending.filter(m => (nextTry[m.id] || 0) <= Date.now())
        .sort((a, b) => (tries[a.id] || 0) - (tries[b.id] || 0) || b.ts - a.ts); // сначала ещё не искавшиеся, свежие — первыми
      if (!ready.length) {
        // Chrome закрываем, когда он не нужен (главная читается без него и искать нечего)
        if ((!pending.length || !SEARCH) && !homeByBrowser) await closeBrowser();
        if (noneDirty && Date.now() - lastNonePublish > 5 * 60 * 1000) { noneDirty = false; lastNonePublish = Date.now(); writeOut(false); publish(); }
        await new Promise(r => setTimeout(r, IDLE));
        continue;
      }
      const m = ready[0];
      const n = tries[m.id] = (tries[m.id] || 0) + 1;
      // Первые два раза — по 2 открытия страницы, дальше по одному, чтобы не задерживать другие матчи
      const url = await search(m, n <= 2 ? 2 : 1);
      if (url) {
        found.push({ ...m, url });
        delete noLink[m.id];
        console.log(`  ${m.id} ${m.title}: ссылка найдена`);
        if (writeOut(false)) publish(); // сразу на страницу
      } else {
        nextTry[m.id] = Date.now() + RETRY;
        const nl = noLink[m.id] = noLink[m.id] || { first: Date.now() };
        if (Date.now() - nl.first >= GIVE_UP) nl.gaveUp = true; // только пометка на странице — искать продолжаем
        if (m.noPlayer) nl.noPlayer = true; else delete nl.noPlayer; // на странице tv.html: «нет трансляции»
        noneDirty = true;
        console.log(`  ${m.id} ${m.title}: ссылки нет${m.noPlayer ? ' (на сайте нет плеера)' : ''} (попытка ${n}), повторю через 2 минуты`);
      }
    }
  } catch (err) {
    console.error('Ошибка:', err);
  } finally {
    await closeBrowser();
  }

  writeOut(true);
  console.log(`Готово: ${found.length} из ${live.length} матчей.`);
})();
