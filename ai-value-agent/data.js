// Turns row-level experiment data into the numbers engine.js needs.

export function parseCsv(text) {
  const rows = [];
  let row = [], cell = "", quoted = false;
  const endRow = () => { row.push(cell); if (row.length > 1 || row[0] !== "") rows.push(row); row = []; cell = ""; };
  text = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n") endRow();
    else if (c !== "\r") cell += c;
  }
  endRow();
  const [header = [], ...body] = rows;
  const columns = header.map((h) => h.trim());
  return { columns, rows: body.map((r) => Object.fromEntries(columns.map((c, i) => [c, (r[i] ?? "").trim()]))) };
}

const TRUTHY = { true: 1, yes: 1, won: 1, false: 0, no: 0, lost: 0 };
const toNumber = (v) => v === "" ? NaN : v.toLowerCase() in TRUTHY ? TRUTHY[v.toLowerCase()] : Number(v.replace(/[$,%]/g, ""));

/** Column summaries only. Values are listed only when a column has 12 or fewer distinct ones. */
export function describe({ columns, rows }) {
  return { rows: rows.length, columns: columns.map((name) => {
    const values = rows.map((r) => r[name]);
    const present = values.filter((v) => v !== "");
    const counts = new Map();
    for (const v of present) counts.set(v, (counts.get(v) ?? 0) + 1);
    const nums = present.map(toNumber);
    const numeric = present.length > 0 && nums.every(Number.isFinite);
    return { name, missing: values.length - present.length, distinct: counts.size,
      ...(counts.size <= 12 ? { values: Object.fromEntries(counts) } : {}),
      ...(numeric ? { mean: nums.reduce((a, b) => a + b, 0) / nums.length } : {}) };
  }) };
}

function stats(values) {
  const n = values.length;
  const mean = values.reduce((a, b) => a + b, 0) / n;
  return { n, mean, ss: values.reduce((a, b) => a + (b - mean) ** 2, 0) };
}

// How alike rows from the same rep or account are, from a one-way analysis of variance within each group.
function similarity(arms) {
  let within = 0, between = 0, dfWithin = 0, dfBetween = 0, n = 0, sumSquares = 0, clusters = 0, sizeTerm = 0;
  for (const arm of arms) {
    const byCluster = new Map();
    for (const r of arm) byCluster.has(r.cluster) ? byCluster.get(r.cluster).push(r) : byCluster.set(r.cluster, [r]);
    const mean = stats(arm.map((r) => r.y)).mean;
    let armSquares = 0;
    for (const members of byCluster.values()) {
      const c = stats(members.map((r) => r.y));
      within += c.ss; between += c.n * (c.mean - mean) ** 2;
      armSquares += c.n ** 2;
    }
    n += arm.length; clusters += byCluster.size; sumSquares += armSquares;
    dfWithin += arm.length - byCluster.size; dfBetween += byCluster.size - 1;
    sizeTerm += arm.length - armSquares / arm.length;
  }
  const clusterSize = sumSquares / n; // weighted, so a few very large reps count for what they are
  if (dfWithin < 1 || dfBetween < 1) return { clusterSize, icc: null, clusters };
  const msb = between / dfBetween, msw = within / dfWithin, k = sizeTerm / dfBetween;
  const denominator = msb + (k - 1) * msw;
  return { clusterSize, icc: denominator > 0 ? Math.max(0, Math.min(1, (msb - msw) / denominator)) : 0, clusters };
}

/** Group sizes, results and spread for one comparison, ready to use as fields of an initiative. */
export function measure({ columns, rows }, o) {
  const used = [o.groupColumn, o.outcomeColumn, o.clusterColumn, o.periodColumn].filter(Boolean);
  const missing = used.filter((c) => !columns.includes(c));
  if (missing.length) throw new Error(`No column named ${missing.join(" or ")}. Columns are: ${columns.join(", ")}`);
  if (o.periodColumn && !(o.preValue && o.postValue)) throw new Error("With a period column, give both the before value and the after value.");

  let dropped = 0;
  const pick = (group, period) => {
    const out = [];
    for (const r of rows) {
      if (r[o.groupColumn] !== group || (period !== undefined && r[o.periodColumn] !== period)) continue;
      const y = toNumber(r[o.outcomeColumn]);
      if (!Number.isFinite(y)) { dropped++; continue; }
      if (o.metric === "rate" && y !== 0 && y !== 1) throw new Error(`For a rate, ${o.outcomeColumn} must be yes/no or 1/0 on every row.`);
      out.push({ y, cluster: o.clusterColumn ? r[o.clusterColumn] : null });
    }
    if (out.length < 2) throw new Error(`Fewer than 2 usable rows where ${o.groupColumn} is ${group}${period !== undefined ? ` and ${o.periodColumn} is ${period}` : ""}.`);
    return out;
  };
  const post = o.periodColumn ? o.postValue : undefined;
  const ai = pick(o.aiValue, post), base = pick(o.baseValue, post);
  const a = stats(ai.map((r) => r.y)), b = stats(base.map((r) => r.y));
  const scale = o.metric === "rate" ? 100 : 1;
  const result = { metric: o.metric, aiN: a.n, aiMean: a.mean * scale, baseN: b.n, baseMean: b.mean * scale };
  if (o.metric !== "rate") result.sd = Math.sqrt((a.ss + b.ss) / (a.n + b.n - 2));
  if (o.periodColumn) {
    result.aiPre = stats(pick(o.aiValue, o.preValue).map((r) => r.y)).mean * scale;
    result.basePre = stats(pick(o.baseValue, o.preValue).map((r) => r.y)).mean * scale;
  }
  if (o.clusterColumn) Object.assign(result, similarity([ai, base]));
  return { ...result, rowsDroppedForMissingOutcome: dropped };
}
