// Execution accuracy: does the agent's result contain the reference result?
//
// - Row counts must match.
// - Each expected row must be contained in an actual row (the agent may return
//   extra columns, e.g. the metric alongside the "which carrier" answer).
// - Numbers compare at 2 decimals, strings case-insensitively.
// - Unordered by default; set "ordered": true in a case to require row order.

import type { EsqlResult } from "../src/es";

export function normalize(v: unknown): string {
  if (v === null || v === undefined) return "null";
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : v.toFixed(2).replace(/\.?0+$/, "");
  if (typeof v === "boolean") return String(v);
  if (Array.isArray(v)) return v.map(normalize).sort().join(",");
  const s = String(v).trim().toLowerCase();
  return /^-?\d+(\.\d+)?$/.test(s) ? normalize(Number(s)) : s;
}

function contains(actualRow: string[], expectedRow: string[]): boolean {
  const pool = [...actualRow];
  for (const v of expectedRow) {
    const i = pool.indexOf(v);
    if (i < 0) return false;
    pool.splice(i, 1);
  }
  return true;
}

export interface Comparison {
  pass: boolean;
  reason?: string;
}

export function compareResults(
  expected: EsqlResult,
  actual: { values?: unknown[][] },
  ordered: boolean,
): Comparison {
  const exp = expected.values.map((r) => r.map(normalize));
  const act = (actual.values ?? []).map((r) => r.map(normalize));

  if (exp.length !== act.length) {
    return { pass: false, reason: `expected ${exp.length} rows, got ${act.length}` };
  }

  if (ordered) {
    for (let i = 0; i < exp.length; i++) {
      if (!contains(act[i]!, exp[i]!)) {
        return { pass: false, reason: `row ${i}: expected [${exp[i]}] in [${act[i]}]` };
      }
    }
    return { pass: true };
  }

  const used = new Set<number>();
  for (const e of exp) {
    const j = act.findIndex((a, k) => !used.has(k) && contains(a, e));
    if (j < 0) return { pass: false, reason: `no row matching [${e}]` };
    used.add(j);
  }
  return { pass: true };
}
