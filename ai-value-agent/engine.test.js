import { test } from "node:test";
import assert from "node:assert/strict";
import { analyze, evaluate, measuredEffect, normalCdf, sampleSize, validateWorkflow } from "./engine.js";
import { parseCsv, describe, measure } from "./data.js";
import { SAMPLE } from "./sample.js";

const near = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);
const winRate = { name: "A", motion: "New business", outcome: "Win rate", design: "randomized", metric: "rate", aiN: 10000, aiMean: 24, baseN: 10000, baseMean: 20,
  annualUnits: 5000, valuePerUnit: 10000, runCost: 200000, adoption: 90, quality: 95, qualityBar: 90 };

test("normal distribution matches published values", () => {
  near(normalCdf(0), 0.5, 1e-6);
  near(normalCdf(1.959964), 0.975, 1e-6);
  near(normalCdf(-1), 0.158655, 1e-6);
});

test("lift and standard error of a rate match a hand calculation", () => {
  const m = measuredEffect(winRate);
  near(m.effect, 0.04, 1e-12);
  near(m.se, Math.sqrt(0.24 * 0.76 / 10000 + 0.2 * 0.8 / 10000), 1e-12);
  near(m.lift, 0.2, 1e-12);
});

test("reported value is lift x volume x value x margin", () => {
  near(evaluate(winRate).reported, 0.04 * 5000 * 10000 * 0.78, 1e-6);
});

test("fewer hours is a gain, priced at the share of time put to use", () => {
  const r = evaluate({ design: "randomized", metric: "hours", aiN: 500, aiMean: 6, baseN: 500, baseMean: 8, sd: 2, annualUnits: 1000, runCost: 1000 }, { hourlyCost: 100, realization: 50 });
  near(r.reported, 2 * 1000 * 100 * 0.5, 1e-6);
});

test("a comparison group's own change is removed", () => {
  const m = measuredEffect({ ...winRate, design: "did", aiPre: 21, basePre: 20 });
  near(m.effect, 0.03, 1e-12);
  near(m.expected, 0.21, 1e-12);
});

test("grouped units widen the uncertainty by the design effect", () => {
  const a = measuredEffect(winRate).se;
  near(measuredEffect({ ...winRate, clusterSize: 11, icc: 0.1 }).se / a, Math.sqrt(2), 1e-9);
});

test("the same result is worth less when the study is weaker", () => {
  const value = (design) => evaluate({ ...winRate, design, adoption: 100, aiPre: 20, basePre: 20 }).value;
  const order = ["randomized", "holdout", "did", "matched", "prepost", "users", "survey"].map(value);
  for (let i = 1; i < order.length; i++) assert.ok(order[i] < order[i - 1], `design ${i}`);
});

test("studies of users only are scaled by how many people use it", () => {
  near(evaluate({ ...winRate, design: "users", adoption: 50 }).reported, evaluate(winRate).reported / 2, 1e-6);
});

test("decisions", () => {
  const decide = (change) => evaluate({ ...winRate, ...change }).decision;
  assert.equal(decide({}), "scale");
  assert.equal(decide({ quality: 80 }), "iterate");
  assert.equal(decide({ aiMean: 20 }), "stop");
  assert.equal(decide({ aiMean: 20.8, adoption: 20, runCost: 400000 }), "iterate");
  assert.equal(decide({ design: "users" }), "test");
  assert.equal(decide({ design: "users", aiMean: 20.1 }), "stop");
  assert.equal(decide({ aiN: 300, baseN: 300, aiMean: 21 }), "test");
  assert.equal(decide({ aiN: null, aiMean: null, baseN: null, baseMean: null }), "test");
});

test("a shorter sales cycle counts only as revenue that starts sooner", () => {
  const r = evaluate({ ...winRate, metric: "days", aiMean: 60, baseMean: 65, sd: 20 });
  near(r.reported, 5 * 5000 * 10000 * 0.78 / 365, 1e-6);
});

test("contract revenue scales with the years counted, hours don't", () => {
  near(evaluate(winRate, { yearsCounted: 3 }).reported, 3 * evaluate(winRate).reported, 1e-3);
});

test("the chain shows where the value stops", () => {
  const states = (change) => Object.values(evaluate({ ...winRate, behaviorAi: 60, behaviorBase: 40, ...change }).chain).map((c) => c.state);
  assert.deepEqual(states({}), ["yes", "yes", "yes", "yes"]);
  assert.deepEqual(states({ adoption: 20 }), ["no", "yes", "yes", "yes"]);
  assert.deepEqual(states({ behaviorAi: 40 }), ["yes", "no", "yes", "yes"]);
  assert.deepEqual(states({ aiMean: 20 }), ["yes", "yes", "no", "no"]);
  assert.deepEqual(states({ design: "users" }).slice(2), ["unclear", "unclear"]);
  assert.deepEqual(states({ aiN: null, aiMean: null, behaviorAi: null, behaviorBase: null, adoption: null }), ["missing", "missing", "missing", "missing"]);
});

test("used but no new habits goes back to the product team", () => {
  const unclear = { ...winRate, aiN: 300, baseN: 300, aiMean: 21 };
  assert.equal(evaluate({ ...unclear, behaviorAi: 41, behaviorBase: 40 }).decision, "iterate");
  assert.equal(evaluate({ ...unclear, behaviorAi: 70, behaviorBase: 40 }).decision, "test");
});

test("a workflow that hasn't launched gets a plan from its baseline", () => {
  const x = { ...winRate, aiN: null, aiMean: null, baseN: null };
  assert.deepEqual(validateWorkflow(x), []);
  const r = evaluate(x);
  assert.equal(r.measured, false);
  // $200K / (5,000 x $10,000 x 78%) is 0.51 points
  near(r.breakEvenResult, 20 + 100 * 200000 / (5000 * 10000 * 0.78), 1e-9);
  assert.ok(r.test.perGroup > 0 && r.plan.length === 5);
  assert.ok(evaluate({ ...x, lagDays: 70 }).test.weeks === r.test.weeks + 10);
  assert.equal(evaluate({ ...x, runCost: 1e9 }).breakEvenResult, null);
});

test("a broken randomization split is flagged", () => {
  const titles = (x) => analyze([x]).rows[0].flags.map((f) => f.title);
  assert.ok(titles({ ...winRate, aiN: 11000, baseN: 9000, aiShare: 50 }).includes("Groups are the wrong size"));
  assert.ok(!titles({ ...winRate, aiShare: 50 }).includes("Groups are the wrong size"));
});

test("two tools claiming one outcome aren't both counted in full", () => {
  const one = analyze([winRate]).portfolio.value;
  near(analyze([winRate, { ...winRate, name: "B" }]).portfolio.value, one * 1.5, 1e-6);
  near(analyze([winRate, { ...winRate, name: "B", outcome: "Deal size" }]).portfolio.value, one * 2, 1e-6);
});

test("sample size matches the standard formula", () => {
  // 20% vs 24%, 80% power, 5% two-sided, unpooled variance.
  near(sampleSize({ metric: "rate", baseline: 20, delta: 0.04 }), 1680, 3);
  near(sampleSize({ metric: "hours", sd: 1, delta: 0.5 }), 63, 1);
});

test("incomplete input gives an error, not a number", () => {
  assert.ok(validateWorkflow({ ...winRate, baseN: null }).length);
  assert.ok(validateWorkflow({ ...winRate, metric: "hours" }).length);
  assert.ok(validateWorkflow({}).length);
  assert.equal(analyze([{}, winRate]).rows.length, 1);
});

test("the example company is complete and covers every decision", () => {
  const r = analyze(SAMPLE.workflows, SAMPLE.settings);
  assert.equal(r.invalid.length, 0);
  assert.deepEqual([...new Set(r.rows.map((x) => x.decision))], ["scale", "iterate", "test", "stop"]);
  assert.doesNotMatch(r.summary, /NaN|undefined|Infinity/);
});

test("CSV parsing handles quotes, commas and Windows line endings", () => {
  const { columns, rows } = parseCsv('\uFEFFid,note\r\n1,"a, ""b"""\r\n2,\r\n');
  assert.deepEqual(columns, ["id", "note"]);
  assert.deepEqual(rows, [{ id: "1", note: 'a, "b"' }, { id: "2", note: "" }]);
});

test("group results from rows, with values hidden for detailed columns", () => {
  const lines = ["rep,group,won"];
  for (let r = 0; r < 20; r++) for (let i = 0; i < 10; i++) lines.push(`r${r},${r % 2 ? "ai" : "no"},${r % 4 < 2 ? "yes" : "no"}`);
  const data = parseCsv(lines.join("\n"));
  const m = measure(data, { metric: "rate", groupColumn: "group", aiValue: "ai", baseValue: "no", outcomeColumn: "won", clusterColumn: "rep" });
  assert.deepEqual([m.aiN, m.aiMean, m.baseN, m.baseMean], [100, 50, 100, 50]);
  near(m.clusterSize, 10, 1e-9);
  near(m.icc, 1, 1e-9); // every deal under a rep has the same result
  assert.equal(describe(data).columns[0].values, undefined);
  assert.throws(() => measure(data, { metric: "rate", groupColumn: "nope", outcomeColumn: "won" }), /No column named nope/);
});
