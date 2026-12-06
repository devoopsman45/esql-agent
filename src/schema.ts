// Schema discovery: column names/types plus real values for low-cardinality
// keyword fields. The sampled values stop the model from guessing
// "Germany" when the data says "DE".

import { runEsql, type EsConnection } from "./es";

export interface FieldInfo {
  name: string;
  type: string;
  /** Most frequent values (keyword fields only). */
  sampleValues?: string[];
  /** True when the field has more distinct values than were sampled. */
  moreValues?: boolean;
}

export interface IndexSchema {
  index: string;
  docCount: number;
  fields: FieldInfo[];
  fetchedAt: number;
}

const TTL_MS = 10 * 60 * 1000;
const SAMPLE_SIZE = 20;
const MAX_SAMPLED_FIELDS = 25;

// Per-isolate cache. v0.2 moves this into the Durable Object.
const cache = new Map<string, IndexSchema>();

export function quoteIdent(name: string): string {
  return /^[A-Za-z_@][A-Za-z0-9_.@]*$/.test(name) ? name : "`" + name.replace(/`/g, "``") + "`";
}

export async function getSchema(es: EsConnection, index: string): Promise<IndexSchema> {
  const hit = cache.get(index);
  if (hit && Date.now() - hit.fetchedAt < TTL_MS) return hit;

  const from = `FROM ${quoteIdent(index)}`;
  const [probe, count] = await Promise.all([
    runEsql(es, `${from} | LIMIT 0`),
    runEsql(es, `${from} | STATS c = COUNT(*)`),
  ]);

  const fields: FieldInfo[] = probe.columns
    .filter((c) => c.type !== "unsupported")
    .map((c) => ({ name: c.name, type: c.type }))
    .sort((a, b) => a.name.localeCompare(b.name)); // deterministic -> cache-friendly prompt

  const toSample = fields
    .filter((f) => f.type === "keyword" && !f.name.startsWith("_"))
    .slice(0, MAX_SAMPLED_FIELDS);

  await Promise.all(
    toSample.map(async (f) => {
      const col = quoteIdent(f.name);
      const r = await runEsql(
        es,
        `${from} | STATS c = COUNT(*) BY ${col} | SORT c DESC, ${col} ASC | LIMIT ${SAMPLE_SIZE + 1}`,
      );
      const i = r.columns.findIndex((c) => c.name === f.name);
      const vals = r.values.map((row) => row[i]).filter((v) => v !== null).map(String);
      f.moreValues = vals.length > SAMPLE_SIZE;
      f.sampleValues = vals.slice(0, SAMPLE_SIZE);
    }),
  );

  const schema: IndexSchema = {
    index,
    docCount: Number(count.values[0]?.[0] ?? 0),
    fields,
    fetchedAt: Date.now(),
  };
  cache.set(index, schema);
  return schema;
}

export function renderSchema(s: IndexSchema): string {
  const lines = [`Index: ${s.index} (${s.docCount} documents)`, "Fields:"];
  for (const f of s.fields) {
    let line = `- ${f.name} (${f.type})`;
    if (f.sampleValues?.length) {
      const vals = f.sampleValues.map((v) => JSON.stringify(v)).join(", ");
      line += f.moreValues ? ` - examples: ${vals}, ...` : ` - all values: ${vals}`;
    }
    lines.push(line);
  }
  return lines.join("\n");
}
