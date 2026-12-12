// Помощник для Cloudflare Workers: по запросу со страницы tv.html запускает обновления на GitHub.
// Ключ GitHub хранится в секрете GH_TOKEN (Settings → Variables and Secrets), в коде его нет.
const REPO = "vitodotcom-create/msx";
const JOBS = [
  { name: "liveball", wf: "liveball.yml", gap: 120 }, // LiveBall: не чаще раза в 2 минуты
  { name: "shows", wf: "shows.yml", gap: 3600 },      // сериалы и отметки MyShows: не чаще раза в час
  { name: "streams", wf: "main.yml", gap: 600 },     // ссылки на потоки (компьютер в Ереване): не чаще раза в 10 минут
];

export default {
  async fetch(req, env) {
    const cors = { "Access-Control-Allow-Origin": "*", "Content-Type": "application/json; charset=utf-8" };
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
        if (last && (last.status !== "completed" || age < j.gap)) { out[j.name] = "recent"; continue; }
        const r = await gh(`workflows/${j.wf}/dispatches`, { method: "POST", body: JSON.stringify({ ref: "main" }),
                                                          headers: { "Content-Type": "application/json" } });
        out[j.name] = r.status === 204 ? "started" : "error " + r.status;
      } catch (e) {
        out[j.name] = "error";
      }
    }
    out.status = out.liveball; // для старой версии страницы
    return new Response(JSON.stringify(out), { headers: cors });
  },
};
