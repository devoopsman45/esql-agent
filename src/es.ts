// Minimal Elasticsearch client for the ES|QL `_query` endpoint.
// Plain fetch() so it runs unchanged in Workers and in Node (eval harness).

export interface EsConnection {
  url: string;
  apiKey: string;
}

export interface EsqlColumn {
  name: string;
  type: string;
}

export interface EsqlResult {
  columns: EsqlColumn[];
  values: unknown[][];
  took?: number;
}

/** ES rejected or failed the query. `status` 400 = query problem (repairable). */
export class EsqlError extends Error {
  override name = "EsqlError";
  constructor(
    message: string,
    readonly status: number,
    readonly errorType?: string,
  ) {
    super(message);
  }
}

export async function runEsql(
  es: EsConnection,
  query: string,
  opts: { timeoutMs?: number } = {},
): Promise<EsqlResult> {
  const res = await fetch(`${es.url.replace(/\/+$/, "")}/_query?format=json`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `ApiKey ${es.apiKey}`,
    },
    body: JSON.stringify({ query }),
    signal: AbortSignal.timeout(opts.timeoutMs ?? 15_000),
  });

  const text = await res.text();
  let body: any;
  try {
    body = JSON.parse(text);
  } catch {
    body = undefined;
  }

  if (!res.ok) {
    const err = body?.error;
    const reason: string =
      err?.reason ?? err?.root_cause?.[0]?.reason ?? (text.slice(0, 500) || res.statusText);
    throw new EsqlError(reason, res.status, err?.type);
  }

  return { columns: body?.columns ?? [], values: body?.values ?? [], took: body?.took };
}
