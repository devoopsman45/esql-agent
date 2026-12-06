import type { Env } from "./env";

export interface Config {
  defaultModel: string;
  allowedModels: string[];
  allowedIndices: string[];
  maxRows: number;
}

/** A problem with the client's request (maps to HTTP 400). */
export class BadRequest extends Error {
  override name = "BadRequest";
}

const list = (s: string | undefined) =>
  (s ?? "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);

export function loadConfig(env: Env): Config {
  const defaultModel = env.LLM_MODEL?.trim();
  if (!defaultModel) throw new Error("LLM_MODEL is not configured");

  const allowedModels = list(env.ALLOWED_MODELS);
  if (!allowedModels.includes(defaultModel)) allowedModels.unshift(defaultModel);

  const allowedIndices = list(env.ALLOWED_INDICES);
  if (allowedIndices.length === 0) throw new Error("ALLOWED_INDICES is not configured");

  const maxRows = Number.parseInt(env.MAX_ROWS ?? "", 10);
  return {
    defaultModel,
    allowedModels,
    allowedIndices,
    maxRows: Number.isFinite(maxRows) && maxRows > 0 ? maxRows : 500,
  };
}

export function resolveModel(cfg: Config, requested?: string): string {
  if (!requested) return cfg.defaultModel;
  if (!cfg.allowedModels.includes(requested)) {
    throw new BadRequest(
      `Model "${requested}" is not allowed. Allowed: ${cfg.allowedModels.join(", ")}`,
    );
  }
  return requested;
}

export function resolveIndex(cfg: Config, requested?: string): string {
  if (!requested) {
    if (cfg.allowedIndices.length === 1) return cfg.allowedIndices[0]!;
    throw new BadRequest(`Specify "index": one of ${cfg.allowedIndices.join(", ")}`);
  }
  if (!cfg.allowedIndices.includes(requested)) {
    throw new BadRequest(
      `Index "${requested}" is not allowed. Allowed: ${cfg.allowedIndices.join(", ")}`,
    );
  }
  return requested;
}
