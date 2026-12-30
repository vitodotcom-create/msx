// Решает на сервере GitHub, нужен ли сейчас домашний компьютер (раньше это делал сам runner).
// Сайт не открывает: время матчей берёт из data/liveball.json — его же показывает tv.html.
const fs = require('fs');
const REPO = process.env.GITHUB_REPOSITORY || 'vitodotcom-create/msx';
const BRANCH = 'claude/focused-ritchie-npbods';
const MIN = 60e3;
const BEFORE = 5 * MIN;         // включаемся за 5 минут до начала
const DURATION = 150 * MIN;     // матч с перерывом и добавленным временем
const STALE = 6 * 60 * MIN;     // список матчей старше 6 часов — его пора обновить

// «30.12 · 21:45» (Ереван, UTC+4) → время; год — ближайший к сейчас (важно на Новый год)
function kickoff(s, now) {
  const m = /(\d{2})\.(\d{2}) · (\d{2}):(\d{2})/.exec(s || '');
  if (!m) return null;
  const y = new Date(now).getUTCFullYear();
  return [y - 1, y, y + 1].map(v => Date.UTC(v, +m[2] - 1, +m[1], +m[3] - 4, +m[4]))
    .sort((a, b) => Math.abs(a - now) - Math.abs(b - now))[0];
}

function decide(items, updated, now, links = {}) {
  if (now - updated > STALE) return { run: true, why: 'список матчей старше 6 часов — обновить' };
  const active = items.filter(i => {
    const f = i.titleFooter || '';
    const id = ((i.action || '').match(/\/match\/(\d+)/) || [])[1];
    if (id && links[id]) return false;   // ссылка уже стоит — компьютер для этого матча не нужен
    if (i.ts) return now >= i.ts * 1000 - BEFORE && now <= i.ts * 1000 + DURATION;
    if (f.includes('LIVE')) return now < updated + DURATION;
    const t = kickoff(f, now);
    return t !== null && now >= t - BEFORE && now <= t + DURATION;
  });
  return active.length
    ? { run: true, why: 'матчи: ' + active.map(i => i.title).join(', ') }
    : { run: false, why: 'нет матчей без ссылки — компьютер не нужен' };
}

async function main() {
  let r;
  if (process.env.MATCH_ID) r = { run: true, why: 'запуск вручную: ' + process.env.MATCH_ID.replace(/[^\d, ]/g, '') };
  else {
    const h = { Authorization: 'Bearer ' + process.env.GH_TOKEN, 'User-Agent': 'msx-plan' };
    const api = async p => {
      const x = await fetch(`https://api.github.com/repos/${REPO}/${p}`, { headers: h });
      if (!x.ok) throw new Error(`GitHub HTTP ${x.status}`);
      return x.json();
    };
    const ref = encodeURIComponent(BRANCH);
    const [c] = await api(`commits?sha=${ref}&path=data/liveball.json&per_page=1`);
    const file = await api(`contents/data/liveball.json?ref=${ref}`);
    const data = JSON.parse(Buffer.from(file.content, 'base64').toString('utf8'));
    r = decide(data.items || [], data.listAt ? data.listAt * 1000 : Date.parse(c.commit.committer.date), Date.now(),
      JSON.parse(fs.readFileSync('streams/list.json', 'utf8')));
  }
  console.log((r.run ? 'Запускаю компьютер — ' : 'Не запускаю — ') + r.why);
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `run=${r.run}\n`);
}

module.exports = { decide, kickoff };
if (require.main === module) main().catch(e => { console.error(e.message); process.exit(1); });
