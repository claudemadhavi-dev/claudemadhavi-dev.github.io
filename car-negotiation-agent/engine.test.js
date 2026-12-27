import { test } from "node:test";
import assert from "node:assert/strict";
import { analyze, compareQuotes, financeEconomics, leaseEconomics, loanBalance, loanPayment, validateQuote } from "./engine.js";
import { SAMPLE } from "./sample.js";

const near = (actual, expected, tol = 0.01) => assert.ok(Math.abs(actual - expected) <= tol, `${actual} is not close to ${expected}`);

const lease = { dealer: "L", type: "lease", msrp: 40000, price: 37000, docFee: 0, acquisitionFee: 1000, term: 36, residualPct: 60, moneyFactor: 0.002 };
const loan = { dealer: "F", type: "finance", msrp: 40000, price: 30000, docFee: 0, term: 60, apr: 6 };

test("lease payment matches a hand calculation", () => {
  // cap 38,000, residual 24,000: depreciation 14,000/36 = 388.89, rent 62,000 x 0.002 = 124.00
  const e = leaseEconomics(lease, { taxRate: 10 });
  near(e.depreciation, 388.89);
  near(e.rent, 124);
  near(e.monthly, 512.89 * 1.1);
  near(e.total, e.monthly * 36);
  near(e.aprEquivalent, 4.8);
});

test("cash down lowers the payment, is taxed, and counts in the total", () => {
  const e = leaseEconomics({ ...lease, down: 3600, dispositionFee: 400, govFees: 500 }, { taxRate: 10 });
  near(e.basePayment, (34400 - 24000) / 36 + 58400 * 0.002);
  near(e.dueAtSigning, 3600 + 360 + 500 + e.monthly);
  near(e.total, 3600 + 360 + 500 + 400 + e.monthly * 36);
});

test("states that tax the full price put the tax at signing", () => {
  const e = leaseEconomics(lease, { taxRate: 10, leaseTax: "price" });
  near(e.monthly, 512.89);
  near(e.upfrontTax, 3700);
});

test("undisclosed money factor is recovered from the payment", () => {
  const known = leaseEconomics({ ...lease, down: 1000 }, { taxRate: 8 });
  const e = leaseEconomics({ ...lease, down: 1000, moneyFactor: null, quotedMonthly: known.monthly }, { taxRate: 8 });
  assert.equal(e.mfImplied, true);
  near(e.moneyFactor, 0.002, 1e-9);
});

test("running over the mileage limit is charged for the whole term", () => {
  const e = leaseEconomics({ ...lease, milesAllowed: 10000, excessMileFee: 0.2 }, { milesPerYear: 12000 });
  near(e.mileageCost, 6000 * 0.2);
});

test("loan payment and balance match standard amortization", () => {
  near(loanPayment(30000, 6, 60), 579.98); // published value for $30,000 at 6% for 60 months
  near(loanPayment(12000, 0, 48), 250);
  near(loanBalance(30000, 6, 60, 60), 0);
  let balance = 30000;
  for (let i = 0; i < 36; i++) balance = balance * 1.005 - loanPayment(30000, 6, 60);
  near(loanBalance(30000, 6, 60, 36), balance);
});

test("undisclosed APR is recovered from the payment", () => {
  near(financeEconomics({ ...loan, apr: null, quotedMonthly: loanPayment(30000, 6, 60) }).apr, 6, 1e-4);
});

test("loan cost is cash paid plus payoff minus resale value", () => {
  const e = financeEconomics({ ...loan, down: 5000 }, { horizon: 36, resalePct: 50 });
  near(e.total, 5000 + e.monthly * 36 + e.payoff - 20000);
  near(financeEconomics({ ...loan, down: 99999 }).monthly, 0);
});

test("a loan with no resale estimate isn't ranked", () => {
  const r = compareQuotes([lease, loan]);
  assert.deepEqual(r.ranked.map((x) => x.dealer), ["L"]);
  assert.deepEqual(r.unranked.map((x) => x.dealer), ["F"]);
});

test("a padded payment is flagged and counted at the higher figure", () => {
  const honest = leaseEconomics(lease).monthly;
  const r = analyze([{ ...lease, quotedMonthly: honest + 30 }]);
  assert.ok(r.flags[0].some((f) => f.title.startsWith("Payment doesn't match")));
  near(r.rows[0].total, (honest + 30) * 36);
  near(r.plans[0].totalSavings, 30 * 36);
});

test("a payment quoted before tax isn't mistaken for a discount", () => {
  const e = leaseEconomics(lease, { taxRate: 9 });
  const r = analyze([{ ...lease, quotedMonthly: Math.round(e.basePayment) }], { taxRate: 9 });
  assert.ok(r.flags[0].some((f) => f.title.includes("leaves out tax")));
  near(r.rows[0].total, e.total);
});

test("bad quotes are rejected with a reason and don't break the rest", () => {
  assert.ok(validateQuote({ ...lease, moneyFactor: 4.8 })[0].includes("2400"));
  assert.ok(validateQuote({ ...lease, price: -1 }).length);
  assert.ok(validateQuote({ ...lease, price: NaN }).length);
  const r = analyze([{ dealer: "Empty", type: "lease" }, { ...lease, moneyFactor: null, quotedMonthly: 50 }, lease]);
  assert.equal(r.invalid.length, 2);
  assert.equal(r.rows.length, 1);
  assert.equal(analyze([]).focus, null);
});

test("lever savings add up to the gap between the quote and the target", () => {
  const r = analyze(SAMPLE.quotes, SAMPLE.settings);
  const a = r.plans[0];
  const target = leaseEconomics({ ...SAMPLE.quotes[0], price: a.target.price, addOns: 0, moneyFactor: r.bestTerms.moneyFactor }, SAMPLE.settings);
  near(a.totalSavings, r.rows[0].total - target.total);
  assert.ok(a.opening.monthly < a.target.monthly && a.target.monthly < a.current.monthly);
});

test("a missing doc fee doesn't become everyone's target", () => {
  const { docFee, ...noFee } = lease;
  const r = analyze([noFee, { ...lease, docFee: 499 }]);
  assert.equal(r.bestTerms.docFee, 499);
  assert.ok(r.flags[0].some((f) => f.title === "Doc fee not listed"));
});

test("California doc fee cap applies only in California", () => {
  const q = { ...lease, docFee: 499 };
  const capped = (state) => analyze([q], { state }).flags[0].some((f) => f.title.includes("California"));
  assert.equal(capped("CA"), true);
  assert.equal(capped("TX"), false);
});

test("emails cite a competing quote only when a better one exists", () => {
  const better = { ...lease, dealer: "Rival Motors", price: 35000 };
  const [weak, strong] = analyze([lease, better]).plans;
  assert.match(weak.email, /another written quote at 12\.5% off/);
  assert.doesNotMatch(weak.email, /Rival Motors/);
  assert.doesNotMatch(strong.email, /another written quote/);
});
