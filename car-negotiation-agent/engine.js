// Deal engine: lease and loan math, quote comparison, and negotiation strategy.
// Pure functions with no dependencies. The web page and the Claude agent both use this file,
// so a number shown on the page and a number quoted by the agent always match.

export const MF_TO_APR = 2400; // money factor x 2400 ≈ APR in percent
const CA_DOC_FEE_CAP = 85;
const MISMATCH_TOLERANCE = 5; // dollars a month before a quoted payment counts as "off"

export const DEFAULT_SETTINGS = {
  vehicle: "",
  state: "",
  taxRate: 0, // percent
  leaseTax: "payment", // "payment": tax each payment. "price": tax the full price up front.
  horizon: 36, // months you would keep a financed car
  resalePct: null, // expected value at the horizon, percent of MSRP
  milesPerYear: 12000,
  benchmarkMF: null, // best money factor you know you qualify for
  benchmarkAPR: null, // your best pre-approved loan rate, percent
  openingGapPct: 2, // extra discount (points of MSRP) to ask for in the opening offer
};

const QUOTE_DEFAULTS = {
  dealer: "", type: "lease", msrp: 0, price: 0, docFee: 0, addOns: 0, govFees: 0,
  rebates: 0, down: 0, term: 36, quotedMonthly: null,
  residualPct: null, moneyFactor: null, acquisitionFee: 0, dispositionFee: 0,
  milesAllowed: null, excessMileFee: 0.25,
  apr: null,
};

const blank = (v) => v === null || v === undefined || v === "";
const usd = (n) => `$${Math.round(n).toLocaleString("en-US")}`;
const usd2 = (n) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const pct = (n, d = 1) => `${n.toFixed(d)}%`;
const mfText = (mf) => `${mf.toFixed(5)} (about ${pct(mf * MF_TO_APR, 2)} APR)`;

function withDefaults(defaults, given) {
  const out = { ...defaults };
  for (const [k, v] of Object.entries(given ?? {})) if (!blank(v)) out[k] = v;
  return out;
}

export function validateQuote(raw) {
  const q = withDefaults(QUOTE_DEFAULTS, raw);
  const errors = [];
  for (const [k, v] of Object.entries(q)) {
    if (k === "dealer" || k === "type" || v === null) continue;
    if (!Number.isFinite(v)) errors.push(`${k} must be a number`);
    else if (v < 0) errors.push(`${k} can't be negative`);
  }
  if (!["lease", "finance"].includes(q.type)) errors.push("type must be lease or finance");
  if (!(q.msrp > 0)) errors.push("MSRP is missing");
  if (!(q.price > 0)) errors.push("Selling price is missing");
  if (!(Number.isInteger(q.term) && q.term >= 1)) errors.push("Term must be a whole number of months");
  if (q.type === "lease") {
    if (!(q.residualPct > 0)) errors.push("Residual % is missing");
    else if (q.residualPct >= 100) errors.push("Residual must be a percent of MSRP below 100");
    if (blank(q.moneyFactor) && blank(q.quotedMonthly)) errors.push("Enter a money factor or the quoted monthly payment");
    if (q.moneyFactor > 0.02) errors.push("Money factor looks like an APR. Divide the APR by 2400");
  } else if (blank(q.apr) && blank(q.quotedMonthly)) {
    errors.push("Enter an APR or the quoted monthly payment");
  }
  return errors;
}

// ---------- Lease ----------

export function leaseEconomics(rawQuote, rawSettings = {}) {
  const q = withDefaults(QUOTE_DEFAULTS, { ...rawQuote, type: "lease" });
  const s = withDefaults(DEFAULT_SETTINGS, rawSettings);
  const t = s.taxRate / 100;
  const taxPayments = s.leaseTax !== "price";
  const paymentTax = taxPayments ? t : 0;

  const residual = q.msrp * (q.residualPct / 100);
  const grossCap = q.price + q.docFee + q.addOns + q.acquisitionFee;
  const capReduction = q.down + q.rebates;
  const adjustedCap = grossCap - capReduction;
  const depreciation = (adjustedCap - residual) / q.term;

  let moneyFactor = q.moneyFactor;
  let mfImplied = false;
  if (blank(moneyFactor)) {
    // The dealer didn't disclose it, so solve for it from the quoted payment.
    moneyFactor = (q.quotedMonthly / (1 + paymentTax) - depreciation) / (adjustedCap + residual);
    mfImplied = true;
  }
  const rent = (adjustedCap + residual) * moneyFactor;
  const basePayment = depreciation + rent;
  const monthly = basePayment * (1 + paymentTax);

  const upfrontTax = taxPayments ? capReduction * t : (q.price + q.docFee + q.addOns) * t;
  const dueAtSigning = q.down + upfrontTax + q.govFees + monthly;
  const excessMiles = blank(q.milesAllowed)
    ? 0
    : Math.max(0, s.milesPerYear - q.milesAllowed) * (q.term / 12);
  const mileageCost = excessMiles * q.excessMileFee;
  const total = dueAtSigning + monthly * (q.term - 1) + q.dispositionFee + mileageCost;

  return {
    type: "lease", term: q.term, months: q.term, residual, grossCap, capReduction, adjustedCap,
    depreciation, rent, basePayment, monthly, moneyFactor, mfImplied,
    aprEquivalent: moneyFactor * MF_TO_APR, totalRent: rent * q.term, upfrontTax, dueAtSigning,
    excessMiles, mileageCost, dispositionFee: q.dispositionFee, total, perMonth: total / q.term,
  };
}

// ---------- Loan ----------

export function loanPayment(principal, aprPct, months) {
  if (principal <= 0) return 0;
  const r = aprPct / 1200;
  return r === 0 ? principal / months : (principal * r) / (1 - (1 + r) ** -months);
}

export function loanBalance(principal, aprPct, months, paid) {
  if (paid >= months || principal <= 0) return 0;
  const r = aprPct / 1200;
  const pmt = loanPayment(principal, aprPct, months);
  return r === 0 ? principal - pmt * paid : principal * (1 + r) ** paid - (pmt * ((1 + r) ** paid - 1)) / r;
}

function solveApr(principal, payment, months) {
  if (principal <= 0 || payment * months <= principal) return 0;
  let lo = 0, hi = 100;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (loanPayment(principal, mid, months) > payment) hi = mid; else lo = mid;
  }
  return (lo + hi) / 2;
}

export function financeEconomics(rawQuote, rawSettings = {}) {
  const q = withDefaults(QUOTE_DEFAULTS, { ...rawQuote, type: "finance" });
  const s = withDefaults(DEFAULT_SETTINGS, rawSettings);
  const salesTax = (q.price + q.docFee + q.addOns) * (s.taxRate / 100);
  const outTheDoor = q.price + q.docFee + q.addOns + salesTax + q.govFees - q.rebates;
  const down = Math.min(q.down, outTheDoor);
  const financed = outTheDoor - down;

  const aprImplied = blank(q.apr);
  const apr = aprImplied ? solveApr(financed, q.quotedMonthly, q.term) : q.apr;
  const monthly = loanPayment(financed, apr, q.term);
  const totalInterest = monthly * q.term - financed;

  const paidMonths = Math.min(s.horizon, q.term);
  const payoff = loanBalance(financed, apr, q.term, s.horizon);
  const cashOut = down + monthly * paidMonths;
  const resaleKnown = !blank(s.resalePct);
  const resale = resaleKnown ? q.msrp * (s.resalePct / 100) : null;
  // Cost of having the car for the horizon: cash paid, plus what is still owed, minus what it is worth.
  const total = resaleKnown ? cashOut + payoff - resale : null;

  return {
    type: "finance", term: q.term, months: s.horizon, salesTax, outTheDoor, financed, apr, aprImplied,
    monthly, totalInterest, dueAtSigning: down, payoff, resale, cashOut,
    totalPaid: down + monthly * q.term, total, perMonth: resaleKnown ? total / s.horizon : null,
  };
}

export function economics(quote, settings) {
  return quote.type === "finance" ? financeEconomics(quote, settings) : leaseEconomics(quote, settings);
}

// The cost a lever is measured against. For loans this is everything paid over the loan, so
// it doesn't depend on a resale guess.
const spend = (q, s) => {
  const e = economics(q, s);
  return e.type === "lease" ? e.total : e.totalPaid;
};

// Dollars a month the dealer quoted above what their own numbers produce.
function paymentGap(q, e, s) {
  if (blank(q.quotedMonthly) || e.mfImplied || e.aprImplied) return { gap: 0, preTax: false };
  const gap = q.quotedMonthly - e.monthly;
  if (Math.abs(gap) <= MISMATCH_TOLERANCE) return { gap: 0, preTax: false };
  const preTax = e.type === "lease" && s.taxRate > 0 && Math.abs(q.quotedMonthly - e.basePayment) <= MISMATCH_TOLERANCE;
  return { gap: preTax ? 0 : gap, preTax };
}

// An undisclosed rate is solved from the payment. If that rate is negative, the inputs are wrong.
function impossiblePayment(q, e) {
  if (e.mfImplied && e.moneyFactor < 0) return "The quoted payment is lower than depreciation alone. Check the price, residual, cash down and term";
  if (e.aprImplied && q.quotedMonthly * e.term < e.financed - e.term) return "The quoted payments don't cover the amount financed. Check the price, cash down and term";
  return null;
}

// ---------- Comparison ----------

export function compareQuotes(rawQuotes, rawSettings = {}) {
  const s = withDefaults(DEFAULT_SETTINGS, rawSettings);
  const invalid = [];
  const rows = [];
  rawQuotes.forEach((raw, index) => {
    const errors = validateQuote(raw);
    const dealer = raw.dealer || `Quote ${index + 1}`;
    if (errors.length) return invalid.push({ index, dealer, errors });
    const quote = { ...withDefaults(QUOTE_DEFAULTS, raw), dealer };
    const e = economics(quote, s);
    const impossible = impossiblePayment(quote, e);
    if (impossible) return invalid.push({ index, dealer, errors: [impossible] });
    const { gap, preTax } = paymentGap(quote, e, s);
    // If the quoted payment is higher than the math, count the quoted payment: it's what you'd pay.
    const extra = Math.max(0, gap) * (e.type === "lease" ? e.term : Math.min(s.horizon, e.term));
    rows.push({
      index, dealer, quote, economics: e, gap, preTax, docFeeGiven: !blank(raw.docFee),
      discountPct: (1 - quote.price / quote.msrp) * 100,
      total: e.total === null ? null : e.total + extra,
      perMonth: e.perMonth === null ? null : e.perMonth + extra / e.months,
    });
  });
  const ranked = rows.filter((r) => r.perMonth !== null).sort((a, b) => a.perMonth - b.perMonth);
  const unranked = rows.filter((r) => r.perMonth === null);
  return { settings: s, rows, ranked, unranked, invalid };
}

// ---------- Flags ----------

function flagsFor(row, rows, s) {
  const { quote: q, economics: e } = row;
  const out = [];
  const add = (level, title, detail) => out.push({ level, title, detail });

  if (row.preTax) {
    add("info", "Quoted payment leaves out tax", `The quoted ${usd2(q.quotedMonthly)} matches the payment before tax. With tax you'd pay ${usd2(e.monthly)}.`);
  } else if (row.gap > 0) {
    add("high", "Payment doesn't match the dealer's own numbers", `They quoted ${usd2(q.quotedMonthly)} a month, but the price, rate and fees give ${usd2(e.monthly)}. That is ${usd(row.gap * e.term)} over the term. Ask for the worksheet: something is missing or marked up.`);
  } else if (row.gap < 0) {
    add("medium", "Payment is lower than the numbers give", `They quoted ${usd2(q.quotedMonthly)}, but the math gives ${usd2(e.monthly)}. Ask what is missing, such as tax, a rebate or more cash at signing. The higher figure is used here.`);
  }
  if (e.mfImplied) {
    add("medium", "Money factor not disclosed", `Working back from the payment, it is ${mfText(e.moneyFactor)}. Dealers don't have to disclose it, so ask directly.`);
  }
  if (e.aprImplied) {
    add("medium", "APR not disclosed", `Working back from the payment, it is about ${pct(e.apr, 2)}. A lender must disclose the APR before you sign.`);
  }
  if (e.type === "lease" && !blank(s.benchmarkMF) && e.moneyFactor > s.benchmarkMF + 0.00002) {
    add("high", "Possible rate markup", `Their money factor is ${mfText(e.moneyFactor)}, against your benchmark of ${mfText(s.benchmarkMF)}.`);
  }
  if (e.type === "finance" && !blank(s.benchmarkAPR) && e.apr > s.benchmarkAPR + 0.05) {
    add("high", "Loan rate is above your pre-approval", `They want ${pct(e.apr, 2)}, and you have ${pct(s.benchmarkAPR, 2)}.`);
  }
  if (q.addOns > 0) add("high", "Dealer add-ons", `${usd(q.addOns)} of add-ons is in this quote. Optional products can be declined, so ask for a line-by-line list.`);
  if (/^(ca|california)$/i.test(s.state.trim()) && q.docFee > CA_DOC_FEE_CAP) {
    add("high", "Doc fee is above California's cap", `They charge ${usd(q.docFee)}. California caps the document processing charge at ${usd(CA_DOC_FEE_CAP)}.`);
  }
  if (!row.docFeeGiven) add("info", "Doc fee not listed", "This quote is counted with no doc fee. Ask for the amount, because it changes the total.");
  if (e.type === "lease" && q.down > 0) {
    add("medium", "Cash down on a lease", `${usd(q.down)} up front lowers the payment but not the price. If the car is totaled or stolen early, you usually don't get it back.`);
  }
  if (e.excessMiles > 0) add("medium", "Not enough miles", `You'd run over by about ${Math.round(e.excessMiles).toLocaleString("en-US")} miles, or ${usd(e.mileageCost)}. Extra miles usually cost less when you buy them up front.`);
  if (e.type === "finance" && e.term > 72) add("medium", "Long loan", `${e.term} months costs ${usd(e.totalInterest)} in interest and raises the chance of owing more than the car is worth.`);
  if (e.type === "finance" && !blank(s.resalePct) && e.payoff > e.resale) {
    add("medium", "You'd owe more than the car is worth", `At month ${s.horizon} you'd owe ${usd(e.payoff)} on a car worth about ${usd(e.resale)}.`);
  }
  if (e.type === "lease") {
    const peer = rows.find((r) => r !== row && r.quote.type === "lease" && r.quote.term === q.term
      && r.quote.milesAllowed === q.milesAllowed && Math.abs(r.quote.residualPct - q.residualPct) >= 0.5);
    if (peer) add("medium", "Residual differs between quotes", `This quote uses ${pct(q.residualPct)} and ${peer.dealer} uses ${pct(peer.quote.residualPct)}. The leasing company sets it, so ask whether the trim, lender or mileage differs.`);
  }
  return out;
}

// ---------- Strategy ----------

// The best version of every negotiable term seen across the quotes, plus your own benchmarks.
function bestTerms(rows, s) {
  const min = (xs) => (xs.length ? Math.min(...xs) : null);
  const leases = rows.filter((r) => r.quote.type === "lease");
  const loans = rows.filter((r) => r.quote.type === "finance");
  const mfs = leases.map((r) => r.economics.moneyFactor);
  const aprs = loans.map((r) => r.economics.apr);
  if (!blank(s.benchmarkMF)) mfs.push(s.benchmarkMF);
  if (!blank(s.benchmarkAPR)) aprs.push(s.benchmarkAPR);
  // A quote that doesn't list a doc fee says nothing about what a fair one is.
  const docFees = rows.filter((r) => r.docFeeGiven).map((r) => r.quote.docFee);
  if (/^(ca|california)$/i.test(s.state.trim())) docFees.push(CA_DOC_FEE_CAP);
  const docFee = min(docFees);
  return { discountPct: Math.max(...rows.map((r) => r.discountPct)), docFee, moneyFactor: min(mfs), apr: min(aprs) };
}

function planFor(row, rows, s, best) {
  const { quote, economics: e } = row;
  // Start from the numbers as calculated, with any undisclosed rate filled in.
  let q = { ...quote, quotedMonthly: null, ...(e.type === "lease" ? { moneyFactor: e.moneyFactor } : { apr: e.apr }) };
  const levers = [];
  // Apply one change at a time, so the savings add up exactly to the gap between quote and target.
  const pull = (name, change, ask) => {
    const next = { ...q, ...change };
    const saves = spend(q, s) - spend(next, s);
    if (saves >= 1) { levers.push({ name, saves, ask }); q = next; }
  };

  if (row.gap > 0) {
    levers.push({ name: "Unexplained payment gap", saves: row.gap * e.term, ask: `Explain or remove the ${usd2(row.gap)} a month that your price, rate and fees don't account for.` });
  }
  const targetPrice = Math.round(quote.msrp * (1 - best.discountPct / 100));
  pull("Selling price", { price: Math.min(quote.price, targetPrice) }, `Bring the selling price to ${usd(targetPrice)} before incentives (${pct(best.discountPct)} off MSRP).`);
  pull("Add-ons", { addOns: 0 }, `Remove the ${usd(quote.addOns)} of dealer add-ons.`);
  if (e.type === "lease" && best.moneyFactor !== null) {
    pull("Money factor", { moneyFactor: Math.min(q.moneyFactor, best.moneyFactor) }, `Use a money factor of ${best.moneyFactor.toFixed(5)}, with no dealer markup.`);
  }
  if (e.type === "finance" && best.apr !== null) {
    pull("Loan rate", { apr: Math.min(q.apr, best.apr) }, `Match ${pct(best.apr, 2)} APR for ${quote.term} months.`);
  }
  if (best.docFee !== null) pull("Doc fee", { docFee: Math.min(quote.docFee, best.docFee) }, `Bring the doc fee to ${usd(best.docFee)}, or take the difference off the price.`);
  levers.sort((a, b) => b.saves - a.saves);

  const target = economics(q, s);
  const openingQuote = { ...q, price: Math.min(q.price, Math.round(quote.msrp * (1 - (best.discountPct + s.openingGapPct) / 100))) };
  const opening = economics(openingQuote, s);
  const quotedMonthly = e.monthly + Math.max(0, row.gap);
  return {
    dealer: row.dealer, index: row.index, type: e.type, term: e.term, levers,
    totalSavings: levers.reduce((sum, l) => sum + l.saves, 0), targetPerMonth: target.perMonth,
    opening: { price: openingQuote.price, monthly: opening.monthly, dueAtSigning: opening.dueAtSigning },
    target: { price: q.price, monthly: target.monthly, dueAtSigning: target.dueAtSigning },
    current: { price: quote.price, monthly: quotedMonthly, dueAtSigning: e.dueAtSigning + (e.type === "lease" ? Math.max(0, row.gap) : 0) },
    email: writeEmail(row, rows, s, levers, { price: openingQuote.price, monthly: opening.monthly, dueAtSigning: opening.dueAtSigning }),
  };
}

function writeEmail(row, rows, s, levers, opening) {
  const { quote: q, economics: e } = row;
  const car = s.vehicle || "the car";
  const lines = [`Subject: ${s.vehicle || "Your quote"}: ready to decide`, "", "Hi,", ""];
  lines.push(`Thanks for the ${e.type} quote on ${car}. I'm comparing written quotes and plan to go with the best complete offer.`);
  // Only cite competition that is really in the user's quotes.
  const rival = rows.filter((r) => r !== row && r.discountPct > row.discountPct + 0.05).sort((a, b) => b.discountPct - a.discountPct)[0];
  if (rival) lines.push("", `I have another written quote at ${pct(rival.discountPct)} off MSRP before incentives. Yours is at ${pct(row.discountPct)}.`);
  lines.push("", "I'd move forward on these terms:", "");
  lines.push(`- Selling price of ${usd(opening.price)} before incentives and fees`);
  for (const l of levers) if (l.name !== "Selling price") lines.push(`- ${l.ask}`);
  const cash = e.type === "lease" ? `${usd(opening.dueAtSigning)} total due at signing` : `${usd(opening.dueAtSigning)} down`;
  lines.push(`- ${usd2(opening.monthly)} a month with tax for ${q.term} months, ${cash}`);
  lines.push("", e.type === "lease"
    ? "Please reply with a worksheet that shows the selling price, money factor, residual, every fee and the total due at signing."
    : "Please reply with an out-the-door price that shows the selling price, every fee, tax and the APR.");
  lines.push("", "Thanks");
  return lines.join("\n");
}

const TACTICS = [
  { they: "What monthly payment are you looking for?", you: "I'm negotiating the selling price first. Once we agree on that, we can work out the payment.", why: "A payment target lets them stretch the term or raise the rate and still hit your number." },
  { they: "This price is only good today.", you: "I understand. Please put it in writing, and I'll give you an answer when I've compared it.", why: "Most offers can be repeated, and a written one is easier to compare." },
  { they: "The add-ons are already installed.", you: "I didn't ask for them. Please take them off the price or find me a car without them.", why: "The cost to the dealer is often far below the price on the sheet." },
  { they: "We can't go any lower.", you: "Thanks for telling me. If that changes this week, send me a revised worksheet.", why: "Being willing to leave is your strongest position. Then use your next-best quote." },
];

export function analyze(rawQuotes, rawSettings = {}) {
  const cmp = compareQuotes(rawQuotes, rawSettings);
  const { rows, ranked, settings: s } = cmp;
  const result = { ...cmp, flags: {}, plans: [], tactics: TACTICS, focus: null, backup: null, notes: [] };
  if (!rows.length) return result;

  const best = bestTerms(rows, s);
  for (const r of rows) result.flags[r.index] = flagsFor(r, rows, s);
  result.plans = rows.map((r) => planFor(r, rows, s, best));
  result.bestTerms = best;

  // Negotiate first where the finished deal would be cheapest, not where today's quote is.
  const planOf = (r) => result.plans.find((p) => p.index === r.index);
  const order = [...ranked].sort((a, b) => planOf(a).targetPerMonth - planOf(b).targetPerMonth || a.perMonth - b.perMonth);
  if (order.length) result.focus = order[0].index;
  result.backup = ranked.find((r) => r.index !== result.focus)?.index ?? null;

  if (rows.length === 1) result.notes.push("You have one quote. Get at least two more for the same trim: without them the target is only this quote with the extras removed.");
  const msrps = rows.map((r) => r.quote.msrp);
  if (Math.max(...msrps) > Math.min(...msrps) * 1.05) result.notes.push("The MSRPs differ by more than 5%. Make sure these are the same model, trim and options.");
  if (cmp.unranked.length) result.notes.push("Loan quotes aren't ranked yet. Enter what you expect the car to be worth when you'd sell it, as a percent of MSRP.");
  const months = new Set(ranked.map((r) => r.economics.months));
  if (months.size > 1) result.notes.push("These quotes cover different lengths of time, so compare the cost per month and not the totals.");
  return result;
}
