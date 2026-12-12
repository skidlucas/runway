// Draws two benchmark results side by side in one HTML page, with no dependency: the build
// sizes, then each page's load and server times, then the interactions.
// Usage: node scripts/bench/report.mjs [before] [after]   (labels of files in results/)
import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

const [beforeLabel = "before", afterLabel = "after"] = process.argv.slice(2)
const dir = join(import.meta.dirname, "results")
const read = (label) => JSON.parse(readFileSync(join(dir, `${label}.json`), "utf8"))
const data = { before: read(beforeLabel), after: read(afterLabel) }

const html = `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Runway : React → effect/ui, avant / après</title>
<style>
.viz-root {
  color-scheme: light;
  --page: #f9f9f9; --surface-1: #ffffff; --text-primary: #191919; --text-secondary: #666666;
  --grid: #e7e7e7; --axis: #c2c2c2; --border: rgba(11,11,11,0.10);
  --good: #006c10; --bad: #b3261e;
  --series-1: #257de0; --series-2: #f47230;
}
@media (prefers-color-scheme: dark) {
  :root:where(:not([data-theme="light"])) .viz-root {
    color-scheme: dark;
    --page: #0b0b0b; --surface-1: #191919; --text-primary: #efefef; --text-secondary: #9c9c9c;
    --grid: #303030; --axis: #474747; --border: rgba(255,255,255,0.10);
    --good: #53c556; --bad: #eb6263;
    --series-1: #338ced; --series-2: #e76624;
  }
}
* { box-sizing: border-box; }
body { margin: 0; }
.viz-root { background: var(--page); color: var(--text-primary); font: 14px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; min-height: 100vh; padding: 32px 24px 48px; }
.wrap { max-width: 1040px; margin: 0 auto; display: flex; flex-direction: column; gap: 20px; }
h1 { font-size: 22px; margin: 0; font-weight: 600; }
h2 { font-size: 15px; margin: 0 0 4px; font-weight: 600; }
.sub { color: var(--text-secondary); margin: 2px 0 0; }
.card { background: var(--surface-1); border: 1px solid var(--border); border-radius: 12px; padding: 18px 20px; }
.tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; }
.tile .label { color: var(--text-secondary); font-size: 13px; }
.tile .value { font-size: 26px; font-weight: 600; margin-top: 4px; }
.tile .from { color: var(--text-secondary); font-size: 13px; }
.delta { font-weight: 600; }
.delta.good { color: var(--good); } .delta.bad { color: var(--bad); }
.head { display: flex; justify-content: space-between; align-items: flex-end; gap: 16px; flex-wrap: wrap; margin-bottom: 12px; }
.legend { display: flex; gap: 16px; color: var(--text-secondary); font-size: 13px; }
.legend span::before { content: ""; display: inline-block; width: 10px; height: 10px; border-radius: 3px; margin-right: 6px; vertical-align: -1px; background: var(--c); }
.seg { display: inline-flex; border: 1px solid var(--border); border-radius: 8px; padding: 2px; gap: 2px; flex-wrap: wrap; }
.seg button { font: inherit; font-size: 13px; border: 0; background: none; color: var(--text-secondary); padding: 5px 10px; border-radius: 6px; cursor: pointer; }
.seg button[aria-pressed="true"] { background: var(--text-primary); color: var(--surface-1); }
svg { display: block; width: 100%; overflow: visible; }
svg text { fill: var(--text-secondary); font-size: 12px; font-variant-numeric: tabular-nums; }
svg .row-label { fill: var(--text-primary); font-size: 13px; }
svg .value { fill: var(--text-primary); }
.tip { position: fixed; pointer-events: none; background: var(--surface-1); border: 1px solid var(--border); border-radius: 8px; padding: 8px 10px; font-size: 13px; box-shadow: 0 4px 16px rgba(0,0,0,.12); display: none; z-index: 10; }
.tip .t { color: var(--text-secondary); margin-bottom: 4px; }
.tip .r { display: flex; align-items: center; gap: 8px; }
.tip .r i { width: 12px; height: 2px; background: var(--c); border-radius: 1px; }
.tip .r b { font-variant-numeric: tabular-nums; }
details { color: var(--text-secondary); }
details summary { cursor: pointer; }
table { border-collapse: collapse; width: 100%; margin-top: 10px; font-size: 13px; color: var(--text-primary); font-variant-numeric: tabular-nums; }
th, td { text-align: right; padding: 5px 8px; border-bottom: 1px solid var(--grid); }
th:first-child, td:first-child { text-align: left; }
th { color: var(--text-secondary); font-weight: 500; }
.note { color: var(--text-secondary); font-size: 13px; margin: 0; }
</style>
</head>
<body>
<div class="viz-root">
<div class="wrap">
  <div>
    <h1>Runway : React → effect/ui, avant / après</h1>
    <p class="sub" id="meta"></p>
  </div>
  <div class="tiles" id="tiles"></div>
  <div class="card">
    <div class="head">
      <div><h2 id="pages-title"></h2><p class="sub" id="pages-sub"></p></div>
      <div class="legend"><span style="--c: var(--series-1)">Avant (React)</span><span style="--c: var(--series-2)">Après (effect/ui)</span></div>
    </div>
    <div class="seg" id="metric" role="group" aria-label="Mesure"></div>
    <div id="pages-chart" style="margin-top: 14px"></div>
    <details><summary>Tableau</summary><div id="pages-table"></div></details>
  </div>
  <div class="card">
    <div class="head">
      <div><h2>Interactions</h2><p class="sub">Médiane, page déjà chargée : de l'action jusqu'au résultat affiché.</p></div>
      <div class="legend"><span style="--c: var(--series-1)">Avant (React)</span><span style="--c: var(--series-2)">Après (effect/ui)</span></div>
    </div>
    <div id="interactions-chart"></div>
    <details><summary>Tableau</summary><div id="interactions-table"></div></details>
  </div>
  <p class="note">Build de production servi par workerd (Miniflare) en local, Chromium headless, cache vide à chaque chargement. Médiane de <span id="runs"></span> mesures par point. « CPU ×4 » ralentit le processeur du navigateur quatre fois, pour approcher un téléphone d'entrée de gamme.</p>
</div>
</div>
<div class="tip" id="tip"></div>
<script type="application/json" id="data">${JSON.stringify(data).replaceAll("<", "\\u003c")}</script>
<script>
const { before, after } = JSON.parse(document.getElementById("data").textContent)
const PAGES = Object.keys(before.load)
const NAMES = { "/budget": "Budget", "/accounts": "Comptes", "/register": "Opérations d'un compte", "/dashboard": "Tableau de bord", "/forecast": "Prévisions", "/schedules": "Échéancier", "/insights": "Analyses", "/wealth": "Patrimoine", "/settings/categories": "Catégories" }
const nf = (d) => new Intl.NumberFormat("fr-FR", { maximumFractionDigits: d, minimumFractionDigits: d })
const ms = (v) => nf(v < 10 ? 1 : 0).format(v) + " ms"
const kb = (v) => nf(v < 100 * 1024 ? 1 : 0).format(v / 1024) + " ko"
const el = (tag, attrs = {}, text) => {
  const node = document.createElementNS(tag === "svg" || ["g", "rect", "line", "text", "path"].includes(tag) ? "http://www.w3.org/2000/svg" : "http://www.w3.org/1999/xhtml", tag)
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v)
  if (text !== undefined) node.textContent = text
  return node
}
const change = (b, a) => (a - b) / b
const pct = (r) => (r > 0 ? "+" : r < 0 ? "−" : "") + nf(0).format(Math.abs(r) * 100) + " %"

document.getElementById("meta").textContent =
  "Avant : " + new Date(before.at).toLocaleString("fr-FR", { dateStyle: "medium", timeStyle: "short" }) +
  " · Après : " + new Date(after.at).toLocaleString("fr-FR", { dateStyle: "medium", timeStyle: "short" }) +
  " · plus bas = mieux, partout"
document.getElementById("runs").textContent = after.runs

// Tiles: what ships and the typical page, summed or taken as the median over the pages.
const median = (xs) => { const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 }
const tiles = [
  ["JavaScript du navigateur (gzip)", before.build.clientJs.gzip, after.build.clientJs.gzip, kb],
  ["Worker serveur (gzip)", before.build.worker.gzip, after.build.worker.gzip, kb],
  ["Page interactive, médiane des pages", median(PAGES.map((p) => before.load[p].hydrated)), median(PAGES.map((p) => after.load[p].hydrated)), ms],
  ["Page interactive à CPU ×4, médiane", median(PAGES.map((p) => before.loadSlowCpu[p].hydrated)), median(PAGES.map((p) => after.loadSlowCpu[p].hydrated)), ms],
]
const tileRoot = document.getElementById("tiles")
for (const [label, b, a, fmt] of tiles) {
  const r = change(b, a)
  const tile = el("div", { class: "card tile" })
  tile.append(el("div", { class: "label" }, label), el("div", { class: "value" }, fmt(a)))
  const from = el("div", { class: "from" })
  from.append(el("span", { class: "delta " + (r <= 0 ? "good" : "bad") }, (r <= 0 ? "▼ " : "▲ ") + pct(r)), document.createTextNode(" contre " + fmt(b) + " avant"))
  tile.append(from)
  tileRoot.append(tile)
}

const tip = document.getElementById("tip")
const showTip = (event, title, rows) => {
  tip.replaceChildren(el("div", { class: "t" }, title))
  for (const [name, color, value] of rows) {
    const r = el("div", { class: "r" })
    const key = el("i"); key.style.setProperty("--c", color)
    r.append(key, el("b", {}, value), el("span", {}, name))
    tip.append(r)
  }
  tip.style.display = "block"
  const x = Math.min(event.clientX + 14, innerWidth - tip.offsetWidth - 8)
  tip.style.left = x + "px"
  tip.style.top = event.clientY + 14 + "px"
}
const hideTip = () => (tip.style.display = "none")

// Horizontal grouped bars: one row per item, the "before" bar above the "after" bar.
const groupedBars = (root, rows, fmt) => {
  const width = root.clientWidth || 900
  const labelW = Math.min(190, width * 0.32), valueW = 64, bar = 12, gap = 2, rowH = 2 * bar + gap + 16
  const plotW = Math.max(80, width - labelW - valueW)
  const max = Math.max(...rows.flatMap((r) => [r.before, r.after]))
  const step = niceStep(max)
  const top = Math.ceil(max / step) * step
  const x = (v) => (v / top) * plotW
  const height = rows.length * rowH + 22
  const svg = el("svg", { viewBox: "0 0 " + width + " " + height, height, role: "img", "aria-label": "Avant et après par élément" })
  for (let t = 0; t <= top + 1e-9; t += step) {
    svg.append(el("line", { x1: labelW + x(t), x2: labelW + x(t), y1: 0, y2: height - 20, stroke: t === 0 ? "var(--axis)" : "var(--grid)", "stroke-width": 1 }))
    svg.append(el("text", { x: labelW + x(t), y: height - 4, "text-anchor": "middle" }, fmt(t)))
  }
  rows.forEach((row, i) => {
    const y = i * rowH + 6
    const g = el("g", { tabindex: 0 })
    g.append(el("rect", { x: 0, y: y - 4, width, height: rowH, fill: "transparent" }))
    g.append(el("text", { class: "row-label", x: labelW - 10, y: y + bar + 4, "text-anchor": "end" }, row.label))
    for (const [k, color, off] of [["before", "var(--series-1)", 0], ["after", "var(--series-2)", bar + gap]]) {
      const w = Math.max(1, x(row[k]))
      g.append(el("path", { d: roundedEnd(labelW, y + off, w, bar), fill: color }))
      g.append(el("text", { class: k === "after" ? "value" : "", x: labelW + w + 6, y: y + off + bar - 2 }, fmt(row[k])))
    }
    const rows2 = [["Avant (React)", "var(--series-1)", fmt(row.before)], ["Après (effect/ui)", "var(--series-2)", fmt(row.after)]]
    const title = row.label + " · " + pct(change(row.before, row.after))
    g.addEventListener("pointermove", (e) => showTip(e, title, rows2))
    g.addEventListener("pointerleave", hideTip)
    g.addEventListener("focus", () => { const b = g.getBoundingClientRect(); showTip({ clientX: b.left + labelW, clientY: b.bottom }, title, rows2) })
    g.addEventListener("blur", hideTip)
    svg.append(g)
  })
  root.replaceChildren(svg)
}
const roundedEnd = (x, y, w, h) => {
  const r = Math.min(4, w, h / 2)
  return "M" + x + "," + y + "h" + (w - r) + "a" + r + "," + r + " 0 0 1 " + r + "," + r + "v" + (h - 2 * r) + "a" + r + "," + r + " 0 0 1 " + -r + "," + r + "h" + (r - w) + "z"
}
const niceStep = (max) => {
  const raw = max / 4, p = 10 ** Math.floor(Math.log10(raw)), n = raw / p
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p
}
const table = (root, head, rows) => {
  const t = el("table")
  const tr = el("tr"); for (const h of head) tr.append(el("th", {}, h)); t.append(tr)
  for (const r of rows) { const row = el("tr"); for (const c of r) row.append(el("td", {}, c)); t.append(row) }
  root.replaceChildren(t)
}

const METRICS = [
  { id: "hydrated", label: "Page interactive", sub: "Du début de la navigation jusqu'à la page utilisable, cache vide.", get: (r, p) => r.load[p].hydrated, fmt: ms },
  { id: "slow", label: "Interactive à CPU ×4", sub: "La même mesure avec un processeur quatre fois plus lent.", get: (r, p) => r.loadSlowCpu[p].hydrated, fmt: ms },
  { id: "ssr", label: "Rendu serveur", sub: "Temps pour recevoir tout le HTML de la page, isolate déjà chaud.", get: (r, p) => r.ssr[p].ms, fmt: ms },
  { id: "js", label: "JavaScript téléchargé", sub: "Octets de JavaScript transférés pour afficher la page, compressés.", get: (r, p) => r.load[p].jsTransferred, fmt: kb },
  { id: "html", label: "HTML (gzip)", sub: "Taille du document HTML compressé.", get: (r, p) => r.ssr[p].htmlGzip, fmt: kb },
]
const metricRoot = document.getElementById("metric")
let current = METRICS[0]
const drawPages = () => {
  document.getElementById("pages-title").textContent = current.label + ", par page"
  document.getElementById("pages-sub").textContent = current.sub
  for (const b of metricRoot.children) b.setAttribute("aria-pressed", String(b.dataset.id === current.id))
  const rows = PAGES.map((p) => ({ label: NAMES[p] ?? p, before: current.get(before, p), after: current.get(after, p) }))
  groupedBars(document.getElementById("pages-chart"), rows, current.fmt)
  table(document.getElementById("pages-table"), ["Page", "Avant", "Après", "Écart"], rows.map((r) => [r.label, current.fmt(r.before), current.fmt(r.after), pct(change(r.before, r.after))]))
}
for (const m of METRICS) {
  const b = el("button", { type: "button", "data-id": m.id }, m.label)
  b.addEventListener("click", () => { current = m; drawPages() })
  metricRoot.append(b)
}

const INTERACTIONS = [["budgetEdit", "Saisir un budget"], ["registerOpen", "Ouvrir les opérations d'un compte"], ["entryDialog", "Ouvrir la saisie d'une opération"]]
const drawInteractions = () => {
  const rows = INTERACTIONS.map(([k, label]) => ({ label, before: before.interactions[k], after: after.interactions[k] }))
  groupedBars(document.getElementById("interactions-chart"), rows, ms)
  table(document.getElementById("interactions-table"), ["Interaction", "Avant", "Après", "Écart"], rows.map((r) => [r.label, ms(r.before), ms(r.after), pct(change(r.before, r.after))]))
}
const draw = () => { drawPages(); drawInteractions() }
draw()
addEventListener("resize", draw)
</script>
</body>
</html>
`
const out = join(dir, "report.html")
writeFileSync(out, html)
console.log(`wrote ${out}`)
