// question -> schema -> prompt -> LLM -> validate -> execute -> (repair) -> answer

import type Anthropic from "@anthropic-ai/sdk";
import type { Config } from "./config";
import { EsqlError, runEsql, type EsConnection, type EsqlColumn } from "./es";
import { emptyUsage, generateQuery, summarize, type Usage } from "./llm";
import { buildSystem, buildUserMessage, type Attempt } from "./prompt";
import { getSchema } from "./schema";
import { validateQuery, ValidationError } from "./validate";

const MAX_ATTEMPTS = 3;

export interface AskInput {
  question: string;
  index: string;
  model: string;
  summarize: boolean;
}

export interface AskResult {
  ok: boolean;
  question: string;
  index: string;
  model: string;
  answerable: boolean;
  esql?: string;
  notes?: string;
  columns?: EsqlColumn[];
  values?: unknown[][];
  answer?: string;
  /** Failed attempts that were fed back to the model. */
  attempts: Attempt[];
  usage: Usage;
  latencyMs: number;
  error?: string;
}

export interface Deps {
  llm: Anthropic;
  es: EsConnection;
  cfg: Config;
}

export async function ask(deps: Deps, input: AskInput): Promise<AskResult> {
  const t0 = Date.now();
  const usage = emptyUsage();
  const attempts: Attempt[] = [];
  const base = {
    question: input.question,
    index: input.index,
    model: input.model,
    attempts,
    usage,
  };

  const schema = await getSchema(deps.es, input.index);
  const system = buildSystem(schema);

  for (let i = 0; i < MAX_ATTEMPTS; i++) {
    const plan = await generateQuery(
      deps.llm,
      input.model,
      system,
      buildUserMessage(input.question, attempts),
      usage,
    );

    if (!plan.answerable || !plan.esql.trim()) {
      return { ...base, ok: true, answerable: false, notes: plan.notes, latencyMs: Date.now() - t0 };
    }

    let query: string;
    try {
      query = validateQuery(plan.esql, deps.cfg.allowedIndices, deps.cfg.maxRows).query;
    } catch (e) {
      if (e instanceof ValidationError) {
        attempts.push({ esql: plan.esql, error: e.message, stage: "validation" });
        continue;
      }
      throw e;
    }

    try {
      const result = await runEsql(deps.es, query);
      const answer = input.summarize
        ? await summarize(deps.llm, input.model, input.question, query, result, usage)
        : undefined;
      return {
        ...base,
        ok: true,
        answerable: true,
        esql: query,
        notes: plan.notes,
        columns: result.columns,
        values: result.values,
        answer,
        latencyMs: Date.now() - t0,
      };
    } catch (e) {
      // 400 = the query itself is wrong (unknown column, type mismatch...): repairable.
      if (e instanceof EsqlError && e.status === 400) {
        attempts.push({ esql: query, error: e.message, stage: "execution" });
        continue;
      }
      throw e;
    }
  }

  return {
    ...base,
    ok: false,
    answerable: true,
    error: `No valid query after ${MAX_ATTEMPTS} attempts`,
    latencyMs: Date.now() - t0,
  };
}
