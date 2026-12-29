const { execFileSync } = require('child_process');
let chromium;
try {
  ({ chromium, devices } = require('playwright'));
} catch (firstError) {
  try {
    ({ chromium, devices } = require(require.resolve('playwright', { paths: [process.cwd()] })));
  } catch (err) {
    throw new Error('Playwright не найден. Запустите файл из папки репозитория, где он установлен, или установите пакет командой npm install playwright.');
  }
}
const fs = require('fs');
const path = require('path');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const SITE = 'https://liveball.sx';
const OUT_DIR = 'streams';
const MAX_MATCHES = 20;
const WAIT_SEC = +process.env.WAIT_SEC || 45;

const requested = process.argv.slice(2).join(',') || process.env.MATCH_ID || '';
const wanted = requested.split(/[\s,]+/).filter(Boolean);
const SEARCH = process.env.SEARCH === '1' || wanted.length > 0;

let known = {};
try { known = JSON.parse(fs.readFileSync(path.join(OUT_DIR, 'list.json'), 'utf8')); if (Array.isArray(known)) known = {}; } catch (e) {}
let noLink = {};
try { noLink = JSON.parse(fs.readFileSync(path.join(OUT_DIR, 'none.json'), 'utf8')); } catch (e) {}
const stillValid = url => { const m = url.match(/\.(\d{10})\.(\d{10})\./); return m3u8Rank(url) > 0 && (!m || +m[2] * 1000 - Date.now() > 30 * 60 * 1000); };
const DOWNLOAD_DIR = path.join(process.env.USERPROFILE || 'C:/Users/Vito0', 'Downloads');
const m3u8Rank = u => /none\.m3u8|liveball\.sx\/video\/hls\/live\/index\.m3u8/i.test(u) ? 0 : /\/live\/[^/?]+\/play\.m3u8/i.test(u) ? 4 : /play\.m3u8/i.test(u) ? 3 : /index\.m3u8/i.test(u) ? 2 : /\.m3u8/i.test(u) ? 1 : 0;
function snapshotDownloadCSVs() {
  const snapshot = new Map();
  try {
    for (const name of fs.readdirSync(DOWNLOAD_DIR)) {
      if (!/^download(?: \(\d+\))?\.csv$/i.test(name)) continue;
      const file = path.join(DOWNLOAD_DIR, name);
      const stat = fs.statSync(file);
      snapshot.set(name, `${stat.size}:${stat.mtimeMs}`);
    }
  } catch (e) {}
  return snapshot;
}
function findNewDownloadedStream(snapshot) {
  const candidates = [];
  try {
    for (const name of fs.readdirSync(DOWNLOAD_DIR)) {
      if (!/^download(?: \(\d+\))?\.csv$/i.test(name)) continue;
      const file = path.join(DOWNLOAD_DIR, name);
      const stat = fs.statSync(file);
      if (snapshot.get(name) === `${stat.size}:${stat.mtimeMs}`) continue;
      candidates.push({ file, mtimeMs: stat.mtimeMs });
    }
  } catch (e) {}
  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  for (const candidate of candidates) {
    try {
      const urls = fs.readFileSync(candidate.file, 'utf8').match(/https?:\/\/[^\s,;"'<>]+/g) || [];
      const stream = urls.map(u => u.trim()).find(u => m3u8Rank(u) >= 3);
      if (stream) return stream;
    } catch (e) {}
  }
  return '';
}

let ctx = null;
function writeOut(final) {
  if (!SEARCH) return false;
  if (!ctx) return false;
  const { found, matches } = ctx;
  if (!found.length && !Object.values(known).some(stillValid)) {
    fs.mkdirSync(OUT_DIR, { recursive: true });
    fs.writeFileSync(path.join(OUT_DIR, 'none.json'), JSON.stringify(noLink));
    console.log('Ни одной ссылки не найдено, файлы не изменены.');
    return false;
  }
  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });
  for (const [id, u] of Object.entries(known)) {
    if (!found.some(m => String(m.id) === String(id)) && stillValid(u)) {
      found.push({ id, title: `Матч ${id}`, url: u });
    }
  }
  const liveIds = new Set(matches.map(m => String(m.id)));
  for (const id of Object.keys(noLink)) if (!wanted.length && !liveIds.has(id)) delete noLink[id];
  fs.writeFileSync(path.join(OUT_DIR, 'none.json'), JSON.stringify(noLink));
  for (const m of found) fs.writeFileSync(path.join(OUT_DIR, `${m.id}.m3u8`), playlist(m.url));
  fs.writeFileSync(path.join(OUT_DIR, 'all.m3u8'),
    '#EXTM3U\n' + found.map(m => `#EXTINF:-1,${m.title || 'Матч ' + m.id}\n${m.url}\n`).join(''));
  fs.writeFileSync(path.join(OUT_DIR, 'list.json'), JSON.stringify(Object.fromEntries(found.map(m => [String(m.id), m.url]))));
  fs.writeFileSync('index.m3u8', playlist(found[0].url));
  return true;
}

const PAGES_BRANCH = 'claude/focused-ritchie-npbods';
let lbSha = null, lbLastItems = '', lbLastPush = 0, lbPending = null;
function buildLiveball(h) {
  const text = x => x.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').trim();
  const pad = n => String(n).padStart(2, '0');
  const yer = ts => new Date(ts * 1000 + 4 * 3600e3);
  const items = [];
  for (const g of h.split('<div class="lb-card lb-card--clip home-group').slice(1)) {
    const lg = g.match(/class="home-group__name[^"]*"><a[^>]*>([\s\S]*?)<\/a>/);
    const logo = g.match(/class="home-group__logo" src="([^"]+)"/);
    for (const m of g.matchAll(/<a class="lb-fixture" href="([^"]+)" data-st="(\w+)" data-ts="(\d+)"[\s\S]*?<\/a>/g)) {
      const [block, url, st] = m, ts = +m[3];
      const home = block.match(/lb-fixture__home"><span>([\s\S]*?)<\/span>/);
      const away = block.match(/lb-fixture__away">[\s\S]*?<span>([\s\S]*?)<\/span>/);
      const score = block.match(/lb-fixture__score[^>]*>([\s\S]*?)<\/span>/);
      const minute = block.match(/lb-fixture__time is-live">([\s\S]*?)<\/span>\s*\n/);
      if (!home || !away || ['ft', 'end', 'fin'].includes(st)) continue;
      const live = st === 'live', d = yer(ts);
      const when = live ? '● LIVE ' + (minute ? text(minute[1]) + ' · ' : '') + (score ? text(score[1]) : '')
        : `${pad(d.getUTCDate())}.${pad(d.getUTCMonth() + 1)} · ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
      items.push([live ? 0 : 1, ts, {
        title: `${text(home[1])} — ${text(away[1])}`,
        titleHeader: lg ? text(lg[1]) : '',
        titleFooter: when,
        image: logo ? logo[1] : null,
        imageFiller: 'smart',
        color: live ? 'msx-red' : 'msx-glass',
        action: 'link:' + new URL(url, SITE + '/').href + '#player_block',
      }]);
    }
  }
  items.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  return items.map(x => x[2]).slice(0, 60);
}

async function pushLiveballJson(h) {
  const tok = process.env.GH_TOKEN, repo = process.env.GITHUB_REPOSITORY;
  if (!tok || !repo) return;
  let items = buildLiveball(h);
  if (!items.length) {
    // матчей для плиток нет (все завершены / сегодня не играют) — показываем это, а не старый список.
    // Но только если это настоящая главная со списком матчей, а не страница-заглушка сайта.
    if (!/class="lb-fixture"/.test(h)) return;
    items = [{ title: 'Сейчас матчей нет', titleFooter: 'Новые появятся, когда сайт их выставит', icon: 'event-busy', color: 'msx-glass', action: 'link:' + SITE + '/' }];
  }
  const key = JSON.stringify(items);
  if (key === lbLastItems && Date.now() - lbLastPush < 10 * 60e3) return;
  if (Date.now() - lbLastPush < 60e3) return;
  const now = new Date(Date.now() + 4 * 3600e3);
  const stamp = `${String(now.getUTCHours()).padStart(2, '0')}:${String(now.getUTCMinutes()).padStart(2, '0')}`;
  const data = {
    type: 'list',
    headline: 'LiveBall · футбол',
    template: { type: 'separate', layout: '0,0,3,2', color: 'msx-glass' },
    items: [
      { title: 'LiveBall', titleFooter: 'Все матчи · обновлено ' + stamp, icon: 'sports-soccer', color: 'msx-blue', action: 'link:' + SITE + '/' },
      ...items,
    ],
  };
  const api = `https://api.github.com/repos/${repo}/contents/data/liveball.json`;
  const hdr = { Authorization: 'Bearer ' + tok, Accept: 'application/vnd.github+json', 'User-Agent': 'msx-scraper' };
  for (let i = 0; i < 2; i++) {
    if (!lbSha) lbSha = (await (await fetch(`${api}?ref=${encodeURIComponent(PAGES_BRANCH)}`, { headers: hdr })).json()).sha;
    const r = await fetch(api, {
      method: 'PUT',
      headers: hdr,
      body: JSON.stringify({
        message: 'liveball: update (home PC)',
        branch: PAGES_BRANCH,
        sha: lbSha,
        content: Buffer.from(JSON.stringify(data, null, 1)).toString('base64'),
        committer: { name: 'msx-bot', email: 'msx-bot@users.noreply.github.com' },
      }),
    });
    if (r.ok) {
      lbSha = (await r.json()).content.sha;
      lbLastItems = key;
      lbLastPush = Date.now();
      console.log(`  плитки матчей обновлены (${items.length})`);
      return;
    }
    lbSha = null;
    if (i) console.log('  liveball.json: HTTP ' + r.status);
  }
}

function publish() {
  if (!SEARCH) return;
  try {
    const tok = process.env.GH_TOKEN;
    if (!tok) return;
    const auth = 'AUTHORIZATION: basic ' + Buffer.from('x-access-token:' + tok).toString('base64');
    const g = (...a) => execFileSync('git', a, { stdio: 'pipe' }).toString();
    g('add', '-A', 'index.m3u8', OUT_DIR);
    try {
      g('-c', 'user.name=github-actions[bot]',
        '-c', 'user.email=github-actions[bot]@users.noreply.github.com',
        'commit', '-q', '-m', 'Update stream links');
    } catch (e) { return; }
    for (let i = 0; i < 3; i++) {
      try {
        g('-c', 'http.extraheader=' + auth, 'pull', '-q', '--rebase', '-X', 'theirs', 'origin', 'main');
        g('-c', 'http.extraheader=' + auth, 'push', '-q', 'origin', 'HEAD:main');
        console.log('  → отправлено на GitHub');
        return;
      } catch (e) {
        try { g('rebase', '--abort'); } catch (e2) {}
      }
    }
    console.log('  publish: не удалось отправить, отправлю в следующий раз');
  } catch (e) {
    console.log('  publish:', e.message.split('\n')[0]);
  }
}

const playlist = url => `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1280000\n${url}\n`;

(async () => {
  let headed = process.env.HEADED !== '0';
  const argsHeaded = ['--mute-audio', '--window-position=80,80',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows',
    '--no-first-run', '--no-default-browser-check'];
  const chromeExe = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
  const profile = 'C:/Users/Vito0/AppData/Local/ChromeIPhone';
  const profileDirectory = 'Default';
  const profileArg = '--profile-directory=' + profileDirectory;
  const iphone = devices['iPhone 13'];
  const optsFor = () => ({
    userAgent: iphone.userAgent,
    viewport: iphone.viewport,
    screen: iphone.screen,
    deviceScaleFactor: iphone.deviceScaleFactor,
    isMobile: iphone.isMobile,
    hasTouch: iphone.hasTouch,
    headless: !headed,
    args: [...(headed ? argsHeaded : ['--mute-audio']), profileArg],
    locale: 'ru-RU',
    extraHTTPHeaders: { Referer: 'https://liveball.sx/' },
  });

  let context = null, page = null, apiCount = 0, nextKick = Infinity;
  let hlsProbe = null;
  async function openBrowser() {
    if (context) return;
    const opts = optsFor();
    try {
      context = await chromium.launchPersistentContext(profile, {
        ignoreDefaultArgs: ['--disable-extensions'],
        ...opts,
        executablePath: chromeExe,
        chromiumSandbox: true,
      });
    } catch (err) {
      throw new Error('Не удалось открыть Chrome с профилем ' + profile + ' (' + profileArg + '). Если этот профиль уже открыт в Chrome, закройте его и запустите скрипт ещё раз. Причина: ' + err.message);
    }
    page = context.pages()[0] || await context.newPage();
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
      if (!window.chrome) window.chrome = { runtime: {} };

      // Diagnostic P1 mode: make Chromium take the native-HLS branch used when MSE is absent.
      if (new URL(location.href).searchParams.has('__native_hls')) {
        for (const name of ['MediaSource', 'ManagedMediaSource']) {
          try { Object.defineProperty(window, name, { configurable: true, value: undefined }); } catch (e) {}
        }
        const nativeCanPlayType = HTMLMediaElement.prototype.canPlayType;
        HTMLMediaElement.prototype.canPlayType = function (type) {
          if (/mpegurl/i.test(type)) return 'probably';
          return nativeCanPlayType.call(this, type);
        };
      }
    }).catch(() => {});
    page.on('response', r => {
      const url = r.url();
      if (url.includes('/api/c/')) apiCount++;
      if (/\/live\/[^/?]+\/play\.m3u8(?:\?|$)/i.test(url)) {
        const status = r.status();
        const contentType = r.headers()['content-type'] || '(content-type отсутствует)';
        console.log(`    [HLS] HTTP ${status} ${contentType} ${url.split('?')[0]}`);
        if (hlsProbe && status === 200 && /mpegurl/i.test(contentType)) hlsProbe.ok = true;
      }
    });
    await page.goto(SITE + '/', { waitUntil: 'domcontentloaded', timeout: 45000 });
    console.log('  (браузер открыт: ' + (headed ? 'видимый' : 'невидимый') + ', профиль ' + profileDirectory + ', данные ' + profile + ')');
  }

  async function closeBrowser() {
    if (!context) return;
    await context.close().catch(() => {});
    context = null;
    page = null;
    console.log('  (браузер закрыт)');
  }

  const decode = s => s.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();

  async function fetchLive() {
    const r = await fetch(SITE + '/', { headers: { 'User-Agent': UA, 'Accept-Language': 'ru-RU,ru;q=0.9' }, signal: AbortSignal.timeout(25000) });
    const h = await r.text();
    if (r.status === 200) lbPending = pushLiveballJson(h).catch(e => console.log('  liveball.json:', e.message));
    const all = [];
    for (const m of h.matchAll(/<a class="lb-fixture" href="([^"]+)" data-st="(\w+)"(?: data-ts="(\d+)")?([\s\S]*?)<\/a>/g)) {
      const home = decode((m[4].match(/lb-fixture__home"><span>([\s\S]*?)<\/span>/) || [])[1] || '');
      const away = decode((m[4].match(/lb-fixture__away">[\s\S]*?<span>([\s\S]*?)<\/span>/) || [])[1] || '');
      all.push({ id: m[1].split('/').pop(), st: m[2], ts: +m[3] || 0, title: home && away ? `${home} — ${away}` : '' });
    }
    if (!all.length) throw new Error(`на главной нет матчей (HTTP ${r.status}, ${h.length} байт)`);
    nextKick = Math.min(...all.filter(m => m.st !== 'live' && m.ts * 1000 > Date.now() - 5 * 60e3).map(m => m.ts * 1000), Infinity);
    return all.filter((m, i, a) => m.id && m.st === 'live' && a.findIndex(x => x.id === m.id) === i).slice(0, MAX_MATCHES);
  }

  async function browserLive() {
    await openBrowser();
    const ok = await page.waitForSelector('a.lb-fixture', { timeout: 20000 }).then(() => true).catch(() => false);
    if (!ok && !headed) {
      console.log('  главная: невидимый браузер не пустили — перехожу на Chrome');
      await closeBrowser();
      headed = true;
      return browserLive();
    }
    lbPending = pushLiveballJson(await page.content()).catch(e => console.log('  liveball.json:', e.message));
    nextKick = Math.min(Infinity, ...(await page.$$eval('a.lb-fixture:not([data-st="live"])', ls => ls.map(a => +a.getAttribute('data-ts') * 1000).filter(Boolean))).filter(t => t > Date.now() - 5 * 60e3));
    const l = await page.$$eval('a.lb-fixture[data-st="live"]', links => links.map(a => {
      const t = s => (a.querySelector(s)?.textContent || '').trim();
      const home = t('.lb-fixture__home span');
      const away = t('.lb-fixture__away span');
      return { id: a.getAttribute('href').split('/').pop(), ts: +a.getAttribute('data-ts') || 0, title: home && away ? `${home} — ${away}` : '' };
    }));
    return l.filter((m, i, a) => m.id && a.findIndex(x => x.id === m.id) === i).slice(0, MAX_MATCHES);
  }

  async function refreshKnown() {
    const repo = process.env.GITHUB_REPOSITORY;
    if (!repo) return;
    try {
      const r = await fetch(`https://raw.githubusercontent.com/${repo}/main/streams/list.json?t=${Date.now()}`, { signal: AbortSignal.timeout(15000) });
      if (!r.ok) return;
      for (const [id, u] of Object.entries(await r.json())) {
        if (typeof u === 'string' && stillValid(u) && known[id] !== u) {
          known[id] = u;
          const f = ctx && ctx.found.find(x => String(x.id) === String(id));
          if (f) f.url = u;
          console.log(`  ${id}: ссылка добавлена вручную — беру`);
        }
      }
    } catch (e) {}
  }

  const search = async (m, attempts) => {
    await openBrowser();
    let streamUrl = '';
    const hlsProbeState = { ok: false };
    hlsProbe = hlsProbeState;
    const ignoredStreamUrls = new Set();
    let activePlayer = 'P1';
    let downloadSnapshot = snapshotDownloadCSVs();
    const takeDownloadedStream = () => {
      if (streamUrl && m3u8Rank(streamUrl) >= 3) return;
      const downloaded = findNewDownloadedStream(downloadSnapshot);
      if (downloaded && !ignoredStreamUrls.has(downloaded) && (!streamUrl || m3u8Rank(downloaded) > m3u8Rank(streamUrl))) { streamUrl = downloaded; m.via = "ссылка из CSV для матча " + m.id; console.log("    (CSV ссылка привязана к ID " + m.id + ")"); }
    };
    let lastHiddenScan = 0;
    const scanHiddenM3u8 = async (force = false) => {
      if (!force && Date.now() - lastHiddenScan < 2500) return;
      lastHiddenScan = Date.now();
      try {
        const sources = [];
        for (const frame of page.frames()) {
          try {
            const text = await frame.evaluate(() => {
              const attrs = [...document.querySelectorAll('[href], [src], [data-src], [data-url], [data-stream]')]
                .flatMap(el => ['href', 'src', 'data-src', 'data-url', 'data-stream'].map(k => el.getAttribute(k)).filter(Boolean));
              const resources = performance.getEntriesByType('resource').map(x => x.name);
              return [document.documentElement?.outerHTML || '', ...attrs, ...resources].join('\n');
            });
            sources.push({ base: frame.url(), text });
          } catch (e) {}
        }
        const links = new Set();
        for (const source of sources) {
          const normalized = source.text.replace(/\\u0026/gi, '&').replace(/\\u003a/gi, ':').replace(/\\u002f/gi, '/').replace(/\\\//g, '/').replace(/&amp;/gi, '&');
          const raw = normalized.match(/(?:https?:\/\/|\/)[^\s"'<>\\]*?\.m3u8(?:\?[^\s"'<>\\]*)?/gi) || [];
          for (const item of raw) {
            try {
              const url = new URL(item, source.base).href;
              if (m3u8Rank(url) > 0 && !ignoredStreamUrls.has(url)) links.add(url);
            } catch (e) {}
          }
        }
        const candidate = [...links].sort((a, b) => m3u8Rank(b) - m3u8Rank(a))[0];
        if (candidate && (!streamUrl || m3u8Rank(candidate) > m3u8Rank(streamUrl))) {
          streamUrl = candidate;
          m.via = 'm3u8 из скрытых данных страницы или iframe';
          console.log('    (найдена m3u8 в странице/iframe)');
        }
      } catch (e) {}
    };
    let hasPlayer = false;
    const api0 = apiCount;

    const onRequest = r => {
      const u = r.url();
      if (/p2p|pugovka|\/api\/c\/|m3u8|skibid/.test(u)) console.log('    [req] ' + u.slice(0, 160));
      if (/p2p|pugovka|\/api\/c\//.test(u)) hasPlayer = true;
      if (m3u8Rank(u) > 0 && !ignoredStreamUrls.has(u)) {
        if (!streamUrl || m3u8Rank(u) > m3u8Rank(streamUrl)) { streamUrl = u; m.via = activePlayer === 'P2' ? 'резервный «Плеер 2»' : 'ссылка m3u8 из сетевого запроса'; }
      }
    };
    const clickPlayerSelector = async selectors => {
      for (const frame of page.frames()) {
        for (const selector of selectors) {
          try {
            const item = frame.locator(selector).first();
            if (await item.count() && await item.isVisible()) {
              await item.click({ timeout: 2000 });
              return true;
            }
          } catch (e) {}
        }
      }
      return false;
    };
    const clickAccessibleButton = async (name, label) => {
      for (const frame of page.frames()) {
        try {
          const item = frame.getByRole('button', { name }).first();
          if (await item.count() && await item.isVisible()) {
            await item.click({ timeout: 4000 });
            console.log(`    (клик: ${label}, фрейм ${frame.url().slice(0, 100)})`);
            return true;
          }
        } catch (e) {}
      }
      return false;
    };
    const clickPlay = async (label = 'Play') => {
      if (await clickAccessibleButton(/воспроизвести|play/i, label)) return true;
      const selectors = [
        '#player .lb-play', '.lb-play', '[class~="lb-play"]',
        'button[aria-label*="play" i]', '[role="button"][aria-label*="play" i]',
        'button[title*="play" i]', '[role="button"][title*="play" i]',
        'button:has-text("Play")', '[role="button"]:has-text("Play")',
        'button:has-text("Воспроизвести")', '[role="button"]:has-text("Воспроизвести")',
      ];
      for (const frame of page.frames()) {
        for (const selector of selectors) {
          try {
            const item = frame.locator(selector).first();
            if (await item.count() && await item.isVisible()) {
              await item.click({ timeout: 3000 });
              console.log(`    (клик: ${label}, фрейм ${frame.url().slice(0, 100)})`);
              return true;
            }
          } catch (e) {}
        }
      }
      return false;
    };
    const clickSkip = async () => {
      if (await clickAccessibleButton(/пропустить|skip/i, 'Пропустить')) return true;
      for (const frame of page.frames()) {
        try {
          const item = frame.locator("button:has-text('Пропустить'), button:has-text('Skip'), [role='button']:has-text('Пропустить'), [class*=skip], [class*=Skip]").first();
          if (await item.count() && await item.isVisible()) {
            await item.click({ timeout: 3000 });
            return true;
          }
        } catch (e) {}
      }
      return false;
    };
    const pickPlayer2 = async () => {
      activePlayer = 'P2';
      const clicked = await clickPlayerSelector([
        '[data-p2o="1"]', '[p2o="1"]',
        'button:has-text("Плеер 2")', 'button:has-text("Player 2")',
      ]);
      if (clicked) console.log('    (переключился на «Плеер 2»)');
      else console.log('    (кнопка «Плеер 2» не найдена)');
      return clicked;
    };
    const hasStreamError = async () => {
      try {
        const text = await page.locator('body').innerText({ timeout: 2000 });
        return /Трансляция не загрузилась|Источник не ответил или прервался/i.test(text);
      } catch (e) { return false; }
    };
    context.on('request', onRequest);

    try {
      for (let attempt = 1; attempt <= attempts && !streamUrl; attempt++) {
        activePlayer = 'P1';
        if (attempt > 1) console.log(`  ${m.id}: повторная попытка`);
        // Request the P1 player directly. The site otherwise redirects this profile to ?p2o=1.
        await page.goto(`${SITE}/match/${m.id}?p1o=1&__native_hls=1`, { waitUntil: 'domcontentloaded', timeout: 45000 });
        try {
          await page.locator('#player_block').scrollIntoViewIfNeeded({ timeout: 10000 });
          console.log('    (прокрутил к блоку плеера)');
        } catch (e) {}
        await page.waitForTimeout(1000);
        takeDownloadedStream();
        await scanHiddenM3u8(true);

        // 0) «Плеер 1» — обычный поток со ссылкой index.m3u8. «Плеер 2» — P2P (запросы /k/… без ссылки),
        //    и профиль браузера может запомнить его выбор, поэтому явно выбираем «Плеер 1».
        const pickPlayer1 = async () => {
          activePlayer = 'P1';
          const clicked = await clickPlayerSelector([
            '[data-p1o="1"]', '[p1o="1"]',
            '[data-p2o="0"]', '[p2o="0"]',
            'button:has-text("Плеер 1")', 'button:has-text("Player 1")',
          ]);
          if (clicked) console.log('    (выбран «Плеер 1»)');
          else console.log('    (кнопка «Плеер 1» не найдена в доступных фреймах)');
          return clicked;
        };
        if (await pickPlayer1()) { await page.waitForTimeout(1500); await scanHiddenM3u8(true); }

        // Play control can appear late and can live inside a player iframe.
        let playClicked = false;
        const playDeadline = Date.now() + 15000;
        while (Date.now() < playDeadline && !playClicked && !streamUrl) {
          playClicked = await clickPlay();
          if (!playClicked) await page.waitForTimeout(500);
        }
        if (!playClicked) {
          const frameInfo = page.frames().map(f => f.url().slice(0, 100)).join(' | ');
          console.log(`    (кнопка Play не найдена; фреймы: ${frameInfo || 'нет'})`);
        }

        await scanHiddenM3u8(true);
        // 2) Ждём появления «Пропустить» до 30 сек, клик один раз
        let skipClicked = false;
        const skipDeadline = Date.now() + 30000;
        while (Date.now() < skipDeadline && !streamUrl && !skipClicked) {
          if (await hasStreamError()) break;
          takeDownloadedStream();
          await scanHiddenM3u8();
          await page.waitForTimeout(500);
          if (await clickSkip()) {
            skipClicked = true;
            console.log('    (нажал «Пропустить»)');
          }
        }
        if (!skipClicked) console.log('    («Пропустить» не появилась)');

        // 3) Ждём m3u8 до 60 сек; через 15 сек без ссылки ещё раз «Плеер 1» и Play
        const deadline = Date.now() + 60000;
        let replayed = false;
        while (Date.now() < deadline && !streamUrl) {
          if (await hasStreamError()) break;
          takeDownloadedStream();
          await scanHiddenM3u8();
          await page.waitForTimeout(500);
          if (!replayed && deadline - Date.now() < 45000) {
            replayed = true;
            if (await pickPlayer1()) {
              await page.waitForTimeout(1500);
              await clickPlay('Play после «Плеер 1»');
            }
          }
        }
      }
    } catch (err) {
      console.log(`  ${m.id}: ошибка — ${err.message.split('\n')[0]}`);
      if (/closed|crash|Target page/i.test(err.message)) {
        try { await closeBrowser(); } catch (e2) {}
      }
    }

    if (streamUrl) await page.waitForTimeout(2500);
    if (await hasStreamError() && !hlsProbeState.ok) {
      if (streamUrl) ignoredStreamUrls.add(streamUrl);
      streamUrl = '';
      downloadSnapshot = snapshotDownloadCSVs();
      console.log('    (P1 показал ошибку; пробую «Плеер 2»)');
      await page.goto(`${SITE}/match/${m.id}?p2o=1`, { waitUntil: 'domcontentloaded', timeout: 45000 });
      try { await page.locator('#player_block').scrollIntoViewIfNeeded({ timeout: 10000 }); } catch (e) {}
      await page.waitForTimeout(1000);
      if (await pickPlayer2()) {
        await page.waitForTimeout(1000);
        await clickPlay('Play после «Плеер 2»');
        const fallbackDeadline = Date.now() + 20000;
        while (Date.now() < fallbackDeadline && !streamUrl) {
          takeDownloadedStream();
          await scanHiddenM3u8();
          await page.waitForTimeout(500);
        }
        if (streamUrl) {
          await page.waitForTimeout(2500);
          if (await hasStreamError()) {
            ignoredStreamUrls.add(streamUrl);
            streamUrl = '';
            console.log('    (P2 тоже показал ошибку)');
          }
        }
      }
    }
    if (context) context.off('request', onRequest);
    hlsProbe = null;
    takeDownloadedStream();
    await scanHiddenM3u8(true);
    m.noPlayer = !streamUrl && !hasPlayer && apiCount === api0;
    return streamUrl;
  };

  for (const [id, v] of Object.entries(noLink)) if (typeof v === 'number') noLink[id] = { first: v };
  const E = process.env;
  const GIVE_UP = +E.GIVE_UP_MS || 15 * 60 * 1000;
  const RETRY = +E.RETRY_MS || 2 * 60 * 1000;
  const LIMIT = +E.LIMIT_MS || 24 * 60 * 1000;
  const CHECK = +E.CHECK_MS || (SEARCH ? 20000 : 60000);
  const IDLE = +E.IDLE_MS || 10000;
  const MAX_TRIES = +E.MAX_TRIES || 2;   // за один запуск ищем каждый матч не больше 2 раз
  const runStart = Date.now();
  const found = [], tries = {}, nextTry = {};
  let live = wanted.map(id => ({ id, ts: 0, title: `Матч ${id}` }));
  ctx = { found, matches: live };
  let homeByBrowser = false, lastCheck = 0;
  console.log(wanted.length ? `Ищу матчи: ${wanted.join(', ')}` : 'Слежу за матчами в прямом эфире 24 минуты');

  try {
    await openBrowser();
    while (Date.now() - runStart < LIMIT) {
      if (!wanted.length && Date.now() - lastCheck > CHECK) {
        lastCheck = Date.now();
        let l = null;
        try {
          if (homeByBrowser) throw new Error('skip');   // сайт уже не отдал главную простым запросом — до конца запуска сразу браузер
          l = await fetchLive();
        } catch (e) {
          if (!homeByBrowser) console.log('  главная (запрос):', e.message.split('\n')[0], '— дальше беру главную через браузер');
          homeByBrowser = true;
          try { l = await browserLive(); } catch (e2) { console.log('  главная (браузер):', e2.message.split('\n')[0]); }
        }
        if (l && !wanted.length && !l.length) {
          // ждём только если ближайший матч начнётся до конца этого запуска, иначе выходим (следующий запуск подхватит)
          if (nextKick - Date.now() > LIMIT - (Date.now() - runStart)) { console.log('  в эфире сейчас нет матчей — завершаю запуск'); break; }
          if (!global.__waitMsg) { global.__waitMsg = 1; console.log(`  в эфире нет матчей, ближайший начнётся через ${Math.max(0, Math.round((nextKick - Date.now()) / 60e3))} мин — жду`); }
        }
        await refreshKnown();
        if (l) {
          const before = new Set(live.map(m => String(m.id)));
          for (const m of l) if (!before.has(String(m.id))) console.log(`  ${m.id} ${m.title}: в эфире`);
          live = l;
          ctx.matches = live;
          for (let i = found.length - 1; i >= 0; i--) {
            if (!live.some(m => String(m.id) === String(found[i].id))) found.splice(i, 1);
          }
        }
      }

      for (const m of live) {
        if (found.some(f => String(f.id) === String(m.id))) continue;
        if (known[m.id] && stillValid(known[m.id]) && !wanted.includes(String(m.id))) {
          found.push({ ...m, url: known[m.id] });
          console.log(`  ${m.id} ${m.title}: ссылка уже есть, не трогаю`);
        }
      }

      const pending = live.filter(m => !found.some(f => String(f.id) === String(m.id)));
      if (wanted.length && !pending.length) break;

      const ready = !SEARCH ? [] : pending
        .filter(m => (tries[m.id] || 0) < MAX_TRIES && (nextTry[m.id] || 0) <= Date.now())
        .sort((a, b) => (tries[a.id] || 0) - (tries[b.id] || 0) || b.ts - a.ts);

      if (!ready.length) {
        if ((!pending.length || !SEARCH) && !homeByBrowser && process.env.HEADED === '0') await closeBrowser();
        await new Promise(r => setTimeout(r, IDLE));
        continue;
      }

      const m = ready[0];
      const n = tries[m.id] = (tries[m.id] || 0) + 1;
      const url = await search(m, 1);
      if (url) {
        found.push({ ...m, url });
        delete noLink[m.id];
        console.log(`  ${m.id} ${m.title}: ссылка найдена — ${m.via || 'способ не определён'}`);
        if (writeOut(false)) publish();
      } else {
        nextTry[m.id] = Date.now() + RETRY;
        const nl = noLink[m.id] = noLink[m.id] || { first: Date.now() };
        if (Date.now() - nl.first >= GIVE_UP) nl.gaveUp = true;
        if (m.noPlayer) nl.noPlayer = true; else delete nl.noPlayer;
        console.log(`  ${m.id} ${m.title}: ссылки нет${m.noPlayer ? ' (на сайте нет плеера)' : ''} (попытка ${n}), ${n < MAX_TRIES ? 'повторю через 2 минуты' : 'больше в этом запуске не ищу'}`);
      }
    }
  } catch (err) {
    console.error('Ошибка:', err);
  } finally {
    try { await lbPending; } catch (e) {}   // плитки успевают отправиться до выхода
    await closeBrowser();
  }

  writeOut(true);
  console.log(`Готово: ${found.length} из ${live.length} матчей.`);
})();

