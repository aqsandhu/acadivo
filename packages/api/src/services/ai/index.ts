/**
 * AI provider registry + resilience (timeout, retry with backoff, circuit breaker).
 *
 *   const out = await aiComplete("DEEPSEEK", { model, system, messages, maxTokens });
 *
 * Mode (AI_PROVIDER_MODE):
 *   mock (default)  every call is answered by the deterministic mock — nothing leaves the server.
 *                   In production the mock is refused (503) unless ALLOW_MOCK_AI=true, so paying
 *                   schools never receive placeholder text by accident.
 *   live            calls go to the provider configured for the tier; a provider without an API
 *                   key in the environment is reported as unavailable (503).
 */
import { logger } from "../../utils/logger";
import { AnthropicProvider } from "./anthropic";
import { GeminiProvider } from "./gemini";
import { MockAiProvider } from "./mock";
import { OpenAiCompatibleProvider } from "./openaiCompatible";
import { AI_PROVIDER_IDS, AiCompletionRequest, AiCompletionResult, AiProvider, AiProviderError, AiProviderId, FetchLike } from "./types";

export * from "./types";
export { setMockAiHandler, mockAiCalls } from "./mock";

interface ProviderMeta {
  label: string;
  keyEnv: string | null;
  baseUrlEnv: string | null;
  defaultBaseUrl: string | null;
  kind: "mock" | "openai" | "anthropic" | "gemini";
}

/** Environment variable names per provider (documented in /.env.example). */
export const PROVIDER_META: Record<AiProviderId, ProviderMeta> = {
  MOCK: { label: "Mock (no network)", keyEnv: null, baseUrlEnv: null, defaultBaseUrl: null, kind: "mock" },
  DEEPSEEK: { label: "DeepSeek", keyEnv: "AI_PROVIDER_DEEPSEEK_API_KEY", baseUrlEnv: "AI_PROVIDER_DEEPSEEK_BASE_URL", defaultBaseUrl: "https://api.deepseek.com", kind: "openai" },
  OPENAI: { label: "OpenAI", keyEnv: "AI_PROVIDER_OPENAI_API_KEY", baseUrlEnv: "AI_PROVIDER_OPENAI_BASE_URL", defaultBaseUrl: "https://api.openai.com/v1", kind: "openai" },
  OPENROUTER: { label: "OpenRouter", keyEnv: "AI_PROVIDER_OPENROUTER_API_KEY", baseUrlEnv: "AI_PROVIDER_OPENROUTER_BASE_URL", defaultBaseUrl: "https://openrouter.ai/api/v1", kind: "openai" },
  GROQ: { label: "Groq", keyEnv: "AI_PROVIDER_GROQ_API_KEY", baseUrlEnv: "AI_PROVIDER_GROQ_BASE_URL", defaultBaseUrl: "https://api.groq.com/openai/v1", kind: "openai" },
  CUSTOM: { label: "Custom OpenAI-compatible endpoint", keyEnv: "AI_PROVIDER_CUSTOM_API_KEY", baseUrlEnv: "AI_PROVIDER_CUSTOM_BASE_URL", defaultBaseUrl: null, kind: "openai" },
  ANTHROPIC: { label: "Anthropic (Claude)", keyEnv: "AI_PROVIDER_ANTHROPIC_API_KEY", baseUrlEnv: "AI_PROVIDER_ANTHROPIC_BASE_URL", defaultBaseUrl: "https://api.anthropic.com", kind: "anthropic" },
  GEMINI: { label: "Google Gemini", keyEnv: "AI_PROVIDER_GEMINI_API_KEY", baseUrlEnv: "AI_PROVIDER_GEMINI_BASE_URL", defaultBaseUrl: "https://generativelanguage.googleapis.com", kind: "gemini" },
};

export function aiMode(): "mock" | "live" {
  return (process.env.AI_PROVIDER_MODE || "mock").toLowerCase() === "live" ? "live" : "mock";
}

const envOf = (name: string | null) => (name ? (process.env[name] || "").trim() : "");

/** True when the provider can be called (key — and for CUSTOM a base URL — present in env). */
export function isProviderConfigured(id: AiProviderId): boolean {
  const m = PROVIDER_META[id];
  if (m.kind === "mock") return true;
  if (!envOf(m.keyEnv)) return false;
  return !!(envOf(m.baseUrlEnv) || m.defaultBaseUrl);
}

/** Non-secret status for the super-admin settings page. */
export function providerStatus(): Array<{ id: AiProviderId; label: string; configured: boolean; keyEnv: string | null }> {
  return AI_PROVIDER_IDS.map((id) => ({ id, label: PROVIDER_META[id].label, configured: isProviderConfigured(id), keyEnv: PROVIDER_META[id].keyEnv }));
}

// ── Test hooks ───────────────────────────────────
let fetchOverride: FetchLike | null = null;
let providerOverride: AiProvider | null = null;
/** Replace the HTTP transport (tests exercise real providers against a fake server). */
export function setAiFetch(f: FetchLike | null): void {
  fetchOverride = f;
}
/** Force every call through one provider instance (tests). */
export function setAiProviderOverride(p: AiProvider | null): void {
  providerOverride = p;
}

const mock = new MockAiProvider();

function buildProvider(id: AiProviderId): AiProvider {
  const m = PROVIDER_META[id];
  if (m.kind === "mock") return mock;
  const apiKey = envOf(m.keyEnv);
  const baseUrl = envOf(m.baseUrlEnv) || m.defaultBaseUrl || "";
  if (!apiKey || !baseUrl) throw new AiProviderError("NOT_CONFIGURED", `AI provider ${id} is not configured`);
  if (!/^https:\/\//i.test(baseUrl) && process.env.NODE_ENV === "production") {
    throw new AiProviderError("NOT_CONFIGURED", `AI provider ${id} base URL must be https`);
  }
  const fetchImpl: FetchLike = fetchOverride ?? ((url, init) => fetch(url, init));
  if (m.kind === "anthropic") return new AnthropicProvider({ apiKey, baseUrl, fetchImpl, effort: process.env.AI_ANTHROPIC_EFFORT, fallbacks: process.env.AI_ANTHROPIC_FALLBACKS });
  if (m.kind === "gemini") return new GeminiProvider({ apiKey, baseUrl, fetchImpl });
  return new OpenAiCompatibleProvider({ id, apiKey, baseUrl, fetchImpl });
}

// ── Circuit breaker (per provider, in process) ───
interface Breaker {
  failures: number;
  openUntil: number;
}
const breakers = new Map<string, Breaker>();
const num = (name: string, def: number) => {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v >= 0 ? v : def;
};
const cfg = () => ({
  timeoutMs: num("AI_TIMEOUT_MS", 60000),
  maxRetries: num("AI_MAX_RETRIES", 2),
  backoffMs: num("AI_RETRY_BACKOFF_MS", 500),
  breakerThreshold: num("AI_BREAKER_THRESHOLD", 5),
  breakerCooldownMs: num("AI_BREAKER_COOLDOWN_MS", 60000),
});

export function resetAiCircuitBreakers(): void {
  breakers.clear();
}
export function circuitState(id: AiProviderId): "closed" | "open" {
  const b = breakers.get(id);
  return b && b.openUntil > Date.now() ? "open" : "closed";
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export interface AiCallResult extends AiCompletionResult {
  provider: AiProviderId;
  latencyMs: number;
  attempts: number;
}

/**
 * Run one completion with timeout, retries (exponential backoff + jitter on retryable failures)
 * and a circuit breaker. Throws AiProviderError; callers map it to 503 AI_PROVIDER_UNAVAILABLE
 * (or 422 for a provider-side refusal).
 */
export async function aiComplete(providerId: AiProviderId, req: AiCompletionRequest): Promise<AiCallResult> {
  const c = cfg();
  let id: AiProviderId = providerId;
  let provider: AiProvider;
  if (providerOverride) {
    provider = providerOverride;
    id = provider.id;
  } else if (aiMode() === "mock" || providerId === "MOCK") {
    if (process.env.NODE_ENV === "production" && process.env.ALLOW_MOCK_AI !== "true") {
      throw new AiProviderError("NOT_CONFIGURED", "No AI provider is switched on (set AI_PROVIDER_MODE=live and a provider key)");
    }
    provider = mock;
    id = "MOCK";
  } else {
    provider = buildProvider(providerId);
  }

  const breaker = breakers.get(id) ?? { failures: 0, openUntil: 0 };
  breakers.set(id, breaker);
  if (breaker.openUntil > Date.now()) throw new AiProviderError("CIRCUIT_OPEN", `AI provider ${id} is temporarily unavailable`);

  const started = Date.now();
  let lastErr: AiProviderError | null = null;
  for (let attempt = 1; attempt <= c.maxRetries + 1; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), c.timeoutMs);
    try {
      const out = await Promise.race([
        provider.complete(req, ctrl.signal),
        new Promise<never>((_, reject) => ctrl.signal.addEventListener("abort", () => reject(new AiProviderError("TIMEOUT", "AI provider timed out", true)))),
      ]);
      breaker.failures = 0;
      breaker.openUntil = 0;
      return { ...out, provider: id, latencyMs: Date.now() - started, attempts: attempt };
    } catch (err) {
      lastErr = err instanceof AiProviderError ? err : new AiProviderError("NETWORK", "AI provider call failed", true);
      // A refusal is an answer about the content, not a health problem of the provider.
      if (lastErr.kind === "REFUSAL") throw lastErr;
      if (!lastErr.retryable || attempt > c.maxRetries) break;
      await sleep(c.backoffMs * 2 ** (attempt - 1) + Math.floor(Math.random() * Math.max(1, c.backoffMs / 2)));
    } finally {
      clearTimeout(timer);
    }
  }
  breaker.failures += 1;
  if (breaker.failures >= c.breakerThreshold) {
    breaker.openUntil = Date.now() + c.breakerCooldownMs;
    breaker.failures = 0;
    logger.error(`[ai] circuit opened for ${id} for ${Math.round(c.breakerCooldownMs / 1000)}s`);
  }
  logger.warn(`[ai] ${id} failed: ${lastErr?.kind} ${lastErr?.message}`);
  throw lastErr ?? new AiProviderError("NETWORK", "AI provider call failed", true);
}
