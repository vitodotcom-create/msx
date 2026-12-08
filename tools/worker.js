// Помощник для Cloudflare Workers: по запросу со страницы tv.html запускает обновление LiveBall на GitHub.
// Ключ GitHub хранится в секрете GH_TOKEN (Settings → Variables and Secrets), в коде его нет.
const REPO = "vitodotcom-create/msx";
const WF = "liveball.yml";
const GAP = 120; // секунд: не чаще одного запуска за 2 минуты

export default {
  async fetch(req, env) {
    const cors = { "Access-Control-Allow-Origin": "*", "Content-Type": "application/json; charset=utf-8" };
    const gh = (path, opt = {}) => fetch(`https://api.github.com/repos/${REPO}/actions/${path}`, {
      ...opt,
      headers: { "Authorization": `Bearer ${env.GH_TOKEN}`, "Accept": "application/vnd.github+json",
                 "User-Agent": "msx-liveball-helper", ...(opt.headers || {}) },
    });
    try {
      const runs = await (await gh(`workflows/${WF}/runs?per_page=1`)).json();
      const last = runs.workflow_runs && runs.workflow_runs[0];
      const age = last ? (Date.now() - Date.parse(last.created_at)) / 1000 : 1e9;
      if (last && (last.status !== "completed" || age < GAP)) {
        return new Response(JSON.stringify({ status: "recent", age: Math.round(age) }), { headers: cors });
      }
      const r = await gh(`workflows/${WF}/dispatches`, { method: "POST", body: JSON.stringify({ ref: "main" }),
                                                      headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify({ status: r.status === 204 ? "started" : "error", code: r.status }), { headers: cors });
    } catch (e) {
      return new Response(JSON.stringify({ status: "error", message: String(e) }), { status: 500, headers: cors });
    }
  },
};
