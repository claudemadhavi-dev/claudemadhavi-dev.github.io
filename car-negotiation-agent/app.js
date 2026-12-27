import { analyze, DEFAULT_SETTINGS } from "./engine.js";
import { SAMPLE } from "./sample.js";

const STORE = "car-negotiation-agent:v1";
const $ = (id) => document.getElementById(id);
const usd = (n) => (n === null ? "–" : `${n < 0 ? "-" : ""}$${Math.abs(Math.round(n)).toLocaleString("en-US")}`);

// Builds DOM nodes with text only, so nothing typed into a field can run as HTML.
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else if (k in node) node[k] = v;
    else node.setAttribute(k, v);
  }
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

const SETTING_FIELDS = [
  { key: "vehicle", label: "Car and trim", text: true, wide: true },
  { key: "state", label: "State", text: true, placeholder: "CA" },
  { key: "taxRate", label: "Sales tax %" },
  { key: "leaseTax", label: "Tax on a lease", options: [["payment", "On each payment"], ["price", "On the full price"]] },
  { key: "milesPerYear", label: "Miles you drive a year" },
  { key: "horizon", label: "If you buy, months you'd keep it" },
  { key: "resalePct", label: "Worth then, % of MSRP" },
  { key: "benchmarkMF", label: "Best money factor you know of" },
  { key: "benchmarkAPR", label: "Your pre-approved loan APR %" },
  { key: "openingGapPct", label: "Extra % off to open with" },
];
const COMMON = [
  { key: "dealer", label: "Dealer", text: true },
  { key: "msrp", label: "MSRP $" },
  { key: "price", label: "Selling price $ (before rebates)" },
  { key: "rebates", label: "Rebates $" },
  { key: "docFee", label: "Doc fee $" },
  { key: "addOns", label: "Dealer add-ons $" },
  { key: "govFees", label: "Registration and title $" },
  { key: "term", label: "Months" },
  { key: "quotedMonthly", label: "Quoted monthly $ (with tax)" },
];
const QUOTE_FIELDS = {
  lease: [...COMMON,
    { key: "down", label: "Cash down $ (not first payment)" },
    { key: "moneyFactor", label: "Money factor" },
    { key: "residualPct", label: "Residual % of MSRP" },
    { key: "acquisitionFee", label: "Acquisition fee $" },
    { key: "dispositionFee", label: "Disposition fee $" },
    { key: "milesAllowed", label: "Miles allowed a year" },
    { key: "excessMileFee", label: "Charge per extra mile $" },
  ],
  finance: [...COMMON,
    { key: "down", label: "Cash down and trade-in $" },
    { key: "apr", label: "APR %" },
  ],
};

const sampleState = () => ({ sample: true, ...structuredClone(SAMPLE) });
let state = load() ?? sampleState();

function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE));
    return Array.isArray(saved?.quotes) && saved.settings ? saved : null;
  } catch { return null; }
}
function save() {
  try { localStorage.setItem(STORE, JSON.stringify(state)); } catch { /* private browsing: keep working unsaved */ }
}

function field(def, obj, onChange) {
  const update = (e) => {
    const raw = e.target.value.trim();
    obj[def.key] = def.text || def.options ? raw : raw === "" ? null : Number(raw);
    onChange();
  };
  const input = def.options
    ? el("select", { onchange: update }, def.options.map(([v, text]) => el("option", { value: v, selected: obj[def.key] === v }, text)))
    : el("input", {
      type: def.text ? "text" : "number", value: obj[def.key] ?? "", placeholder: def.placeholder ?? "",
      ...(def.text ? {} : { step: "any", min: "0", inputMode: "decimal" }), oninput: update,
    });
  return el("label", { className: def.wide ? "field wide" : "field" }, def.label, input);
}

function changed() {
  save();
  renderResults();
}

function renderSettings() {
  $("settings").replaceChildren(...SETTING_FIELDS.map((f) => field(f, state.settings, changed)));
}

function renderQuotes(openIndex = null) {
  $("quotes").replaceChildren(...state.quotes.map((q, i) => {
    const name = el("b", {}, q.dealer || `Quote ${i + 1}`);
    const retitle = () => { name.textContent = q.dealer || `Quote ${i + 1}`; changed(); };
    return el("details", { className: "quote", open: i === openIndex },
      el("summary", {}, name, el("span", {}, q.type === "lease" ? "Lease" : "Loan"), el("span", { className: "error", id: `err-${i}` })),
      el("div", { className: "body" },
        el("div", { className: "fields" }, QUOTE_FIELDS[q.type].map((f) => field(f, q, f.key === "dealer" ? retitle : changed))),
        el("button", { type: "button", className: "link", onclick: () => { state.quotes.splice(i, 1); renderQuotes(); changed(); } }, "Remove this quote")));
  }));
}

function table(r) {
  const cols = [...r.ranked, ...r.unranked];
  const cheapest = r.ranked[0];
  const row = (label, get, cls = "") => el("tr", { className: cls }, el("th", { scope: "row" }, label),
    cols.map((c) => el("td", { className: cls === "key" && c === cheapest && r.ranked.length > 1 ? "best" : "" }, get(c))));
  const lease = (f) => (c) => (c.quote.type === "lease" ? f(c) : "–");
  const loan = (f) => (c) => (c.quote.type === "finance" ? f(c) : "–");
  const any = (type) => cols.some((c) => c.quote.type === type);
  return el("div", { className: "scroll", tabIndex: 0, role: "region", ariaLabel: "Quote comparison" }, el("table", {},
    el("thead", {}, el("tr", {}, el("th", { scope: "col" }, ""), cols.map((c) => el("th", { scope: "col" }, c.dealer)))),
    el("tbody", {},
      row("True cost per month", (c) => usd(c.perMonth), "key"),
      row("Total cost", (c) => (c.total === null ? "–" : `${usd(c.total)} / ${c.economics.months} mo`)),
      row("Payment", (c) => `${usd(c.economics.monthly + Math.max(0, c.gap))} × ${c.economics.term}`),
      row("Due at signing", (c) => usd(c.economics.dueAtSigning + (c.quote.type === "lease" ? Math.max(0, c.gap) : 0))),
      row("Off MSRP, before rebates", (c) => `${c.discountPct.toFixed(1)}%`),
      row("Rate as APR", (c) => `${(c.economics.aprEquivalent ?? c.economics.apr).toFixed(2)}%${c.economics.mfImplied || c.economics.aprImplied ? " (worked out)" : ""}`),
      any("lease") && row("Money factor", lease((c) => c.economics.moneyFactor.toFixed(5))),
      any("lease") && row("Depreciation over the lease", lease((c) => usd(c.economics.depreciation * c.economics.term))),
      any("lease") && row("Rent charge over the lease", lease((c) => usd(c.economics.totalRent))),
      any("finance") && row("Interest over the loan", loan((c) => usd(c.economics.totalInterest))),
      any("finance") && row("Out-the-door price", loan((c) => usd(c.economics.outTheDoor))))));
}

function planCard(p) {
  const step = (label, v) => el("div", {}, el("span", {}, label), el("b", {}, `${usd(v.monthly)}/mo`), el("span", {}, `Price ${usd(v.price)}`));
  const status = el("span", { role: "status" });
  const copy = async () => {
    try { await navigator.clipboard.writeText(p.email); status.textContent = " Copied"; }
    catch { status.textContent = " Couldn't copy. Select the text instead."; }
  };
  return el("article", { className: "plan" },
    el("h3", {}, p.dealer),
    el("div", { className: "steps" }, step("Open with", p.opening), step("Aim for", p.target), step("Their quote now", p.current)),
    p.levers.length
      ? el("ul", { className: "levers" }, p.levers.map((l) => el("li", {}, el("div", {}, l.name), el("b", {}, `saves ${usd(l.saves)}`), el("span", {}, l.ask))))
      : el("p", { className: "hint" }, "This quote already has the best terms you've entered. The opening offer still asks for a little more off the price."),
    el("details", {}, el("summary", {}, "Email to send"), el("pre", {}, p.email), el("button", { type: "button", className: "btn", onclick: copy }, "Copy email"), status));
}

function renderResults() {
  $("sample-note").hidden = !state.sample;
  const s = Object.fromEntries(Object.entries({ ...DEFAULT_SETTINGS, ...state.settings }).map(([k, v]) => [k, typeof v === "number" && !(v >= 0) ? null : v]));
  if (s.horizon !== null) s.horizon = Math.max(1, Math.round(s.horizon));
  const r = analyze(state.quotes, s);

  state.quotes.forEach((_, i) => { const e = $(`err-${i}`); if (e) e.textContent = r.invalid.find((x) => x.index === i)?.errors[0] ?? ""; });

  if (!r.rows.length) {
    return $("results").replaceChildren(el("section", {}, el("h2", {}, "What each quote costs"),
      el("p", { className: "hint" }, "Fill in at least one quote with its MSRP, selling price, and a rate or monthly payment. Leases also need the residual.")));
  }

  const byIndex = (i) => r.rows.find((x) => x.index === i);
  const focus = r.focus === null ? null : byIndex(r.focus);
  const cheapest = r.ranked[0];
  const plans = [...r.plans].sort((a, b) => (b.index === r.focus) - (a.index === r.focus));
  const focusPlan = focus && plans[0];
  let verdict = "";
  if (focus && r.ranked.length > 1) {
    verdict = `As quoted, ${cheapest.dealer} costs the least at ${usd(cheapest.perMonth)} a month all in. `;
    verdict += focus === cheapest
      ? `Negotiate there first${focusPlan.totalSavings >= 1 ? `: there is about ${usd(focusPlan.totalSavings)} left to ask for` : ""}. `
      : `But ${focus.dealer} would be cheaper at the target terms, about ${usd(focusPlan.targetPerMonth)} a month, so negotiate there first. `;
    const backup = byIndex(r.backup);
    if (backup) verdict += `Keep ${backup.dealer} as your backup.`;
  } else if (focus) {
    verdict = `${focus.dealer} costs ${usd(focus.perMonth)} a month all in.`;
  }

  const flagged = r.rows.filter((x) => r.flags[x.index].length);
  $("results").replaceChildren(...[
    el("section", {}, el("h2", {}, "What each quote costs"),
      verdict && el("p", { className: "verdict" }, verdict), table(r),
      el("p", { className: "hint" }, "True cost counts everything: cash at signing, payments, fees, tax and extra miles. For a loan it is cash paid, plus what you'd still owe, minus what the car would be worth. That resale value is your estimate, and it decides much of the lease versus buy answer."),
      r.notes.length > 0 && el("ul", { className: "notes" }, r.notes.map((n) => el("li", {}, n)))),
    flagged.length > 0 && el("section", { className: "flags" }, el("h2", {}, "What to question"),
      flagged.map((x) => el("div", {}, el("h3", {}, x.dealer),
        el("ul", {}, r.flags[x.index].map((f) => el("li", { className: f.level }, el("strong", {}, `${f.title}. `), f.detail)))))),
    el("section", {}, el("h2", {}, "Your negotiation plan"),
      el("p", { className: "hint" }, "Each target combines the best terms from your own quotes and rates. Savings are over the full term. If a dealer won't move, your fallback is the cheapest written quote you already have."),
      plans.map(planCard)),
    el("section", {}, el("h2", {}, "If they say this"),
      el("div", { className: "tactics" }, r.tactics.map((t) => el("div", {}, el("h3", {}, `“${t.they}”`), el("p", {}, t.you), el("p", { className: "why" }, t.why))))),
  ].filter(Boolean));
}

function add(type) {
  state.quotes.push(type === "lease" ? { type, term: 36 } : { type, term: 60 });
  renderQuotes(state.quotes.length - 1);
  changed();
}
$("add-lease").onclick = () => add("lease");
$("add-loan").onclick = () => add("finance");
$("clear").onclick = () => {
  state = { sample: false, settings: { ...DEFAULT_SETTINGS }, quotes: [] };
  renderSettings();
  add("lease");
};

renderSettings();
renderQuotes();
renderResults();
