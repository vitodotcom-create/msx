// ==UserScript==
// @name         Ссылки трансляции
// @description  Показывает адреса видеопотоков, которые страница запрашивает при запуске плеера
// @version      1.4
// @match        *://*/*
// @run-at       document-start
// @inject-into  auto
// @grant        none
// @updateURL    https://raw.githubusercontent.com/vitodotcom-create/msx/main/userscripts/stream-links.user.js
// @downloadURL  https://raw.githubusercontent.com/vitodotcom-create/msx/main/userscripts/stream-links.user.js
// ==/UserScript==

(function () {
  'use strict';

  const TAG = 'stream-links-v1';
  const isTop = window === window.top;
  const URL_RE = /\.(m3u8|mpd|mp4)(?=$|[?#&/])/i;
  const TYPE_RE = /mpegurl|dash\+xml/i;
  const seen = new Set();

  // ---------- отправка найденного адреса в главное окно ----------
  function report(raw, byType) {
    try {
      if (!raw) return;
      const url = new URL(String(raw), document.baseURI).href;
      if (!/^https?:/i.test(url) || seen.has(url)) return;
      if (!byType && !URL_RE.test(url)) return;
      seen.add(url);
      if (isTop) addLink(url);
      else window.top.postMessage({ tag: TAG, url: url }, '*');
    } catch (e) { /* неверный адрес */ }
  }

  // ---------- fetch ----------
  const origFetch = window.fetch;
  if (origFetch) {
    window.fetch = function (input) {
      report(input && input.url ? input.url : input);
      const result = origFetch.apply(this, arguments);
      result.then(function (r) {
        if (TYPE_RE.test(r.headers.get('content-type') || '')) report(r.url, true);
      }).catch(function () {});
      return result;
    };
  }

  // ---------- XMLHttpRequest ----------
  const origOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url) {
    report(url);
    this.addEventListener('load', function () {
      try {
        if (TYPE_RE.test(this.getResponseHeader('content-type') || '')) {
          report(this.responseURL || url, true);
        }
      } catch (e) { /* заголовок недоступен */ }
    });
    return origOpen.apply(this, arguments);
  };

  // ---------- журнал загрузок браузера ----------
  try {
    new PerformanceObserver(function (list) {
      list.getEntries().forEach(function (e) { report(e.name); });
    }).observe({ type: 'resource', buffered: true });
  } catch (e) { /* не поддерживается */ }

  // ---------- сам видеоэлемент (Safari играет HLS напрямую) ----------
  function scanMedia() {
    document.querySelectorAll('video, audio, video source, audio source').forEach(function (m) {
      report(m.currentSrc || m.src, /mpegurl|dash\+xml/i.test(m.type || ''));
    });
  }
  ['loadstart', 'loadedmetadata', 'play', 'playing'].forEach(function (ev) {
    document.addEventListener(ev, function (e) {
      if (e.target instanceof HTMLMediaElement) report(e.target.currentSrc || e.target.src, true);
    }, true);
  });
  setInterval(scanMedia, 1500);

  if (!isTop) return;

  // ---------- панель (только в главном окне) ----------
  const links = [];

  // ---------- общий список: ссылки со всех матчей, которые вы открыли (хранится 4 часа) ----------
  const KEY = 'stream-links-list';
  const saved = new Set();   // матчи, уже записанные с этой страницы
  function readList() {
    let a = [];
    try { a = JSON.parse(localStorage.getItem(KEY)) || []; } catch (e) { /* пусто */ }
    return a.filter(function (x) { return x && x.id && x.url && Date.now() - x.at < 4 * 3600e3; });
  }

  // ---------- названия матчей: из списка матчей на странице, иначе из заголовка страницы матча ----------
  const NKEY = 'stream-links-names';
  function readNames() {
    try { return JSON.parse(localStorage.getItem(NKEY)) || {}; } catch (e) { return {}; }
  }
  function saveName(names, id, home, away) {
    const c = function (t) { return (t || '').replace(/[|"\n]/g, ' ').replace(/\s+/g, ' ').trim(); };
    home = c(home); away = c(away);
    if (id && home && away && home.length < 50 && away.length < 50) names[id] = home + ' — ' + away;
  }
  function learnNames() {
    const names = readNames(), before = JSON.stringify(names);
    document.querySelectorAll('a.lb-fixture[href*="/match/"]').forEach(function (a) {
      const m = a.getAttribute('href').match(/\/match\/(?:[^/?#]*-)?(\d+)/);
      const h = a.querySelector('.lb-fixture__home span'), w = a.querySelector('.lb-fixture__away span');
      if (m && h && w) saveName(names, m[1], h.textContent, w.textContent);
    });
    const id = matchId();
    if (id && !names[id]) {
      const og = document.querySelector('meta[property="og:title"]'), h1 = document.querySelector('h1');
      [h1 && h1.textContent, og && og.content, document.title].some(function (t) {
        t = (t || '').replace(/\s+/g, ' ').split(/\s*[|,:•·]\s*|\s(?=\d{1,2}[. ]\S)|\s+(?:прям\S*|смотр\S*|онлайн|трансляц\S*|live|видео)(?=\s|$)/i)
          .filter(function (x) { return /\s(?:—|–|-|vs\.?)\s/i.test(x); })[0];
        const m = t && t.replace(/^\s*(?:матч|футбол)\s+/i, '').match(/^(.+?)\s(?:—|–|-|vs\.?)\s(.+)$/i);
        if (m) saveName(names, id, m[1], m[2]);
        return !!names[id];
      });
    }
    const keys = Object.keys(names);
    keys.slice(0, Math.max(0, keys.length - 300)).forEach(function (k) { delete names[k]; });
    if (JSON.stringify(names) !== before) {
      try { localStorage.setItem(NKEY, JSON.stringify(names)); } catch (e) { /* хранилище недоступно */ }
      if (host) render();
    }
    return names;
  }

  function collect(id, url, force) {
    if (!id || (!force && (saved.has(id) || !/\.m3u8(?=$|[?#&/])/i.test(url)))) return;
    saved.add(id);
    const a = readList().filter(function (x) { return x.id !== id; });
    a.push({ id: id, url: url, at: Date.now() });
    try { localStorage.setItem(KEY, JSON.stringify(a)); } catch (e) { /* хранилище недоступно */ }
  }
  // строка для заметки: ID | Команда — Команда | ссылка
  function line(id, url) { const n = learnNames()[id]; return id + ' | ' + (n ? n + ' | ' : '') + url; }
  let host, box, listEl, countEl, allEl;

  window.addEventListener('message', function (e) {
    const d = e.data;
    if (d && d.tag === TAG && typeof d.url === 'string' && /^https?:/i.test(d.url)) addLink(d.url);
  });

  // id матча берётся из адреса открытой страницы: …/match/<id>
  function matchId() {
    const m = location.pathname.match(/\/(?:match|matches|game|event)\/([^/]+)/i);
    if (m) {
      const num = m[1].match(/(\d{4,})(?!.*\d{4,})/);   // команда-команда-123456 → 123456
      if (num) return num[1];
      try { return decodeURIComponent(m[1]); } catch (e) { return m[1]; }
    }
    const q = new URLSearchParams(location.search);
    return q.get('match') || q.get('match_id') || q.get('matchId') || '';
  }

  function addLink(url) {
    if (links.length >= 40 || links.some(function (l) { return l.url === url; })) return;
    links.push({ url: url, id: matchId() });
    collect(matchId(), url);
    render();
  }

  function el(tag, css, text) {
    const n = document.createElement(tag);
    n.style.cssText = css;
    if (text) n.textContent = text;
    return n;
  }

  function build() {
    host = document.createElement('div');
    host.id = 'stream-links-panel';
    host.style.cssText = 'all:initial;position:fixed;left:10px;right:10px;bottom:90px;z-index:2147483647';
    const root = host.attachShadow({ mode: 'open' });
    box = el('div', 'font:15px -apple-system,sans-serif;background:#16181d;color:#fff;border-radius:14px;padding:12px;box-shadow:0 6px 24px rgba(0,0,0,.5)');
    const head = el('div', 'display:flex;justify-content:space-between;align-items:center');
    countEl = el('b', '');
    const hide = el('button', 'font:15px -apple-system;background:none;border:0;color:#9ab;padding:10px', 'Свернуть');
    hide.onclick = function () {
      const closed = listEl.style.display === 'none';
      listEl.style.display = closed ? 'block' : 'none';
      hide.textContent = closed ? 'Свернуть' : 'Открыть';
    };
    head.append(countEl, hide);
    listEl = el('div', 'display:block;max-height:34vh;overflow:auto');
    allEl = el('div', 'display:flex;gap:8px;margin:4px 0 10px');
    box.append(head, allEl, listEl);
    root.append(box);
  }

  function render() {
    if (!document.body) {
      document.addEventListener('DOMContentLoaded', render, { once: true });
      return;
    }
    if (!host) build();
    if (!host.isConnected) document.body.appendChild(host);
    countEl.textContent = links.length ? 'Найдено ссылок: ' + links.length : 'Скрипт работает, жду ссылку…';
    const n = readList().length;
    allEl.textContent = '';
    allEl.style.display = n ? 'flex' : 'none';
    if (n) {
      allEl.append(copyButton('Копировать все матчи: ' + n, function () {
        return readList().map(function (x) { return line(x.id, x.url); }).join('\n');
      }, '#1fa755'));
      const clear = el('button', 'font:600 14px -apple-system,sans-serif;color:#fff;border:0;border-radius:9px;padding:11px 14px;background:#3a3f4a', 'Очистить');
      clear.onclick = function () {
        try { localStorage.removeItem(KEY); } catch (e) { /* хранилище недоступно */ }
        render();
      };
      allEl.append(clear);
    }
    listEl.textContent = '';
    const names = readNames();
    links.forEach(function (link) {
      const row = el('div', 'padding:10px 0;border-top:1px solid #333');
      const idText = el('div', 'font-weight:600;margin-bottom:4px;word-break:break-all',
        link.id ? link.id + ' · ' + (names[link.id] || 'название не найдено') : 'ID матча: нет в адресе страницы');
      const txt = el('div', 'font-size:12px;color:#c5cad3;word-break:break-all;max-height:48px;overflow:hidden', link.url);
      const btns = el('div', 'display:flex;gap:8px;margin-top:8px');
      if (link.id) {
        btns.append(copyButton('ID + ссылка', function () {
          collect(link.id, link.url, true);   // выбранная вручную ссылка попадает и в общий список
          return line(link.id, link.url);
        }, '#2f7cf6'));
        btns.append(copyButton('ID', link.id, '#3a3f4a'));
      }
      btns.append(copyButton('Ссылка', link.url, link.id ? '#3a3f4a' : '#2f7cf6'));
      row.append(idText, txt, btns);
      listEl.append(row);
    });
  }

  function copyButton(label, text, color) {
    const btn = el('button', 'flex:1;font:600 14px -apple-system,sans-serif;color:#fff;border:0;border-radius:9px;padding:11px 6px;background:' + color, label);
    btn.onclick = function () {
      copy(typeof text === 'function' ? text() : text).then(function (ok) {
        btn.textContent = ok ? 'Готово ✓' : 'Ошибка';
        setTimeout(function () { btn.textContent = label; }, 1500);
      });
    };
    return btn;
  }

  // на списке матчей и в соседних вкладках показываем уже собранное
  // на странице матча панель видна сразу, даже пока ссылки нет: так понятно, что скрипт запущен
  if (readList().length || /\/match\//i.test(location.pathname)) render();
  document.addEventListener('DOMContentLoaded', learnNames);
  setTimeout(learnNames, 1500);
  setInterval(learnNames, 5000);
  window.addEventListener('storage', function (e) { if (e.key === KEY && (host || readList().length)) render(); });
  document.addEventListener('visibilitychange', function () { if (!document.hidden && readList().length) render(); });

  function copy(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(function () { return true; }, function () { return oldCopy(text); });
    }
    return Promise.resolve(oldCopy(text));
  }

  function oldCopy(text) {
    const t = document.createElement('textarea');
    t.value = text;
    t.style.cssText = 'position:fixed;top:0;opacity:0';
    document.body.appendChild(t);
    t.select();
    t.setSelectionRange(0, text.length);
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { /* запрещено */ }
    t.remove();
    return ok;
  }
})();
