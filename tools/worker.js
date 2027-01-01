// Помощник для Cloudflare Workers: по запросу со страницы tv.html запускает обновления на GitHub.
// Ключ GitHub хранится в секрете GH_TOKEN (Settings → Variables and Secrets), в коде его нет.
const REPO = "vitodotcom-create/msx";
const JOBS = [
  { name: "liveball", wf: "liveball.yml", gap: 120 }, // LiveBall: не чаще раза в 2 минуты
  { name: "shows", wf: "shows.yml", gap: 3600 },   // сериалы и отметки MyShows: не чаще раза в час
  { name: "epg", wf: "epg.yml", gap: 21600 },      // программа передач: не чаще раза в 6 часов
  { name: "streams", wf: "main.yml", gap: 600 },     // ссылки на потоки (компьютер в Ереване): не чаще раза в 10 минут
];

// Запуск обновлений на GitHub (общий для страницы и для расписания Cloudflare).
async function kick(env, force) {
  const gh = (path, opt = {}) => fetch(`https://api.github.com/repos/${REPO}/actions/${path}`, {
    ...opt,
    headers: { "Authorization": `Bearer ${env.GH_TOKEN}`, "Accept": "application/vnd.github+json",
               "User-Agent": "msx-liveball-helper", ...(opt.headers || {}) },
  });
  const out = {};
  for (const j of JOBS) {
    try {
      const runs = await (await gh(`workflows/${j.wf}/runs?per_page=1`)).json();
      const last = runs.workflow_runs && runs.workflow_runs[0];
      const age = last ? (Date.now() - Date.parse(last.created_at)) / 1000 : 1e9;
      // Запуск, который «висит» дольше часа (компьютер был выключен), не считаем — ставим новый
      const stuck = last && last.status !== "completed" && age > 3600;
      if (last && !stuck && (last.status !== "completed" || (age < j.gap && !(force && j.name !== "shows")))) { out[j.name] = "recent"; continue; }
      const r = await gh(`workflows/${j.wf}/dispatches`, { method: "POST", body: JSON.stringify({ ref: "main" }),
                                                        headers: { "Content-Type": "application/json" } });
      out[j.name] = r.status === 204 ? "started" : "error " + r.status;
    } catch (e) {
      out[j.name] = "error";
    }
  }
  return out;
}

export default {
  // Расписание Cloudflare (каждые 2 минуты): всё обновляется само, даже если tv.html никто не открыл
  async scheduled(event, env, ctx) {
    ctx.waitUntil(kick(env, false));
  },

  async fetch(req, env) {
    const cors = { "Access-Control-Allow-Origin": "*", "Content-Type": "application/json; charset=utf-8" };
    // ?yt=1 — идёт ли сейчас прямая трансляция на YouTube-канале парламента Армении.
    // 1) страница /live канала; 2) если YouTube отдал не её (например, окно согласия в Европе) —
    //    RSS канала + проверка последних видео через внутренний API плеера YouTube.
    const qs = new URL(req.url).searchParams;
    // ?s=list|names|none — файлы ссылок на потоки матчей из ветки main (запасной путь, если телевизор не достаёт до GitHub напрямую)
    const s = qs.get("s");
    if (s) {
      if (!/^(list|names|none)$/.test(s)) return new Response("{}", { status: 404, headers: cors });
      const r = await fetch(`https://raw.githubusercontent.com/${REPO}/main/streams/${s}.json?t=${Date.now()}`, { cf: { cacheTtl: 0 } });
      return new Response(r.ok ? await r.text() : "{}", { status: r.ok ? 200 : 404, headers: { ...cors, "Cache-Control": "no-store" } });
    }
    if (qs.get("yt")) {
      const CH = "UCnbiSB0cBe9AngwbcdwWzng";
      const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36";
      const hdr = { "User-Agent": UA, "Accept-Language": "hy,ru;q=0.8,en;q=0.6", "Cookie": "SOCS=CAI; CONSENT=YES+1" };
      const out = { live: false };
      const dbg = [];
      try {
        const h = await (await fetch("https://www.youtube.com/@ParliamentofArmenia/live", { headers: hdr })).text();
        const id = (h.match(/<link rel="canonical" href="https:\/\/www\.youtube\.com\/watch\?v=([\w-]{11})"/) || [])[1];
        dbg.push("live-page " + h.length + " " + (id || "-") + " " + /"isLiveNow":true/.test(h));
        if (id && /"isLiveNow":true/.test(h)) {
          out.live = true; out.id = id;
          out.title = ((h.match(/<meta name="title" content="([^"]*)"/) || [])[1] || "").replace(/&amp;/g, "&").replace(/&quot;/g, '"');
        }
      } catch (e) { dbg.push("live-page error " + e); }
      if (!out.live) {
        try {
          const x = await (await fetch("https://www.youtube.com/feeds/videos.xml?channel_id=" + CH, { headers: hdr })).text();
          const ids = [...x.matchAll(/<yt:videoId>([\w-]{11})<\/yt:videoId>/g)].map(m => m[1]).slice(0, 3);
          dbg.push("rss " + ids.join(","));
          for (const vid of ids) {
            const r = await fetch("https://www.youtube.com/youtubei/v1/player?prettyPrint=false", {
              method: "POST", headers: { ...hdr, "Content-Type": "application/json" },
              body: JSON.stringify({ videoId: vid, context: { client: { clientName: "WEB", clientVersion: "2.20261210.10.00", hl: "hy" } } }),
            });
            const j = await r.json();
            const vd = j.videoDetails || {}, lb = ((j.microformat || {}).playerMicroformatRenderer || {}).liveBroadcastDetails || {};
            dbg.push(vid + " isLive=" + vd.isLive + " now=" + lb.isLiveNow);
            if (vd.isLive === true || lb.isLiveNow === true) { out.live = true; out.id = vid; out.title = vd.title || ""; break; }
          }
        } catch (e) { dbg.push("rss error " + e); }
      }
      if (qs.get("dbg")) out.dbg = dbg;
      return new Response(JSON.stringify(out), { headers: { ...cors, "Cache-Control": "max-age=60" } });
    }
    const out = await kick(env, !!qs.get("force"));
    out.status = out.liveball; // для старой версии страницы
    return new Response(JSON.stringify(out), { headers: cors });
  },
};
