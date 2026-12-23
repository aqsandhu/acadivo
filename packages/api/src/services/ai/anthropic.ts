/**
 * Anthropic Messages API over plain HTTPS (POST /v1/messages) — no SDK dependency by design
 * (the provider layer is one fetch-based interface for every vendor).
 *
 * Notes for current Claude models (Opus 5.x / Sonnet 5.x / Haiku 5.5):
 *  - sampling parameters (temperature/top_p/top_k) are rejected → never sent;
 *  - thinking is always on and counts towards max_tokens → max_tokens gets generous headroom,
 *    depth is controlled with output_config.effort (AI_ANTHROPIC_EFFORT, default "medium";
 *    "off" omits the field for older models that do not accept it);
 *  - a safety decline arrives as HTTP 200 with stop_reason "refusal". For Opus/Sonnet/Fable 5.x
 *    the server-side fallback is requested by default (AI_ANTHROPIC_FALLBACKS=off disables it).
 */
import { AiCompletionRequest, AiCompletionResult, AiProvider, AiProviderError, FetchLike, postJson } from "./types";

export interface AnthropicConfig {
  apiKey: string;
  baseUrl: string;
  fetchImpl: FetchLike;
  effort?: string;
  fallbacks?: string;
}

const ANTHROPIC_VERSION = "2026-10-21";
const FALLBACK_BETA = "server-side-fallback-2026-07-01";
/** Thinking tokens share the output budget; keep the visible answer from being cut off. */
const THINKING_HEADROOM = 12000;

export class AnthropicProvider implements AiProvider {
  readonly id = "ANTHROPIC" as const;
  constructor(private readonly cfg: AnthropicConfig) {}

  async complete(req: AiCompletionRequest, signal?: AbortSignal): Promise<AiCompletionResult> {
    const headers: Record<string, string> = { "x-api-key": this.cfg.apiKey, "anthropic-version": ANTHROPIC_VERSION };
    const body: Record<string, unknown> = {
      model: req.model,
      max_tokens: req.maxTokens + THINKING_HEADROOM,
      system: req.system,
      messages: req.messages.map((m) => ({ role: m.role, content: m.content })),
    };
    const effort = (this.cfg.effort || "medium").toLowerCase();
    if (effort !== "off") body.output_config = { effort };
    const wantsFallback = (this.cfg.fallbacks || "default").toLowerCase() !== "off" && /^claude-(opus|sonnet|fable)-5/.test(req.model);
    if (wantsFallback) {
      headers["anthropic-beta"] = FALLBACK_BETA;
      body.fallbacks = "default";
    }

    const json = await postJson(this.cfg.fetchImpl, `${this.cfg.baseUrl.replace(/\/+$/, "")}/v1/messages`, headers, body, signal);
    if (json?.stop_reason === "refusal") throw new AiProviderError("REFUSAL", "The AI provider declined this request");
    const blocks: Array<{ type?: string; text?: string }> = Array.isArray(json?.content) ? json.content : [];
    const text = blocks
      .filter((b) => b?.type === "text" && typeof b.text === "string")
      .map((b) => b.text)
      .join("");
    if (!text.trim()) throw new AiProviderError("BAD_RESPONSE", "AI provider returned an empty answer", true);
    return {
      text,
      model: typeof json?.model === "string" ? json.model : req.model,
      usage: { inputTokens: Number(json?.usage?.input_tokens) || 0, outputTokens: Number(json?.usage?.output_tokens) || 0 },
    };
  }
}
