export interface Env {
  // [vars] in wrangler.toml
  LLM_MODEL: string;
  ALLOWED_MODELS: string;
  ES_URL: string;
  ALLOWED_INDICES: string;
  MAX_ROWS: string;

  // Secrets: .dev.vars locally, `wrangler secret put` in production
  ANTHROPIC_API_KEY: string;
  ES_API_KEY: string;
  API_TOKEN?: string;
  /** Optional: Cloudflare AI Gateway URL for the Anthropic provider. */
  ANTHROPIC_BASE_URL?: string;
}
