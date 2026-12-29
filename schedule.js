const fs = require('fs');
const path = require('path');

const SITE = 'https://liveball.sx';
const SCHEDULE_FILE = path.join(__dirname, 'match-schedule.json');
const YEREVAN = 'Asia/Yerevan';
const WINDOW_MS = 5 * 60 * 1000;

function localDate(ms) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: YEREVAN,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(ms)).map(p => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function writeOutput(values) {
  const output = process.env.GITHUB_OUTPUT;
  if (!output) return;
  fs.appendFileSync(output, Object.entries(values).map(([k, v]) => `${k}=${v}`).join('\n') + '\n');
}

async function scan() {
  const { chromium } = require('playwright');
  const chromeExe = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
  const profile = 'C:/Users/Vito0/AppData/Local/ChromeIPhone';
  const profileArg = '--profile-directory=Default';
  const headed = process.env.HEADED !== '0';

  let context;
  try {
    context = await chromium.launchPersistentContext(profile, {
      executablePath: chromeExe,
      headless: !headed,
      ignoreDefaultArgs: ['--disable-extensions'],
      args: [profileArg, '--no-first-run', '--no-default-browser-check'],
      locale: 'ru-RU',
    });
    const page = context.pages()[0] || await context.newPage();
    await page.goto(SITE + '/', { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForSelector('a.lb-fixture', { timeout: 30000 });

    const matches = await page.$$eval('a.lb-fixture', links => links.map(a => {
      const text = s => (a.querySelector(s)?.textContent || '').trim();
      return {
        id: a.getAttribute('href')?.split('/').pop() || '',
        status: a.getAttribute('data-st') || '',
        kickoff: Number(a.getAttribute('data-ts')) || 0,
        title: [text('.lb-fixture__home span'), text('.lb-fixture__away span')].filter(Boolean).join(' — '),
      };
    })).then(rows => rows.filter(m => m.id && m.kickoff));

    const today = localDate(Date.now());
    const todays = matches.filter(m =>
      localDate(m.kickoff * 1000) === today &&
      !['ft', 'end', 'fin'].includes(m.status.toLowerCase())
    ).sort((a, b) => a.kickoff - b.kickoff);

    const data = { date: today, scannedAt: new Date().toISOString(), matches: todays };
    fs.writeFileSync(SCHEDULE_FILE, JSON.stringify(data, null, 2) + '\n');
    console.log(`Расписание на ${today} сохранено: матчей ${todays.length}`);
  } finally {
    if (context) await context.close().catch(() => {});
  }
}

function gate() {
  const now = Date.now();
  let schedule;
  try {
    schedule = JSON.parse(fs.readFileSync(SCHEDULE_FILE, 'utf8'));
  } catch {
    console.log('Расписание на сегодня не найдено — Playwright не запускаю.');
    writeOutput({ run: 'false', limit_ms: '0' });
    return;
  }

  const today = localDate(now);
  if (schedule.date !== today || !Array.isArray(schedule.matches)) {
    console.log('Снимок расписания устарел — Playwright не запускаю.');
    writeOutput({ run: 'false', limit_ms: '0' });
    return;
  }

  let linked = {};
  try {
    linked = JSON.parse(fs.readFileSync(path.join(__dirname, 'streams', 'list.json'), 'utf8'));
  } catch {}

  const active = schedule.matches.filter(m => {
    if (!m || !m.id || !Number.isFinite(Number(m.kickoff))) return false;
    if (typeof linked[m.id] === 'string' && linked[m.id].trim()) return false;
    const kickoff = Number(m.kickoff) * 1000;
    return now >= kickoff - WINDOW_MS && now <= kickoff + WINDOW_MS;
  });

  if (!active.length) {
    console.log('Нет матчей без ссылки в окне −5…+5 минут — Playwright не запускаю.');
    writeOutput({ run: 'false', limit_ms: '0' });
    return;
  }

  const stopAt = Math.max(...active.map(m => Number(m.kickoff) * 1000 + WINDOW_MS));
  const limit = Math.max(1000, stopAt - now);
  console.log('Окно матча: ' + active.map(m => `${m.id} ${m.title || ''}`.trim()).join(', '));
  writeOutput({ run: 'true', limit_ms: String(limit) });
}

(async () => {
  try {
    if (process.argv[2] === 'scan') await scan();
    else if (process.argv[2] === 'gate') gate();
    else throw new Error('Use: node schedule.js scan|gate');
  } catch (err) {
    console.error(err.message || err);
    process.exitCode = 1;
  }
})();
