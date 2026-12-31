// Measures what each AI initiative is worth and recommends scale, iterate, test or stop.
// No dependencies: the web page and the Claude agent both use this file.

// bias: how far this kind of evidence can miss for reasons a bigger sample won't fix,
// as a multiple of the typical true lift for the metric. These are judgment calls. Change them in one place, here.
export const DESIGNS = {
  randomized: { label: "Randomized test", bias: 0, causal: true },
  holdout: { label: "Phased rollout with a holdout", bias: 0.25, causal: true },
  did: { label: "Before and after vs a comparison group", bias: 0.5, causal: true },
  matched: { label: "Users vs similar non-users", bias: 1, causal: false, perUser: true },
  prepost: { label: "Before and after, no comparison group", bias: 1.5, causal: false },
  users: { label: "Users vs non-users", bias: 2, causal: false, perUser: true },
  survey: { label: "Self-reported", bias: 3, causal: false, perUser: true },
};

export const METRICS = {
  rate: { label: "Conversion or retention rate", prior: "priorRate" },
  hours: { label: "Hours spent on the work (lower is better)", prior: "priorHours", lowerIsBetter: true },
  amount: { label: "Dollars per unit", prior: "priorRate" },
};

export const DEFAULT_SETTINGS = {
  grossMargin: 78, // % of revenue kept
  hourlyCost: 95, // loaded cost of an hour, $
  realization: 40, // % of saved hours that turn into productive work
  amortizeYears: 2, // spread one-time build cost over this many years
  scaleAt: 80, // scale when the chance of paying off reaches this %
  stopAt: 20, // stop when it falls to this %
  overlap: 50, // % of value counted when initiatives share a team and an outcome
  adoptionTarget: 80, // % weekly active use that counts as fully adopted
  priorRate: 10, // typical size of a true lift, %: relative for dollars, change in odds for rates
  priorHours: 30, // typical relative cut in time on task, %
};

export const DECISIONS = {
  scale: { label: "Scale", meaning: "Likely to pay off, on sound evidence. Fund the full rollout." },
  iterate: { label: "Iterate", meaning: "Fix the product or its adoption before spending more." },
  test: { label: "Test", meaning: "Hold spend where it is until better evidence is in." },
  stop: { label: "Stop", meaning: "Unlikely to cover its cost. Reinvest the money." },
};

const num = (x) => typeof x === "number" && Number.isFinite(x);
const Z95 = 1.959964;
const MAX_WEEKS = 104;

export function normalCdf(z) {
  // Zelen & Severo approximation, absolute error below 1e-7.
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const tail = Math.exp(-z * z / 2) / Math.sqrt(2 * Math.PI)
    * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return z >= 0 ? 1 - tail : tail;
}
const normalPdf = (z) => Math.exp(-z * z / 2) / Math.sqrt(2 * Math.PI);

export function validateInitiative(x) {
  const errors = [];
  const need = (ok, msg) => { if (!ok) errors.push(msg); };
  need(DESIGNS[x.design], "Choose how the impact was measured");
  need(METRICS[x.metric], "Choose what was measured");
  need(num(x.annualUnits) && x.annualUnits > 0, "Enter how many units a year this would reach");
  need(num(x.runCost) && x.runCost >= 0, "Enter the yearly running cost");
  if (x.metric === "rate") need(num(x.valuePerUnit) && x.valuePerUnit > 0, "Enter the revenue from one conversion");
  for (const [k, name] of [["adoption", "Weekly active use"], ["quality", "Quality score"], ["qualityBar", "Quality bar"]]) {
    if (num(x[k])) need(x[k] >= 0 && x[k] <= 100, `${name} must be between 0 and 100%`);
  }
  if (DESIGNS[x.design]?.perUser) need(num(x.adoption), "This design measures users only, so enter weekly active use");
  if (num(x.oneTimeCost)) need(x.oneTimeCost >= 0, "One-time cost can't be negative");
  if (num(x.icc)) need(x.icc >= 0 && x.icc <= 1, "Similarity within a rep must be between 0 and 1");

  const measured = [x.aiN, x.aiMean, x.baseN, x.baseMean];
  if (measured.some(num)) {
    need(measured.every(num), "Enter the result and sample size for both groups, or leave all four blank");
    if (measured.every(num)) {
      need(x.aiN >= 2 && x.baseN >= 2, "Each group needs at least 2 units");
      need(x.baseMean > 0, "The comparison result must be above zero");
      need(x.aiMean >= 0, "The result with AI can't be negative");
      if (x.metric === "rate") need(x.aiMean <= 100 && x.baseMean <= 100, "Rates must be between 0 and 100%");
      else need(num(x.sd) && x.sd > 0, "Enter the standard deviation, so the uncertainty can be worked out");
      if (x.design === "did") need(num(x.aiPre) && num(x.basePre), "Enter both groups' results from before launch");
    }
  }
  return errors;
}

export const isMeasured = (x) => [x.aiN, x.aiMean, x.baseN, x.baseMean].every(num);

// Several deals from one rep aren't independent, so the sample is worth less than it looks.
const designEffect = (x) => 1 + (Math.max(1, x.clusterSize || 1) - 1) * (x.icc ?? 0);

/** The raw difference and its sampling error, in the metric's own units. Positive is better. */
export function measuredEffect(x) {
  const isRate = x.metric === "rate";
  const scale = isRate ? 100 : 1;
  const variance = (mean) => isRate ? (mean / 100) * (1 - mean / 100) : x.sd ** 2;
  const sampling = (a, b) => variance(a) / x.aiN + variance(b) / x.baseN;
  const sign = METRICS[x.metric].lowerIsBetter ? -1 : 1;
  let diff = (x.aiMean - x.baseMean) / scale;
  let v = sampling(x.aiMean, x.baseMean);
  let expected = x.baseMean / scale; // what the AI group would have done without AI
  if (x.design === "did") {
    diff -= (x.aiPre - x.basePre) / scale;
    v += sampling(x.aiPre, x.basePre); // assumes earlier periods of similar size
    expected = x.aiMean / scale - diff;
  }
  if (!(expected > 0)) expected = x.baseMean / scale;
  const se = Math.sqrt(v * designEffect(x));
  const effect = sign * diff;
  return { effect, se, low: effect - Z95 * se, high: effect + Z95 * se, expected, lift: effect / expected };
}

/** Dollars a year for one unit of effect, once fully rolled out. */
function dollarsPerEffect(x, s) {
  const reach = DESIGNS[x.design].perUser ? x.adoption / 100 : 1;
  const perUnit = x.metric === "rate" ? x.valuePerUnit * (s.grossMargin / 100)
    : x.metric === "hours" ? s.hourlyCost * (s.realization / 100)
      : s.grossMargin / 100;
  return x.annualUnits * reach * perUnit;
}

// Expected gain from learning the truth before deciding, for a normal net value.
function valueOfKnowing(mean, sd) {
  if (sd <= 0) return 0;
  const z = mean / sd;
  return Math.max(0, mean * normalCdf(z) + sd * normalPdf(z) - Math.max(0, mean));
}

/** Units per group for a randomized test with 80% power at 5% significance. */
export function sampleSize({ metric, baseline, sd, delta, designEffect: deff = 1 }) {
  if (!(delta > 0)) return null;
  const p = baseline / 100;
  const q = Math.min(0.999, p + delta);
  const v = metric === "rate" ? p * (1 - p) + q * (1 - q) : 2 * sd ** 2;
  return Math.ceil((Z95 + 0.841621) ** 2 * v / delta ** 2 * deff);
}

function planTest(x, m, breakEven) {
  if (!m) return null;
  // Look for a lift that pays, and don't assume a lift as large as weak evidence claims.
  const delta = Math.max(breakEven, Math.abs(m.effect) / 2, m.expected * 0.02);
  const perGroup = sampleSize({ metric: x.metric, baseline: m.expected * 100, sd: x.sd, delta, designEffect: designEffect(x) });
  if (!perGroup) return null;
  return { delta, deltaLift: delta / m.expected, perGroup, weeks: Math.ceil(2 * perGroup / (x.annualUnits / 52)) };
}

export function evaluate(x, settings = {}) {
  const s = { ...DEFAULT_SETTINGS, ...Object.fromEntries(Object.entries(settings).filter(([, v]) => num(v))) };
  const design = DESIGNS[x.design];
  const cost = x.runCost + (x.oneTimeCost || 0) / Math.max(0.25, s.amortizeYears);
  const perEffect = dollarsPerEffect(x, s);
  const breakEven = perEffect > 0 ? cost / perEffect : Infinity;
  const qualityFails = num(x.quality) && num(x.qualityBar) && x.quality < x.qualityBar;
  const base = { name: x.name || "Untitled", team: x.team || "", outcome: x.outcome || "", design: x.design, designLabel: design.label, causal: design.causal, cost, breakEven, qualityFails };

  if (!isMeasured(x)) {
    return { ...base, measured: false, reported: null, value: null, net: null, netLow: null, netHigh: null, chance: null, atStake: null, test: null, decision: "test",
      reason: "Nothing has been measured yet, so there is no value to report.",
      next: "Record a baseline and set aside a comparison group before rolling out further.", flags: [] };
  }

  const m = measuredEffect(x);
  // For a rate, scale by p(1-p): 90% renewal has far less room to rise than a 20% win rate.
  const room = x.metric === "rate" ? m.expected * (1 - m.expected) : m.expected;
  const prior = (s[METRICS[x.metric].prior] / 100) * room;
  const biasSd = design.bias * prior;
  // Start from "no effect", then move toward the measurement as far as its quality allows.
  const trust = prior ** 2 / (prior ** 2 + m.se ** 2 + biasSd ** 2);
  const effect = trust * m.effect;
  const effectSd = Math.sqrt(trust * (m.se ** 2 + biasSd ** 2));

  const reported = perEffect * m.effect;
  const value = perEffect * effect;
  const valueSd = perEffect * effectSd;
  const net = value - cost;
  const chance = valueSd > 0 ? normalCdf(net / valueSd) : net > 0 ? 1 : 0;
  const test = planTest(x, m, breakEven);

  // With a test of everyone offered the tool, low use dilutes the result.
  // Assumes new users would gain as much as today's users.
  const lowAdoption = num(x.adoption) && x.adoption > 0 && x.adoption < s.adoptionTarget;
  const netIfAdopted = !design.perUser && lowAdoption ? value * (s.adoptionTarget / x.adoption) - cost : null;
  const fixable = lowAdoption && x.adoption < 0.75 * s.adoptionTarget && netIfAdopted > 0;

  const { decision, reason, next } = decide({ x, s, design, chance, reported, cost, net, netIfAdopted, fixable, qualityFails, test });
  const r = { ...base, measured: true, effect: m, trust, credibleEffect: effect, credibleLift: effect / m.expected,
    reported, value, valueSd, net, netLow: net - Z95 * valueSd, netHigh: net + Z95 * valueSd, chance,
    returnPerDollar: cost > 0 ? value / cost : null,
    paybackMonths: x.oneTimeCost > 0 && value > x.runCost ? 12 * x.oneTimeCost / (value - x.runCost) : null,
    atStake: valueOfKnowing(net, valueSd), netIfAdopted, test, decision, reason, next };
  r.flags = findFlags(x, r, s);
  return r;
}

const usd = (n) => {
  const a = Math.abs(n);
  const t = a >= 999500 ? `${(a / 1e6).toFixed(1)}M` : a >= 1000 ? `${Math.round(a / 1000)}K` : `${Math.round(a)}`;
  return `${n < 0 ? "-" : ""}$${t}`;
};
const pct = (n) => `${Math.round(n)}%`;
export const chanceText = (c) => c > 0.99 ? "over 99%" : c < 0.01 ? "under 1%" : pct(c * 100);

const WEAKNESS = {
  matched: "People who choose to use a tool often do better anyway, even next to similar non-users.",
  prepost: "Without a comparison group, other changes over the same period could explain it.",
  users: "People who choose to use a tool often do better anyway, and there's no fair comparison group.",
  survey: "People tend to misjudge how much time a tool saves them.",
};

function decide({ x, s, design, chance, reported, cost, net, netIfAdopted, fixable, qualityFails, test }) {
  const c = chance * 100;
  const runTest = test
    ? `Run a randomized test with about ${test.perGroup.toLocaleString("en-US")} units per group (${test.weeks <= MAX_WEEKS ? `about ${test.weeks} week${test.weeks === 1 ? "" : "s"} at this volume` : "more than two years at this volume, so pick a faster-moving metric"}).`
    : "Run a randomized test.";
  const odds = `The chance it covers its cost is ${chanceText(chance)}`;

  if (design.causal && c <= s.stopAt && !fixable) {
    return { decision: "stop", reason: `The evidence is sound. ${odds}.`, next: `Wind it down and move the ${usd(cost)} a year to something that works.` };
  }
  if (!design.causal && reported <= cost) {
    return { decision: "stop", reason: "It doesn't cover its cost even if you believe the reported number.", next: `Wind it down and free up ${usd(cost)} a year.` };
  }
  if (qualityFails) {
    return { decision: "iterate", reason: `Quality is ${pct(x.quality)}, below the ${pct(x.qualityBar)} bar, so scaling would spread bad output.`, next: "Fix the failing cases, then re-run the quality check before adding users." };
  }
  if (design.causal && c >= s.scaleAt) {
    return { decision: "scale", reason: `The evidence is sound. ${odds}.`, next: "Fund the full rollout and keep a small holdout to check the lift lasts." };
  }
  if (fixable) {
    return { decision: "iterate", reason: `${odds} today, but only ${pct(x.adoption)} use it weekly. At ${pct(s.adoptionTarget)} it would net about ${usd(netIfAdopted)} a year if new users gain as much as current ones.`, next: "Find out why people skip it, fix that, and measure again." };
  }
  if (!design.causal) {
    return { decision: "test", reason: `The reported ${usd(reported)} rests on weak evidence. ${WEAKNESS[x.design]}`, next: runTest };
  }
  return { decision: "test", reason: `The study design is sound, but the result is too uncertain. ${odds}.`, next: runTest };
}

function findFlags(x, r, s) {
  const flags = [];
  const { low, high } = r.effect;
  if (low <= 0 && high >= 0) flags.push({ title: "Could be no effect", detail: "The 95% range of the measured lift includes zero." });
  if (r.reported > 0 && r.value < r.reported / 2) flags.push({ title: "Reported value is hard to defend", detail: `Only ${usd(r.value)} of the reported ${usd(r.reported)} holds up after allowing for sample size and study design.` });
  if (x.design === "randomized" && num(x.aiShare) && x.aiShare > 0 && x.aiShare < 100 && !(x.clusterSize > 1)) {
    const n = x.aiN + x.baseN;
    const p = x.aiShare / 100;
    const z = (x.aiN - n * p) / Math.sqrt(n * p * (1 - p));
    if (Math.abs(z) > 3.29) flags.push({ title: "Groups are the wrong size", detail: `The test planned ${pct(x.aiShare)} with AI but got ${pct(100 * x.aiN / n)}. Assignment or tracking may be broken, so check that before trusting the result.` });
  }
  if (x.clusterSize > 1 && !num(x.icc)) flags.push({ title: "Uncertainty is understated", detail: "Units are grouped by rep or account, but how alike they are isn't set. Enter it to widen the range." });
  if (x.metric === "hours") flags.push({ title: "Time saved isn't money yet", detail: `Counts ${pct(s.realization)} of saved hours as productive. Check what people did with the time.` });
  if (r.qualityFails) flags.push({ title: "Below the quality bar", detail: `${pct(x.quality)} of outputs pass, and the bar is ${pct(x.qualityBar)}.` });
  if (!num(x.quality)) flags.push({ title: "No quality check", detail: "There's no pass rate for the AI's output, so errors could be hiding behind the lift." });
  if (num(x.adoption) && x.adoption < s.adoptionTarget / 2) flags.push({ title: "Low use", detail: `${pct(x.adoption)} use it weekly.` });
  return flags;
}

export function analyze(initiatives, settings = {}) {
  const s = { ...DEFAULT_SETTINGS, ...Object.fromEntries(Object.entries(settings).filter(([, v]) => num(v))) };
  const rows = [];
  const invalid = [];
  initiatives.forEach((x, index) => {
    const errors = validateInitiative(x);
    if (errors.length) invalid.push({ index, name: x.name || `Initiative ${index + 1}`, errors });
    else rows.push({ index, ...evaluate(x, s) });
  });

  // Two tools can't both claim the same win. The largest counts in full, the rest in part.
  const groups = new Map();
  for (const r of rows) {
    r.counted = 1;
    if (!r.measured || r.value <= 0 || !r.outcome.trim()) continue;
    const key = `${r.team}|${r.outcome}`.trim().toLowerCase();
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    g.sort((a, b) => b.value - a.value);
    g.forEach((r, i) => {
      if (i > 0) r.counted = s.overlap / 100;
      r.flags.push({ title: "Shares credit", detail: `${g.filter((o) => o !== r).map((o) => o.name).join(" and ")} also claims ${r.outcome.toLowerCase()} for the same team.${i > 0 ? ` The portfolio total counts ${pct(s.overlap)} of this value.` : ""}` });
    });
  }

  const measured = rows.filter((r) => r.measured);
  const sum = (list, f) => list.reduce((t, r) => t + f(r), 0);
  const cost = sum(rows, (r) => r.cost);
  const value = sum(measured, (r) => r.value * r.counted);
  const sd = Math.sqrt(sum(measured, (r) => (r.valueSd * r.counted) ** 2)); // treats errors as independent
  const costOf = (d) => sum(rows.filter((r) => r.decision === d), (r) => r.cost);
  const portfolio = {
    count: rows.length, cost, reported: sum(measured, (r) => r.reported), value, net: value - cost,
    netLow: value - cost - Z95 * sd, netHigh: value - cost + Z95 * sd,
    returnPerDollar: cost > 0 ? value / cost : null,
    spendByDecision: Object.fromEntries(Object.keys(DECISIONS).map((d) => [d, costOf(d)])),
    provenShare: cost > 0 ? costOf("scale") / cost : null,
  };
  const order = Object.keys(DECISIONS);
  rows.sort((a, b) => order.indexOf(a.decision) - order.indexOf(b.decision) || (b.net ?? -Infinity) - (a.net ?? -Infinity));
  // Tests that can finish within two years come first, then the ones with the most riding on the answer.
  const slow = (r) => r.test ? r.test.weeks > MAX_WEEKS : true;
  const testQueue = rows.filter((r) => r.decision === "test").sort((a, b) => slow(a) - slow(b) || (b.atStake ?? -1) - (a.atStake ?? -1));
  return { rows, invalid, portfolio, testQueue, summary: summarize(rows, portfolio, testQueue), settings: s };
}

/** A short readout for a CRO or CFO, in plain text. */
export function summarize(rows, p, testQueue) {
  if (!rows.length) return "";
  const lines = [
    `AI portfolio readout: ${p.count} initiative${p.count === 1 ? "" : "s"}, ${usd(p.cost)} a year`,
    "",
    `Teams report ${usd(p.reported)} a year in value. The evidence supports about ${usd(p.value)}, or ${usd(p.net)} after costs (95% range ${usd(p.netLow)} to ${usd(p.netHigh)}).`,
  ];
  for (const [key, d] of Object.entries(DECISIONS)) {
    const list = rows.filter((r) => r.decision === key);
    if (!list.length) continue;
    lines.push("", `${d.label.toUpperCase()} (${usd(p.spendByDecision[key])} a year)`);
    for (const r of list) lines.push(`- ${r.name}: ${r.reason} ${r.next}`);
  }
  const first = testQueue[0];
  if (testQueue.length > 1 && first.test?.weeks <= MAX_WEEKS) lines.push("", `Test first: ${first.name}. Of the tests that can finish in a reasonable time, it has the most riding on the answer: about ${usd(first.atStake)} a year.`);
  return lines.join("\n");
}

export { usd };
