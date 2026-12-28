const { execFileSync } = require('child_process');
const { chromium } = require('playwright');
let chromium;
try {
  ({ chromium } = require('playwright'));
} catch (firstError) {
  try {
    ({ chromium } = require(require.resolve('playwright', { paths: [process.cwd()] })));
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
const stillValid = url => { const m = url.match(/\.(\d{10})\.(\d{10})\./); return !m || +m[2] * 1000 - Date.now() > 30 * 60 * 1000; };
const DOWNLOAD_DIR = path.join(process.env.USERPROFILE || 'C:/Users/Vito0', 'Downloads');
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
