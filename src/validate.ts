// Guardrails on generated ES|QL. Defence in depth only: the real boundary is
// the read-only ES API key scoped to the allowed indices.

export class ValidationError extends Error {
  override name = "ValidationError";
}

const BLOCKED_COMMANDS = new Set(["ENRICH", "LOOKUP"]);

/** Split on top-level pipes, respecting "strings", """triple strings""", `identifiers`, and comments. */
export function splitPipes(q: string): string[] {
  const parts: string[] = [];
  let cur = "";
  let i = 0;
  while (i < q.length) {
    const c = q[i]!;
    if (q.startsWith('"""', i)) {
      const end = q.indexOf('"""', i + 3);
      if (end < 0) throw new ValidationError("Unterminated string literal");
      cur += q.slice(i, end + 3);
      i = end + 3;
    } else if (c === '"') {
      let j = i + 1;
      while (j < q.length && q[j] !== '"') j += q[j] === "\\" ? 2 : 1;
      if (j >= q.length) throw new ValidationError("Unterminated string literal");
      cur += q.slice(i, j + 1);
      i = j + 1;
    } else if (c === "`") {
      let j = i + 1;
      while (j < q.length) {
        if (q[j] === "`") {
          if (q[j + 1] === "`") {
            j += 2;
            continue;
          }
          break;
        }
        j++;
      }
      if (j >= q.length) throw new ValidationError("Unterminated quoted identifier");
      cur += q.slice(i, j + 1);
      i = j + 1;
    } else if (q.startsWith("//", i)) {
      const end = q.indexOf("\n", i);
      i = end < 0 ? q.length : end;
    } else if (q.startsWith("/*", i)) {
      const end = q.indexOf("*/", i + 2);
      if (end < 0) throw new ValidationError("Unterminated comment");
      cur += " ";
      i = end + 2;
    } else if (c === "|") {
      parts.push(cur);
      cur = "";
      i++;
    } else {
      cur += c;
      i++;
    }
  }
  parts.push(cur);
  return parts;
}

function unquote(s: string): string {
  const t = s.trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("`") && t.endsWith("`"))) {
    return t.slice(1, -1);
  }
  return t;
}

export interface ValidatedQuery {
  query: string;
  limitApplied: boolean;
}

export function validateQuery(
  raw: string,
  allowedIndices: string[],
  maxRows: number,
): ValidatedQuery {
  let q = raw
    .trim()
    .replace(/^```(?:esql)?\s*/i, "")
    .replace(/\s*```$/, "")
    .replace(/;+\s*$/, "")
    .trim();
  if (!q) throw new ValidationError("Query is empty");

  const parts = splitPipes(q).map((p) => p.trim().replace(/\s+/g, " "));
  if (parts.some((p) => !p)) throw new ValidationError("Empty command between pipes");

  // Source command: FROM <allowed indices> [METADATA ...]
  const head = parts[0]!;
  const from = /^FROM\s+(.+)$/i.exec(head);
  if (!from) throw new ValidationError("Query must start with FROM <index>");
  const sources = from[1]!.split(/\s+METADATA\s+/i)[0]!.split(",").map(unquote);
  for (const src of sources) {
    if (!allowedIndices.includes(src)) {
      throw new ValidationError(
        `Index "${src}" is not allowed. Query only: ${allowedIndices.join(", ")}`,
      );
    }
  }

  // Processing commands
  for (const p of parts.slice(1)) {
    const cmd = p.split(" ")[0]!.toUpperCase();
    if (cmd === "FROM" || cmd === "ROW" || cmd === "SHOW") {
      throw new ValidationError(`${cmd} is only allowed as the first command`);
    }
    if (BLOCKED_COMMANDS.has(cmd)) throw new ValidationError(`${cmd} is not allowed`);
  }

  // Row cap: the final command must be LIMIT <= maxRows.
  let limitApplied = false;
  const lastIdx = parts.length - 1;
  const lim = /^LIMIT (\d+)$/i.exec(parts[lastIdx]!);
  if (lim) {
    if (Number(lim[1]) > maxRows) {
      parts[lastIdx] = `LIMIT ${maxRows}`;
      limitApplied = true;
    }
  } else {
    parts.push(`LIMIT ${maxRows}`);
    limitApplied = true;
  }

  return { query: parts.join("\n| "), limitApplied };
}
