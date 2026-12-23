/**
 * OpenAI-compatible chat completions (DeepSeek, OpenAI, OpenRouter, Groq, or any gateway that
 * speaks POST {baseUrl}/chat/completions).
 */
import { AiCompletionRequest, AiCompletionResult, AiProvider, AiProviderError, AiProviderId, FetchLike, postJson } from "./types";

export interface OpenAiCompatibleConfig {
  id: AiProviderId;
  apiKey: string;
  baseUrl: string;
  fetchImpl: FetchLike;
}

export class OpenAiCompatibleProvider implements AiProvider {
  readonly id: AiProviderId;
  constructor(private readonly cfg: OpenAiCompatibleConfig) {
    this.id = cfg.id;
  }

  async complete(req: AiCompletionRequest, signal?: AbortSignal): Promise<AiCompletionResult> {
    const url = `${this.cfg.baseUrl.replace(/\/+$/, "")}/chat/completions`;
    const body: Record<string, unknown> = {
      model: req.model,
      messages: [{ role: "system", content: req.system }, ...req.messages.map((m) => ({ role: m.role, content: m.content }))],
      max_tokens: req.maxTokens,
      stream: false,
    };
    if (req.temperature !== undefined) body.temperature = req.temperature;
    const json = await postJson(this.cfg.fetchImpl, url, { authorization: `Bearer ${this.cfg.apiKey}` }, body, signal);
    const choice = json?.choices?.[0];
    const text = typeof choice?.message?.content === "string" ? choice.message.content : "";
    if (choice?.finish_reason === "content_filter") throw new AiProviderError("REFUSAL", "The AI provider declined this request");
    if (!text.trim()) throw new AiProviderError("BAD_RESPONSE", "AI provider returned an empty answer", true);
    return {
      text,
      model: typeof json?.model === "string" ? json.model : req.model,
      usage: { inputTokens: Number(json?.usage?.prompt_tokens) || 0, outputTokens: Number(json?.usage?.completion_tokens) || 0 },
    };
  }
}
