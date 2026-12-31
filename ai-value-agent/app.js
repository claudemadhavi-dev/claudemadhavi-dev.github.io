import { analyze, chanceText, usd, DECISIONS, DEFAULT_SETTINGS, DESIGNS, METRICS } from "./engine.js";
import { SAMPLE } from "./sample.js";

const STORE = "ai-value-agent:v1";
const $ = (id) => document.getElementById(id);
const pct = (n, d = 0) => `${n.toFixed(d)}%`;

// Builds DOM nodes with text only, so nothing typed into a field can run as HTML.
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else if (k in node && k !== "style") node[k] = v;
    else node.setAttribute(k, v);
  }
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

const SETTING_FIELDS = [
  { key: "grossMargin", label: "Gross margin %" },
  { key: "hourlyCost", label: "Cost of a staff hour $" },
  { key: "realization", label: "Saved hours put to good use %" },
  { key: "amortizeYears", label: "Years to spread build cost" },
  { key: "scaleAt", label: "Scale at this chance of paying off %" },
  { key: "stopAt", label: "Stop at this chance %" },
  { key: "overlap", label: "Credit when two tools claim one outcome %" },
  { key: "adoptionTarget", label: "Weekly use that counts as adopted %" },
  { key: "priorRate", label: "Typical true lift, rates and dollars %" },
  { key: "priorHours", label: "Typical true cut in time %" },
];

function initiativeFields(x) {
  const rate = x.metric === "rate";
  const unit = rate ? "%" : x.metric === "hours" ? "hours" : "$";
  const before = x.design === "prepost" || x.design === "survey";
  return [
    { key: "name", label: "Name", text: true, wide: true },
    { key: "team", label: "Team", text: true },
    { key: "outcome", label: "Outcome it improves", text: true, placeholder: "Win rate" },
    { key: "design", label: "How was impact measured?", options: Object.entries(DESIGNS).map(([k, d]) => [k, d.label]), wide: true, redraw: true },
    { key: "metric", label: "What was measured?", options: Object.entries(METRICS).map(([k, m]) => [k, m.label]), wide: true, redraw: true },
    { key: "aiMean", label: `Result with AI (${unit})` },
    { key: "aiN", label: "Units with AI" },
    { key: "baseMean", label: `Result ${before ? "before" : "without"} AI (${unit})` },
    { key: "baseN", label: `Units ${before ? "before" : "without"} AI` },
    !rate && { key: "sd", label: `Standard deviation (${unit})` },
    x.design === "did" && { key: "aiPre", label: `AI group before launch (${unit})` },
    x.design === "did" && { key: "basePre", label: `Comparison before launch (${unit})` },
    x.design === "randomized" && { key: "aiShare", label: "Planned share with AI %" },
    { key: "clusterSize", label: "Units per rep, if reps were assigned" },
    x.clusterSize > 1 && { key: "icc", label: "How alike a rep's units are (0 to 1)" },
    { key: "annualUnits", label: "Units a year at full rollout" },
    rate && { key: "valuePerUnit", label: "Revenue per conversion $" },
    { key: "runCost", label: "Running cost a year $" },
    { key: "oneTimeCost", label: "One-time cost $" },
    { key: "adoption", label: "Weekly active use %" },
    { key: "quality", label: "Outputs that pass review %" },
    { key: "qualityBar", label: "Quality bar %" },
  ].filter(Boolean);
}

const sampleState = () => ({ sample: true, settings: { ...DEFAULT_SETTINGS, ...SAMPLE.settings }, initiatives: structuredClone(SAMPLE.initiatives) });
let state = load() ?? sampleState();

function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE));
    return Array.isArray(saved?.initiatives) && saved.settings ? saved : null;
  } catch { return null; }
}
function changed() {
  try { localStorage.setItem(STORE, JSON.stringify(state)); } catch { /* private browsing: keep working unsaved */ }
  renderResults();
}

function field(def, obj, onChange) {
  const update = (e) => {
    const raw = e.target.value.trim();
    obj[def.key] = def.text || def.options ? raw : raw === "" ? null : Number(raw);
    onChange(def);
  };
  const input = def.options
    ? el("select", { onchange: update }, def.options.map(([v, text]) => el("option", { value: v, selected: obj[def.key] === v }, text)))
    : el("input", {
      type: def.text ? "text" : "number", value: obj[def.key] ?? "", placeholder: def.placeholder ?? "",
      ...(def.text ? {} : { step: "any", min: "0", inputMode: "decimal" }), oninput: update,
    });
  return el("label", { className: def.wide ? "field wide" : "field" }, def.label, input);
}

function renderSettings() {
  $("settings").replaceChildren(...SETTING_FIELDS.map((f) => field(f, state.settings, changed)));
}

function initiativeItem(x, i, open) {
  const name = el("b", {}, x.name || `Initiative ${i + 1}`);
  const fields = el("div", { className: "fields" });
  const draw = () => fields.replaceChildren(...initiativeFields(x).map((f) => field(f, x, onChange)));
  const onChange = (def) => {
    name.textContent = x.name || `Initiative ${i + 1}`;
    if (def.redraw) {
      draw();
      [...fields.querySelectorAll("select")][def.key === "design" ? 0 : 1].focus();
    } else if (def.key === "clusterSize") {
      // Show or hide the one dependent field without disturbing the cursor.
      const wants = x.clusterSize > 1, has = fields.dataset.icc === "1";
      if (wants !== has) {
        draw();
        const input = [...fields.querySelectorAll("label")].find((l) => l.textContent.startsWith("Units per rep")).querySelector("input");
        input.focus();
      }
    }
    fields.dataset.icc = x.clusterSize > 1 ? "1" : "0";
    changed();
  };
  draw();
  fields.dataset.icc = x.clusterSize > 1 ? "1" : "0";
  return el("details", { className: "item", open },
    el("summary", {}, name, el("span", {}, x.team || ""), el("span", { className: "error", id: `err-${i}` })),
    el("div", { className: "body" }, fields,
      el("button", { type: "button", className: "link", onclick: () => { state.initiatives.splice(i, 1); renderInitiatives(); changed(); } }, "Remove this initiative")));
}
function renderInitiatives(openIndex = null) {
  $("initiatives").replaceChildren(...state.initiatives.map((x, i) => initiativeItem(x, i, i === openIndex)));
}

function table(head, rows) {
  return el("div", { className: "scroll" }, el("table", {},
    el("thead", {}, el("tr", {}, head.map((h) => el("th", { scope: "col" }, h)))),
    el("tbody", {}, rows.map(([first, ...rest]) => el("tr", {}, el("th", { scope: "row" }, first), rest.map((c) => el("td", {}, c)))))));
}

function niceStep(span) {
  const raw = span / 4;
  const base = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 5, 10].map((m) => m * base).find((s) => s >= raw);
}

const tip = el("div", { id: "tip", role: "status", hidden: true });
document.body.append(tip);
function showTip(text, x, y) {
  tip.textContent = text;
  tip.hidden = false;
  const box = tip.getBoundingClientRect();
  tip.style.left = `${Math.max(8, Math.min(x + 14, innerWidth - box.width - 8))}px`;
  tip.style.top = `${y + 18 + box.height > innerHeight ? y - box.height - 12 : y + 18}px`;
}
const hideTip = () => { tip.hidden = true; };

function chart(rows) {
  const measured = rows.filter((r) => r.measured);
  const reportedNet = (r) => r.reported - r.cost;
  const values = measured.flatMap((r) => [r.netLow, r.netHigh, reportedNet(r)]).concat(0);
  const rawMin = Math.min(...values), rawMax = Math.max(...values);
  const step = niceStep(rawMax - rawMin || 1);
  const min = Math.floor(rawMin / step) * step, max = Math.ceil(rawMax / step) * step;
  const at = (v) => 100 * (v - min) / (max - min);
  const ticks = [];
  for (let k = Math.round(min / step); k <= Math.round(max / step); k++) ticks.push(k * step);
  const grid = () => ticks.map((t) => el("i", { className: t === 0 ? "zero" : "", style: `left:${at(t)}%` }));

  const row = (r) => {
    const who = el("div", { className: "who" }, r.name, el("span", {}, `${DECISIONS[r.decision].label} · ${r.designLabel}`));
    if (!r.measured) return el("div", { className: "row" }, who, el("div", { className: "plot" }, grid(), el("span", { className: "none" }, "Not measured yet")));
    const text = `${r.name}\nSupported by evidence: ${usd(r.net)} a year\n95% range: ${usd(r.netLow)} to ${usd(r.netHigh)}\nAs reported: ${usd(reportedNet(r))}\nChance of covering its cost: ${chanceText(r.chance)}`;
    return el("div", { className: "row", tabIndex: 0, role: "img", "aria-label": text.replaceAll("\n", ". "),
      onpointermove: (e) => showTip(text, e.clientX, e.clientY), onpointerleave: hideTip,
      onfocus: (e) => { const b = e.target.getBoundingClientRect(); if (e.target.matches(":focus-visible")) showTip(text, b.left + b.width / 2, b.top + 20); }, onblur: hideTip },
      who, el("div", { className: "plot" }, grid(),
        el("div", { className: "range", style: `left:${at(r.netLow)}%;width:${at(r.netHigh) - at(r.netLow)}%` }),
        el("div", { className: "ring", style: `left:${at(reportedNet(r))}%` }),
        el("div", { className: "dot", style: `left:${at(r.net)}%` })));
  };
  return el("div", { className: "chart" },
    el("div", { className: "legend" },
      el("span", {}, el("span", { className: "key-dot" }), "Supported by evidence"),
      el("span", {}, el("span", { className: "key-line" }), "95% range"),
      el("span", {}, el("span", { className: "key-ring" }), "As reported")),
    rows.map(row),
    el("div", { className: "row axis", "aria-hidden": "true" }, el("div", {}),
      el("div", { className: "plot" }, ticks.map((t) => el("span", { className: [min, 0, max].includes(t) ? "" : "mid", style: `left:${at(t)}%` }, t === 0 ? "$0" : usd(t))))));
}

function resultText(x, r) {
  if (!r.measured) return "–";
  const f = (v) => x.metric === "rate" ? pct(v, 1) : x.metric === "hours" ? `${v} h` : `$${v.toLocaleString("en-US")}`;
  return `${f(x.aiMean)} vs ${f(x.baseMean)}`;
}

function caseCard(r) {
  const x = state.initiatives[r.index];
  const fact = (k, v) => v !== null && el("div", {}, el("dt", {}, k), el("dd", {}, v));
  return el("article", { className: "case" },
    el("div", { className: "top" }, el("h4", {}, r.name), el("b", {}, r.measured ? `${usd(r.net)} a year after costs` : `Costs ${usd(r.cost)} a year`)),
    el("p", { className: "why" }, r.reason),
    el("p", {}, r.next),
    el("details", {}, el("summary", {}, r.flags.length ? `Evidence and ${r.flags.length} thing${r.flags.length === 1 ? "" : "s"} to check` : "Evidence"),
      el("dl", {},
        fact("How it was measured", r.measured ? r.designLabel : "Not measured"),
        fact("With AI vs without", resultText(x, r)),
        fact("Cost a year", usd(r.cost)),
        r.measured && fact("Reported value", usd(r.reported)),
        r.measured && fact("Supported value", usd(r.value)),
        r.measured && fact("Chance of covering cost", chanceText(r.chance)),
        r.measured && r.returnPerDollar !== null && fact("Return per $1", r.returnPerDollar < 0 ? "None" : `$${r.returnPerDollar.toFixed(2)}`),
        r.measured && r.paybackMonths !== null && fact("Build cost paid back in", `${Math.max(1, Math.round(r.paybackMonths))} months`)),
      r.flags.length > 0 && el("ul", {}, r.flags.map((f) => el("li", {}, el("strong", {}, `${f.title}. `), f.detail)))));
}

function renderResults() {
  hideTip();
  $("sample-note").hidden = !state.sample;
  // A blank or negative assumption falls back to its default.
  const settings = Object.fromEntries(Object.entries(state.settings).filter(([, v]) => typeof v === "number" && v >= 0));
  const r = analyze(state.initiatives, settings);
  state.initiatives.forEach((_, i) => { const e = $(`err-${i}`); if (e) e.textContent = r.invalid.find((v) => v.index === i)?.errors[0] ?? ""; });
  if (!r.rows.length) {
    return $("results").replaceChildren(el("section", {}, el("h2", {}, "What the portfolio is worth"),
      el("p", { className: "hint" }, "Fill in an initiative below. It needs at least a yearly cost and how many units it would reach, plus the revenue per conversion if you measured a rate.")));
  }

  const p = r.portfolio;
  const measured = r.rows.filter((x) => x.measured);
  const tile = (name, value, note) => el("div", {}, el("span", { className: "name" }, name), el("b", {}, value), el("span", {}, note));
  const status = el("span", { role: "status" });
  const copy = async () => {
    try { await navigator.clipboard.writeText(r.summary); status.textContent = " Copied"; }
    catch { status.textContent = " Couldn't copy. Select the text instead."; }
  };
  const first = r.testQueue[0];

  $("results").replaceChildren(...[
    el("section", {}, el("h2", {}, "What the portfolio is worth"),
      el("p", { className: "verdict" }, measured.length
        ? `Teams report ${usd(p.reported)} a year in value. The evidence supports about ${usd(p.value)}. ${p.spendByDecision.scale > 0 ? `${pct(p.provenShare * 100)} of spend is in initiatives ready to scale.` : "Nothing is ready to scale yet."}`
        : "Nothing has been measured yet, so there is no value to report."),
      el("div", { className: "tiles" },
        tile("Yearly cost", usd(p.cost), `${p.count} initiative${p.count === 1 ? "" : "s"}`),
        tile("Reported value", measured.length ? usd(p.reported) : "–", "as teams measured it"),
        tile("Supported value", measured.length ? usd(p.value) : "–", "after allowing for weak evidence and shared credit"),
        tile("Net of cost", measured.length ? usd(p.net) : "–", measured.length ? `95% range ${usd(p.netLow)} to ${usd(p.netHigh)}` : "")),
    ),
    measured.length > 0 && el("section", {}, el("h2", {}, "Yearly value after costs"),
      el("p", { className: "hint" }, "Where the dot sits far left of the ring, the reported number is ahead of the evidence. A line that crosses zero means it might not pay off."),
      chart(r.rows),
      el("details", { className: "table-view" }, el("summary", {}, "See the numbers as a table"),
        table(["Initiative", "Decision", "Cost", "Reported", "Supported", "Net", "95% range of net", "Chance it pays"],
          r.rows.map((x) => [x.name, DECISIONS[x.decision].label, usd(x.cost), ...(x.measured ? [usd(x.reported), usd(x.value), usd(x.net), `${usd(x.netLow)} to ${usd(x.netHigh)}`, chanceText(x.chance)] : ["–", "–", "–", "–", "–"])])))),
    el("section", {}, el("h2", {}, "What to do with each one"),
      Object.entries(DECISIONS).map(([key, d]) => {
        const list = r.rows.filter((x) => x.decision === key);
        return list.length > 0 && el("div", { className: "group" },
          el("header", {}, el("h3", {}, d.label), el("span", {}, `${usd(p.spendByDecision[key])} a year. ${d.meaning}`)),
          key === "test" && list.length > 1 && first.measured && el("p", { className: "hint" }, `Start with ${first.name}. Of the tests that can finish in a reasonable time, it has the most riding on the answer.`),
          list.map(caseCard));
      })),
    el("section", {}, el("h2", {}, "Readout for leadership"),
      el("pre", { tabIndex: 0 }, r.summary),
      el("div", { className: "actions" }, el("button", { type: "button", className: "btn", onclick: copy }, "Copy readout"), status)),
  ].filter(Boolean));
}

function add() {
  state.initiatives.push({ name: "", team: "", outcome: "", design: "randomized", metric: "rate" });
  renderInitiatives(state.initiatives.length - 1);
  changed();
  $("initiatives").lastElementChild.querySelector("input").focus();
}
$("add").onclick = add;
$("clear").onclick = () => {
  state = { sample: false, settings: { ...DEFAULT_SETTINGS }, initiatives: [] };
  renderSettings();
  add();
};
$("download").onclick = () => {
  const url = URL.createObjectURL(new Blob([JSON.stringify({ settings: state.settings, initiatives: state.initiatives }, null, 2)], { type: "application/json" }));
  el("a", { href: url, download: "ai-portfolio.json" }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

$("evidence").replaceWith(table(["Evidence", "Possible bias, vs a typical true lift", "Can lead to scale"],
  Object.values(DESIGNS).map((d) => [d.label, d.bias ? `${d.bias}×` : "None", d.causal ? "Yes" : "No, test first"])));
renderSettings();
renderInitiatives();
renderResults();
