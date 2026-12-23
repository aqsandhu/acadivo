/** Google Gemini (generateContent) — optional provider. */
import { AiCompletionRequest, AiCompletionResult, AiProvider, AiProviderError, FetchLike, postJson } from "./types";

export interface GeminiConfig {
  apiKey: string;
  baseUrl: string;
  fetchImpl: FetchLike;
}

export class GeminiProvider implements AiProvider {
  readonly id = "GEMINI" as const;
  constructor(private readonly cfg: GeminiConfig) {}

  async complete(req: AiCompletionRequest, signal?: AbortSignal): Promise<AiCompletionResult> {
    const url = `${this.cfg.baseUrl.replace(/\/+$/, "")}/v1beta/models/${encodeURIComponent(req.model)}:generateContent`;
    const generationConfig: Record<string, unknown> = { maxOutputTokens: req.maxTokens };
    if (req.temperature !== undefined) generationConfig.temperature = req.temperature;
    const body = {
      systemInstruction: { parts: [{ text: req.system }] },
      contents: req.messages.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })),
      generationConfig,
    };
    // Key in a header, never in the URL (URLs end up in logs).
    const json = await postJson(this.cfg.fetchImpl, url, { "x-goog-api-key": this.cfg.apiKey }, body, signal);
    const cand = json?.candidates?.[0];
    if (json?.promptFeedback?.blockReason || cand?.finishReason === "SAFETY") throw new AiProviderError("REFUSAL", "The AI provider declined this request");
    const parts: Array<{ text?: string }> = Array.isArray(cand?.content?.parts) ? cand.content.parts : [];
    const text = parts.map((p) => (typeof p?.text === "string" ? p.text : "")).join("");
    if (!text.trim()) throw new AiProviderError("BAD_RESPONSE", "AI provider returned an empty answer", true);
    return {
      text,
      model: req.model,
      usage: { inputTokens: Number(json?.usageMetadata?.promptTokenCount) || 0, outputTokens: Number(json?.usageMetadata?.candidatesTokenCount) || 0 },
    };
  }
}
