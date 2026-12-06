// Minimal single-page UI. No framework, no build step.

export const UI_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ES|QL agent</title>
<style>
  :root { color-scheme: light dark; font-family: system-ui, sans-serif; }
  body { max-width: 960px; margin: 2rem auto; padding: 0 1rem; line-height: 1.5; }
  textarea, input, select, button { font: inherit; }
  textarea { width: 100%; min-height: 4.5rem; box-sizing: border-box; }
  .row { display: flex; gap: .75rem; align-items: center; flex-wrap: wrap; margin: .5rem 0; }
  pre { background: color-mix(in srgb, currentColor 8%, transparent); padding: .75rem; overflow-x: auto; border-radius: 6px; }
  table { border-collapse: collapse; width: 100%; font-size: .9rem; }
  th, td { border-bottom: 1px solid color-mix(in srgb, currentColor 20%, transparent); padding: .3rem .5rem; text-align: left; }
  .muted { opacity: .7; font-size: .9rem; }
  .error { color: #c0392b; }
</style>
</head>
<body>
<h1>Ask your Elasticsearch data</h1>
<div class="row">
  <label>Token <input id="token" type="password" size="28" autocomplete="off"></label>
  <label>Index <select id="index"></select></label>
  <label>Model <select id="model"></select></label>
</div>
<textarea id="q" placeholder="e.g. Which carrier had the highest average delay?"></textarea>
<div class="row"><button id="go">Ask</button><span id="status" class="muted"></span></div>
<div id="out"></div>
<script>
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
$("token").value = localStorage.getItem("esqlAgentToken") || "";
$("token").addEventListener("change", () => localStorage.setItem("esqlAgentToken", $("token").value));

fetch("/api/config").then((r) => r.json()).then((cfg) => {
  $("model").innerHTML = cfg.models.map((m) => "<option" + (m === cfg.defaultModel ? " selected" : "") + ">" + esc(m) + "</option>").join("");
  $("index").innerHTML = cfg.indices.map((i) => "<option>" + esc(i) + "</option>").join("");
});

function render(r) {
  let html = "";
  if (r.error) html += '<p class="error">' + esc(r.error) + "</p>";
  if (r.answerable === false) html += "<p><b>Can't answer from this data:</b> " + esc(r.notes || "") + "</p>";
  if (r.answer) html += "<p>" + esc(r.answer) + "</p>";
  if (r.esql) html += "<pre>" + esc(r.esql) + "</pre>";
  if (r.columns) {
    html += "<table><thead><tr>" + r.columns.map((c) => "<th>" + esc(c.name) + "</th>").join("") + "</tr></thead><tbody>";
    html += r.values.slice(0, 200).map((row) => "<tr>" + row.map((v) => "<td>" + esc(v === null ? "null" : typeof v === "object" ? JSON.stringify(v) : v) + "</td>").join("") + "</tr>").join("");
    html += "</tbody></table>";
    if (r.values.length > 200) html += '<p class="muted">Showing 200 of ' + r.values.length + " rows.</p>";
  }
  if (r.attempts && r.attempts.length) {
    html += '<details><summary class="muted">' + r.attempts.length + " repaired attempt(s)</summary>" +
      r.attempts.map((a) => "<pre>" + esc(a.esql) + "\\n\\n-> " + esc(a.stage + ": " + a.error) + "</pre>").join("") + "</details>";
  }
  if (r.usage) {
    html += '<p class="muted">' + esc(r.model) + " | " + r.latencyMs + " ms | tokens in " + r.usage.input +
      " (cache read " + r.usage.cacheRead + ", write " + r.usage.cacheWrite + "), out " + r.usage.output + "</p>";
  }
  $("out").innerHTML = html;
}

async function go() {
  const question = $("q").value.trim();
  if (!question) return;
  $("go").disabled = true; $("status").textContent = "Thinking...";
  try {
    const res = await fetch("/api/ask", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + $("token").value },
      body: JSON.stringify({ question, index: $("index").value, model: $("model").value }),
    });
    render(await res.json());
  } catch (e) {
    render({ error: String(e) });
  } finally {
    $("go").disabled = false; $("status").textContent = "";
  }
}
$("go").addEventListener("click", go);
$("q").addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) go(); });
</script>
</body>
</html>`;
