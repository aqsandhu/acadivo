/**
 * AI provider layer — one small interface in front of every model vendor.
 *
 * Secrets: provider API keys come from the environment ONLY (never the database, never a
 * response). The database (PlatformSetting "ai") only stores which provider + model a tier uses.
 */

export type AiProviderId = "MOCK" | "DEEPSEEK" | "OPENAI" | "OPENROUTER" | "GROQ" | "CUSTOM" | "ANTHROPIC" | "GEMINI";

export const AI_PROVIDER_IDS: AiProviderId[] = ["MOCK", "DEEPSEEK", "OPENAI", "OPENROUTER", "GROQ", "CUSTOM", "ANTHROPIC", "GEMINI"];

export interface AiMessage {
  role: "user" | "assistant";
  content: string;
}

export interface AiCompletionRequest {
  model: string;
  system: string;
  messages: AiMessage[];
  maxTokens: number;
  temperature?: number;
  /** Hint for the mock provider and for logs; real providers ignore it. */
  purpose?: "teacher_generate" | "teacher_refine" | "student_verify";
}

export interface AiUsageInfo {
  inputTokens: number;
  outputTokens: number;
}

export interface AiCompletionResult {
  text: string;
  usage: AiUsageInfo;
  /** Model that actually answered (a provider may route to a fallback). */
  model?: string;
}

export interface AiProvider {
  readonly id: AiProviderId;
  complete(req: AiCompletionRequest, signal?: AbortSignal): Promise<AiCompletionResult>;
}

export type AiErrorKind = "TIMEOUT" | "NETWORK" | "HTTP" | "RATE_LIMITED" | "AUTH" | "BAD_RESPONSE" | "REFUSAL" | "NOT_CONFIGURED" | "CIRCUIT_OPEN";

/** Failure of a provider call. `retryable` drives the retry loop; messages never contain secrets. */
export class AiProviderError extends Error {
  constructor(
    public readonly kind: AiErrorKind,
    message: string,
    public readonly retryable = false,
    public readonly status?: number
  ) {
    super(message);
    this.name = "AiProviderError";
    Object.setPrototypeOf(this, AiProviderError.prototype);
  }
}

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  text(): Promise<string>;
}>;

/** Shared HTTP helper: JSON POST, maps transport/HTTP failures to AiProviderError. */
export async function postJson(fetchImpl: FetchLike, url: string, headers: Record<string, string>, body: unknown, signal?: AbortSignal): Promise<any> {
  let res: Awaited<ReturnType<FetchLike>>;
  try {
    res = await fetchImpl(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body), signal });
  } catch (err: any) {
    if (err?.name === "AbortError" || signal?.aborted) throw new AiProviderError("TIMEOUT", "AI provider timed out", true);
    throw new AiProviderError("NETWORK", "AI provider could not be reached", true);
  }
  const raw = await res.text().catch(() => "");
  if (!res.ok) {
    // Never echo the provider's body to callers (it can repeat request content); keep a short type hint for logs.
    const hint = safeErrorType(raw);
    if (res.status === 401 || res.status === 403) throw new AiProviderError("AUTH", `AI provider rejected the credentials (${res.status}${hint})`, false, res.status);
    if (res.status === 429) throw new AiProviderError("RATE_LIMITED", "AI provider rate limit reached", true, 429);
    if (res.status >= 500 || res.status === 408) throw new AiProviderError("HTTP", `AI provider error (${res.status}${hint})`, true, res.status);
    throw new AiProviderError("HTTP", `AI provider refused the request (${res.status}${hint})`, false, res.status);
  }
  try {
    return JSON.parse(raw);
  } catch {
    throw new AiProviderError("BAD_RESPONSE", "AI provider returned a response that is not JSON", true);
  }
}

function safeErrorType(raw: string): string {
  try {
    const j = JSON.parse(raw);
    const t = j?.error?.type ?? j?.error?.code ?? j?.error?.status;
    return typeof t === "string" && /^[\w.-]{1,60}$/.test(t) ? `, ${t}` : "";
  } catch {
    return "";
  }
}
