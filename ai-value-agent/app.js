import { analyze, chanceText, usd, DECISIONS, DEFAULT_SETTINGS, DESIGNS, LINKS, METRICS, MOTIONS } from "./engine.js";
import { SAMPLE } from "./sample.js";

const STORE = "ai-value-agent:v2";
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
  { key: "yearsCounted", label: "Years of revenue per contract" },
  { key: "hourlyCost", label: "Cost of a seller's hour $" },
  { key: "realization", label: "Saved hours put to good use %" },
  { key: "amortizeYears", label: "Years to spread build cost" },
  { key: "scaleAt", label: "Scale at this chance of paying off %" },
  { key: "stopAt", label: "Stop at this chance %" },
  { key: "overlap", label: "Credit when two workflows claim one outcome %" },
  { key: "adoptionTarget", label: "Weekly use that counts as adopted %" },
  { key: "priorRate", label: "Typical true lift in sales results %" },
  { key: "priorHours", label: "Typical true cut in hours %" },
];

function workflowFields(x) {
  const rate = x.metric === "rate";
  const unit = rate ? "%" : x.metric === "amount" ? "$" : x.metric;
  const before = x.design === "prepost" || x.design === "survey";
  return [
    { key: "name", label: "Name", text: true, wide: true },
    { key: "motion", label: "Sales motion", options: MOTIONS.map((m) => [m, m]) },
    { key: "outcome", label: "Sales result it should move", text: true, placeholder: "Win rate" },
    { key: "behavior", label: "What should sellers do differently?", text: true, wide: true, placeholder: "Next meeting booked before the call ends" },
    { key: "behaviorAi", label: "Do it with AI %" },
    { key: "behaviorBase", label: "Do it without AI %" },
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
    (rate || x.metric === "days") && { key: "valuePerUnit", label: "Yearly revenue per win $" },
    { key: "lagDays", label: "Days until the result shows" },
    { key: "runCost", label: "Running cost a year $" },
    { key: "oneTimeCost", label: "Product team build cost $" },
    { key: "adoption", label: "Sellers using it weekly %" },
    { key: "quality", label: "Outputs that pass review %" },
    { key: "qualityBar", label: "Quality bar %" },
  ].filter(Boolean);
}

const sampleState = () => ({ sample: true, settings: { ...DEFAULT_SETTINGS, ...SAMPLE.settings }, workflows: structuredClone(SAMPLE.workflows) });
let state = load() ?? sampleState();

function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE));
    return Array.isArray(saved?.workflows) && saved.settings ? saved : null;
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

function workflowItem(x, i, open) {
  const name = el("b", {}, x.name || `Workflow ${i + 1}`);
  const fields = el("div", { className: "fields" });
  const draw = () => fields.replaceChildren(...workflowFields(x).map((f) => field(f, x, onChange)));
  const select = (key) => [...fields.querySelectorAll("select")][["motion", "design", "metric"].indexOf(key)];
  const onChange = (def) => {
    name.textContent = x.name || `Workflow ${i + 1}`;
    if (def.redraw) {
      draw();
      select(def.key).focus();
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
    el("summary", {}, name, el("span", {}, x.motion || ""), el("span", { className: "error", id: `err-${i}` })),
    el("div", { className: "body" }, fields,
      el("button", { type: "button", className: "link", onclick: () => { state.workflows.splice(i, 1); renderWorkflows(); changed(); } }, "Remove this workflow")));
}
function renderWorkflows(openIndex = null) {
  $("workflows").replaceChildren(...state.workflows.map((x, i) => workflowItem(x, i, i === openIndex)));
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
    const who = el("div", { className: "who" }, r.name, el("span", {}, `${DECISIONS[r.decision].label}${r.measured ? ` · ${r.designLabel}` : ""}`));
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

const inUnits = (x, v) => x.metric === "rate" ? pct(v, 1) : x.metric === "amount" ? `$${v.toLocaleString("en-US", { maximumFractionDigits: 0 })}` : `${Number(v.toFixed(1))} ${x.metric}`;

const STATE = { yes: ["✓", "Holds"], unclear: ["~", "Unclear"], no: ["✕", "Breaks"], missing: ["–", "Missing"] };
function chainTable(rows) {
  const keys = Object.keys(LINKS);
  return el("div", { className: "scroll chain" }, el("table", {},
    el("thead", {}, el("tr", {}, el("th", { scope: "col" }, "Workflow"), keys.map((k) => el("th", { scope: "col" }, LINKS[k].label, el("span", {}, LINKS[k].asks))))),
    el("tbody", {}, rows.map((r) => {
      const weakest = keys.find((k) => r.chain[k].state !== "yes");
      return el("tr", {}, el("th", { scope: "row" }, r.name, el("span", {}, r.motion)),
        keys.map((k) => {
          const { state: s, text } = r.chain[k];
          return el("td", { className: `${s}${k === weakest ? " first" : ""}` },
            el("i", { "aria-hidden": "true" }, STATE[s][0]), el("span", { className: "sr" }, `${STATE[s][1]}: `), text);
        }));
    }))));
}

function caseCard(r) {
  const x = state.workflows[r.index];
  const fact = (k, v) => v !== null && el("div", {}, el("dt", {}, k), el("dd", {}, v));
  return el("article", { className: "case" },
    el("div", { className: "top" }, el("h4", {}, r.name), el("b", {}, r.measured ? `${usd(r.net)} a year after costs` : `Costs ${usd(r.cost)} a year`)),
    el("p", { className: "why" }, r.reason),
    !r.plan && el("p", {}, r.next),
    r.plan && el("ol", {}, r.plan.map((step) => el("li", {}, step))),
    el("details", {}, el("summary", {}, r.flags.length ? `Evidence and ${r.flags.length} thing${r.flags.length === 1 ? "" : "s"} to check` : "Evidence"),
      el("dl", {},
        fact("How it was measured", r.measured ? r.designLabel : "Not measured"),
        r.measured && fact("With AI vs without", `${inUnits(x, x.aiMean)} vs ${inUnits(x, x.baseMean)}`),
        fact("Needed to break even", r.breakEvenResult !== null ? inUnits(x, r.breakEvenResult) : null),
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
  const r = analyze(state.workflows, settings);
  state.workflows.forEach((_, i) => { const e = $(`err-${i}`); if (e) e.textContent = r.invalid.find((v) => v.index === i)?.errors[0] ?? ""; });
  if (!r.rows.length) {
    return $("results").replaceChildren(el("section", {}, el("h2", {}, "What the workflows are worth"),
      el("p", { className: "hint" }, "Fill in a workflow below. It needs at least a yearly cost, how many units it would reach, and what a win is worth. If it hasn't launched, enter today's result and you'll get a measurement plan.")));
  }

  const p = r.portfolio;
  const measured = r.rows.filter((x) => x.measured);
  const tile = (name, value, note) => el("div", {}, el("span", { className: "name" }, name), el("b", {}, value), el("span", {}, note));
  const status = el("span", { role: "status" });
  const copy = async () => {
    try { await navigator.clipboard.writeText(r.summary); status.textContent = " Copied"; }
    catch { status.textContent = " Couldn't copy. Select the text instead."; }
  };
  const first = r.testQueue.find((x) => x.measured);

  $("results").replaceChildren(...[
    el("section", {}, el("h2", {}, "What the workflows are worth"),
      el("p", { className: "verdict" }, measured.length
        ? `Taken at face value, these workflows bring in ${usd(p.reported)} a year. The evidence supports about ${usd(p.value)}. ${p.spendByDecision.scale > 0 ? `${pct(p.provenShare * 100)} of spend is in workflows ready to scale.` : "Nothing is ready to scale yet."}`
        : "Nothing has been measured against a comparison yet, so there is no value to report."),
      el("div", { className: "tiles" },
        tile("Yearly cost", usd(p.cost), `to build and run ${p.count} workflow${p.count === 1 ? "" : "s"}`),
        tile("Reported value", measured.length ? usd(p.reported) : "–", "measured lift, taken at face value"),
        tile("Supported value", measured.length ? usd(p.value) : "–", "after allowing for weak evidence and shared credit"),
        tile("Net of cost", measured.length ? usd(p.net) : "–", measured.length ? `95% range ${usd(p.netLow)} to ${usd(p.netHigh)}` : "")),
    ),
    el("section", {}, el("h2", {}, "Where the value stops"),
      el("p", { className: "hint" }, "A workflow creates value only if every link holds. The first weak link tells the product team what to fix."),
      chainTable(r.rows)),
    measured.length > 0 && el("section", {}, el("h2", {}, "Yearly value after costs"),
      el("p", { className: "hint" }, "Where the dot sits far left of the ring, the reported number is ahead of the evidence. A line that crosses zero means it might not pay off."),
      chart(r.rows),
      el("details", { className: "table-view" }, el("summary", {}, "See the numbers as a table"),
        table(["Workflow", "Decision", "Cost", "Reported", "Supported", "Net", "95% range of net", "Chance it pays"],
          r.rows.map((x) => [x.name, DECISIONS[x.decision].label, usd(x.cost), ...(x.measured ? [usd(x.reported), usd(x.value), usd(x.net), `${usd(x.netLow)} to ${usd(x.netHigh)}`, chanceText(x.chance)] : ["–", "–", "–", "–", "–"])])))),
    el("section", {}, el("h2", {}, "What to do with each one"),
      Object.entries(DECISIONS).map(([key, d]) => {
        const list = r.rows.filter((x) => x.decision === key);
        return list.length > 0 && el("div", { className: "group" },
          el("header", {}, el("h3", {}, d.label), el("span", {}, `${usd(p.spendByDecision[key])} a year. ${d.meaning}`)),
          key === "test" && list.length > 1 && first?.test && el("p", { className: "hint" }, `Of the workflows already in use, test ${first.name} first. It has the most riding on the answer.`),
          list.map(caseCard));
      })),
    el("section", {}, el("h2", {}, "Readout for leadership"),
      el("pre", { tabIndex: 0 }, r.summary),
      el("div", { className: "actions" }, el("button", { type: "button", className: "btn", onclick: copy }, "Copy readout"), status)),
  ].filter(Boolean));
}

function add() {
  state.workflows.push({ name: "", motion: "New business", behavior: "", outcome: "", design: "randomized", metric: "rate" });
  renderWorkflows(state.workflows.length - 1);
  changed();
  $("workflows").lastElementChild.querySelector("input").focus();
}
$("add").onclick = add;
$("clear").onclick = () => {
  state = { sample: false, settings: { ...DEFAULT_SETTINGS }, workflows: [] };
  renderSettings();
  add();
};
$("download").onclick = () => {
  const url = URL.createObjectURL(new Blob([JSON.stringify({ settings: state.settings, workflows: state.workflows }, null, 2)], { type: "application/json" }));
  el("a", { href: url, download: "ai-workflows.json" }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

$("evidence").replaceWith(table(["Evidence", "Possible bias, vs a typical true lift", "Can lead to scale"],
  Object.values(DESIGNS).map((d) => [d.label, d.bias ? `${d.bias}×` : "None", d.causal ? "Yes" : "No, test first"])));
renderSettings();
renderWorkflows();
renderResults();
