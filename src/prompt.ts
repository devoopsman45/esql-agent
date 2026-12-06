import type Anthropic from "@anthropic-ai/sdk";
import { ESQL_REFERENCE } from "./prompts/esql-reference";
import { renderSchema, type IndexSchema } from "./schema";

export interface Attempt {
  esql: string;
  error: string;
  stage: "validation" | "execution";
}

/**
 * System prompt = static reference + per-index schema. Both are stable between
 * questions, so the cache breakpoint sits on the schema block and only the user
 * message is billed at the full input rate.
 */
export function buildSystem(schema: IndexSchema): Anthropic.TextBlockParam[] {
  return [
    { type: "text", text: ESQL_REFERENCE },
    {
      type: "text",
      text: `# Schema\n${renderSchema(schema)}`,
      cache_control: { type: "ephemeral" },
    },
  ];
}

export function buildUserMessage(question: string, attempts: Attempt[]): string {
  let msg = `Question: ${question}`;
  if (attempts.length > 0) {
    msg += "\n\nPrevious attempts failed. Fix the problem and return a corrected query.";
    for (const [i, a] of attempts.entries()) {
      msg += `\n\nAttempt ${i + 1} (${a.stage} error):\n${a.esql}\nError: ${a.error}`;
    }
  }
  return msg;
}
