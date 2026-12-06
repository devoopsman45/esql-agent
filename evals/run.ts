// Eval harness: runs each question through the running agent (wrangler dev or a
// deployed Worker), runs the reference ES|QL directly, and compares results.
//
//   npm run eval                                  # default model
//   npm run eval -- --model claude-sonnet-5-5
//   npm run eval -- --only cancel-pct --url https://esql-agent.example.workers.dev

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { runEsql, type EsConnection } from "../src/es";
import { compareResults } from "./compare";

interface EvalCase {
  id: string;
  category: string;
  question: string;
  reference: string | null; // null = the agent should answer "not answerable"
  ordered?: boolean;
}

// List prices in USD per million tokens (Nov 2026). Cache reads are
// approximated at 0.1x input and cache writes at 1.25x input.
const PRICES: Record<string, { in: number; out: number }> = {
  "claude-haiku-5-5": { in: 0.1, out: 0.5 },
  "claude-sonnet-5-5": { in: 2, out: 10 },
  "claude-opus-5-5": { in: 4, out: 20 },
};

const { values: args } = parseArgs({
  options: {
    model: { type: "string" },
    file: { type: "string", default: "evals/flights.jsonl" },
    url: { type: "string", default: process.env.AGENT_URL ?? "http://localhost:8787" },
    only: { type: "string" },
  },
});

const es: EsConnection = {
  url: process.env.ES_URL ?? "http://localhost:9200",
  apiKey: process.env.ES_API_KEY ?? "",
};
const token = process.env.API_TOKEN ?? "";
if (!es.apiKey || !token) {
  console.error("ES_API_KEY and API_TOKEN must be set (npm run eval loads .dev.vars).");
  process.exit(1);
}

const cases: EvalCase[] = readFileSync(args.file!, "utf8")
  .split("\n")
  .filter((l) => l.trim())
  .map((l) => JSON.parse(l))
  .filter((c: EvalCase) => !args.only || c.id === args.only);

interface Row {
  id: string;
  category: string;
  pass: boolean;
  reason?: string;
  repairs: number;
  latencyMs: number;
  model?: string;
  esql?: string;
  usage?: { input: number; output: number; cacheRead: number; cacheWrite: number };
}
const rows: Row[] = [];

for (const c of cases) {
  const res = await fetch(`${args.url}/api/ask`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({ question: c.question, model: args.model, summarize: false }),
  });
  const r: any = await res.json();

  let pass = false;
  let reason: string | undefined;
  if (!res.ok && r.answerable !== true) {
    reason = r.error ?? `HTTP ${res.status}`;
  } else if (c.reference === null) {
    pass = r.answerable === false;
    if (!pass) reason = "expected the agent to decline";
  } else if (r.answerable === false) {
    reason = `agent declined: ${r.notes}`;
  } else if (!r.ok) {
    reason = r.error;
  } else {
    const expected = await runEsql(es, c.reference);
    ({ pass, reason } = compareResults(expected, r, c.ordered ?? false));
  }

  const row: Row = {
    id: c.id,
    category: c.category,
    pass,
    reason,
    repairs: r.attempts?.length ?? 0,
    latencyMs: r.latencyMs ?? 0,
    model: r.model,
    esql: r.esql,
    usage: r.usage,
  };
  rows.push(row);
  console.log(
    `${pass ? "PASS" : "FAIL"}  ${c.id.padEnd(26)} ${String(row.latencyMs).padStart(6)} ms  repairs=${row.repairs}` +
      (reason ? `  (${reason})` : ""),
  );
}

// Summary
const model = rows.find((r) => r.model)?.model ?? args.model ?? "default";
const passed = rows.filter((r) => r.pass).length;
console.log(`\nModel: ${model}`);
console.log(`Accuracy: ${passed}/${rows.length} (${((100 * passed) / rows.length).toFixed(1)}%)`);

const byCat = new Map<string, { pass: number; total: number }>();
for (const r of rows) {
  const s = byCat.get(r.category) ?? { pass: 0, total: 0 };
  s.total++;
  if (r.pass) s.pass++;
  byCat.set(r.category, s);
}
for (const [cat, s] of byCat) console.log(`  ${cat.padEnd(14)} ${s.pass}/${s.total}`);

const tokens = rows.reduce(
  (t, r) => {
    if (r.usage) {
      t.input += r.usage.input;
      t.output += r.usage.output;
      t.cacheRead += r.usage.cacheRead;
      t.cacheWrite += r.usage.cacheWrite;
    }
    return t;
  },
  { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
);
const price = PRICES[model];
const cost = price
  ? ((tokens.input + tokens.cacheWrite * 1.25 + tokens.cacheRead * 0.1) * price.in + tokens.output * price.out) / 1e6
  : undefined;
const avgLatency = Math.round(rows.reduce((s, r) => s + r.latencyMs, 0) / Math.max(rows.length, 1));
console.log(
  `Tokens: in ${tokens.input}, cache read ${tokens.cacheRead}, cache write ${tokens.cacheWrite}, out ${tokens.output}` +
    (cost !== undefined ? `  ~ $${cost.toFixed(4)}` : ""),
);
console.log(`Avg latency: ${avgLatency} ms, repairs: ${rows.reduce((s, r) => s + r.repairs, 0)}`);

mkdirSync("evals/results", { recursive: true });
const out = `evals/results/${new Date().toISOString().replace(/[:.]/g, "-")}-${model}.jsonl`;
writeFileSync(out, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
console.log(`Details: ${out}`);
