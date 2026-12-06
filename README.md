# esql-agent

Ask questions about your Elasticsearch data in plain English. The agent writes
**ES|QL**, checks it, runs it, repairs it when Elasticsearch rejects it, and
answers with the query, the result table and a short summary.

Runs on **Cloudflare Workers**. Comes with an **eval harness** that measures
execution accuracy, so model and prompt changes are judged by numbers.

> Status: v0.1, single-question API + minimal UI. See [Roadmap](#roadmap).

Built with Claude Code as a learning project. The design decisions, evals and
ES|QL work are mine.

## How it works

```
question
  -> schema discovery   FROM idx | LIMIT 0, plus top values of keyword fields
  -> prompt             ES|QL reference + few-shot + schema (prompt-cached)
  -> LLM                structured output: { answerable, esql, notes }
  -> validator          FROM allowed index only, no ENRICH/LOOKUP, LIMIT capped
  -> Elasticsearch      POST /_query with a read-only API key
  -> repair loop        ES error fed back to the model (max 3 attempts)
  -> answer             query + rows + 1-3 sentence summary
```

The security boundary is the **read-only API key** scoped to the allowed
indices. The validator is a second layer, not the only one.

| File | Role |
|---|---|
| `src/worker.ts` | Routes: `/` UI, `/api/ask`, `/api/config`, `/health`; bearer-token auth |
| `src/pipeline.ts` | The loop above |
| `src/schema.ts` | Field discovery and value sampling (cached 10 min) |
| `src/prompts/esql-reference.ts` | ES|QL cheat sheet, rules, examples |
| `src/validate.ts` | Guardrails |
| `src/llm.ts` | Claude calls (query generation, summary) |
| `src/es.ts` | `_query` client, shared with the eval harness |
| `evals/` | Questions, reference queries, harness |
| `scripts/` | Sample data generator, ES setup |

## Quick start (local)

Prerequisites: Node.js 20+, a running Elasticsearch 9.x with security enabled,
and a Claude API key.

```bash
npm install
cp .dev.vars.example .dev.vars      # add ANTHROPIC_API_KEY and an API_TOKEN
npm run setup:es                    # creates `flights`, loads data, writes ES_API_KEY
npm run dev                         # http://localhost:8787
```

Ask from the terminal:

```bash
curl -s localhost:8787/api/ask \
  -H "authorization: Bearer $API_TOKEN" -H 'content-type: application/json' \
  -d '{"question": "Which carrier has the highest average delay?"}'
```

## Configuration

`wrangler.toml` `[vars]`:

| Var | Default | Meaning |
|---|---|---|
| `LLM_MODEL` | `claude-haiku-5-5` | Default model |
| `ALLOWED_MODELS` | Haiku, Sonnet, Opus 5.5 | Models a request may choose with `"model"` |
| `ES_URL` | `http://localhost:9200` | Elasticsearch endpoint |
| `ALLOWED_INDICES` | `flights` | Indices the agent may query |
| `MAX_ROWS` | `500` | Row cap enforced on every query |

Secrets (`.dev.vars` locally, `wrangler secret put` in production):
`ANTHROPIC_API_KEY`, `ES_API_KEY`, `API_TOKEN`, optional `ANTHROPIC_BASE_URL`
(Cloudflare AI Gateway).

## Sample data

`scripts/generate-flights.ts` produces 8,000 synthetic flights for October 2026
(fictional carriers, real airports), from a fixed seed. Everyone gets identical
data, so eval numbers are comparable across machines.

## Evals

Each case in `evals/flights.jsonl` has a question and a **reference ES|QL
query**. The harness runs the question through the agent, runs the reference
directly, and compares the **results**, not the query text: there are many
correct ways to write a query.

```bash
npm run dev                                    # in one terminal
npm run eval                                   # default model
npm run eval -- --model claude-sonnet-5-5
```

Output: pass/fail per case, accuracy per category, tokens, approximate cost.

## Roadmap

- **v0.1** single-question API, validator, repair loop, eval harness (this)
- **v0.2** Durable Object per conversation (follow-up questions), schema cache in the DO
- **v0.3** remote MCP server, telemetry index, multiple datasets
- **v0.4** model comparison table, CI evals in GitHub Actions, Deploy to Cloudflare button
