import Anthropic from "@anthropic-ai/sdk";
import { BadRequest, loadConfig, resolveIndex, resolveModel } from "./config";
import type { Env } from "./env";
import { EsqlError } from "./es";
import { LlmRefusal, makeClient } from "./llm";
import { ask } from "./pipeline";
import { UI_HTML } from "./ui";

const MAX_QUESTION_CHARS = 2000;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function authorized(request: Request, env: Env): boolean {
  if (!env.API_TOKEN) throw new Error("API_TOKEN is not configured");
  const header = request.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  const a = new TextEncoder().encode(token);
  const b = new TextEncoder().encode(env.API_TOKEN);
  return a.byteLength === b.byteLength && crypto.subtle.timingSafeEqual(a, b);
}

async function handleAsk(request: Request, env: Env): Promise<Response> {
  let body: any;
  try {
    body = await request.json();
  } catch {
    throw new BadRequest("Body must be JSON");
  }

  const question = typeof body?.question === "string" ? body.question.trim() : "";
  if (!question) throw new BadRequest('"question" is required');
  if (question.length > MAX_QUESTION_CHARS) {
    throw new BadRequest(`"question" is longer than ${MAX_QUESTION_CHARS} characters`);
  }
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);

  const cfg = loadConfig(env);
  const model = resolveModel(cfg, str(body.model));
  const index = resolveIndex(cfg, str(body.index));

  const result = await ask(
    { llm: makeClient(env), es: { url: env.ES_URL, apiKey: env.ES_API_KEY }, cfg },
    { question, index, model, summarize: body.summarize !== false },
  );

  // One structured log line per question (visible in `wrangler tail`).
  console.log(
    JSON.stringify({
      event: "ask",
      ok: result.ok,
      model,
      index,
      question,
      esql: result.esql,
      repairs: result.attempts.length,
      latencyMs: result.latencyMs,
      usage: result.usage,
    }),
  );

  return json(result, result.ok ? 200 : 422);
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    try {
      if (request.method === "GET" && url.pathname === "/") {
        return new Response(UI_HTML, { headers: { "content-type": "text/html; charset=utf-8" } });
      }
      if (request.method === "GET" && url.pathname === "/health") return json({ ok: true });
      if (request.method === "GET" && url.pathname === "/api/config") {
        const cfg = loadConfig(env);
        return json({
          defaultModel: cfg.defaultModel,
          models: cfg.allowedModels,
          indices: cfg.allowedIndices,
        });
      }
      if (url.pathname === "/api/ask") {
        if (request.method !== "POST") return json({ error: "Use POST" }, 405);
        if (!authorized(request, env)) return json({ error: "Unauthorized" }, 401);
        return await handleAsk(request, env);
      }
      return json({ error: "Not found" }, 404);
    } catch (e) {
      if (e instanceof BadRequest) return json({ error: e.message }, 400);
      if (e instanceof LlmRefusal) return json({ error: `Model declined: ${e.message}` }, 422);
      if (e instanceof Anthropic.APIError) {
        return json({ error: `LLM API error ${e.status}: ${e.message}` }, 502);
      }
      if (e instanceof EsqlError) {
        return json({ error: `Elasticsearch error ${e.status}: ${e.message}` }, 502);
      }
      console.error(e);
      return json({ error: e instanceof Error ? e.message : String(e) }, 500);
    }
  },
} satisfies ExportedHandler<Env>;
