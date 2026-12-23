/**
 * AI provider layer: request shapes per vendor, retries with backoff, timeout, circuit breaker,
 * mock-by-default, and "no secret ever shows up in an error".
 */
import "../setup/env";
import { aiComplete, AiProviderError, circuitState, FetchLike, isProviderConfigured, providerStatus, resetAiCircuitBreakers, setAiFetch, mockAiCalls } from "../../src/services/ai";

const KEY = "sk-test-SECRET-do-not-leak-123";
const req = { model: "m-1", system: "SYS", messages: [{ role: "user" as const, content: "Hi" }], maxTokens: 300, temperature: 0.3 };

type Call = { url: string; headers: Record<string, string>; body: any };
function fakeFetch(responses: Array<{ status?: number; json?: unknown; throwName?: string; delayMs?: number }>) {
  const calls: Call[] = [];
  const impl: FetchLike = async (url, init) => {
    calls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
    const r = responses[Math.min(calls.length - 1, responses.length - 1)];
    if (r.delayMs) {
      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(resolve, r.delayMs);
        init.signal?.addEventListener("abort", () => {
          clearTimeout(t);
          reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
        });
      });
    }
    if (r.throwName) throw Object.assign(new Error("boom"), { name: r.throwName });
    const status = r.status ?? 200;
    return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(r.json ?? {}) };
  };
  return { impl, calls };
}

const saved: Record<string, string | undefined> = {};
function setEnv(vars: Record<string, string | undefined>) {
  for (const [k, v] of Object.entries(vars)) {
    if (!(k in saved)) saved[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}

beforeEach(() => {
  resetAiCircuitBreakers();
  setEnv({ AI_PROVIDER_MODE: "live", AI_RETRY_BACKOFF_MS: "1", AI_MAX_RETRIES: "2", AI_TIMEOUT_MS: "2000", AI_BREAKER_THRESHOLD: "5", AI_BREAKER_COOLDOWN_MS: "60000" });
});
afterEach(() => {
  setAiFetch(null);
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

describe("AI providers", () => {
  it("is the deterministic mock by default (nothing configured, nothing leaves the server)", async () => {
    setEnv({ AI_PROVIDER_MODE: undefined });
    const { impl, calls } = fakeFetch([{ json: {} }]);
    setAiFetch(impl);
    const a = await aiComplete("DEEPSEEK", { ...req, purpose: "teacher_generate" });
    const b = await aiComplete("DEEPSEEK", { ...req, purpose: "teacher_generate" });
    expect(a.provider).toBe("MOCK");
    expect(a.text).toBe(b.text);
    expect(a.usage.inputTokens).toBeGreaterThan(0);
    expect(calls).toHaveLength(0);
    expect(mockAiCalls.length).toBeGreaterThan(0);
  });

  it("refuses the mock on a production server unless ALLOW_MOCK_AI=true", async () => {
    setEnv({ AI_PROVIDER_MODE: undefined, NODE_ENV: "production", ALLOW_MOCK_AI: undefined });
    await expect(aiComplete("DEEPSEEK", req)).rejects.toMatchObject({ kind: "NOT_CONFIGURED" });
    setEnv({ ALLOW_MOCK_AI: "true" });
    await expect(aiComplete("DEEPSEEK", req)).resolves.toMatchObject({ provider: "MOCK" });
    setEnv({ NODE_ENV: "test" });
  });

  it("OpenAI-compatible (DeepSeek): chat/completions shape, bearer key, usage mapping", async () => {
    setEnv({ AI_PROVIDER_DEEPSEEK_API_KEY: KEY, AI_PROVIDER_DEEPSEEK_BASE_URL: undefined });
    const { impl, calls } = fakeFetch([{ json: { model: "deepseek-chat", choices: [{ message: { content: "Answer" }, finish_reason: "stop" }], usage: { prompt_tokens: 12, completion_tokens: 7 } } }]);
    setAiFetch(impl);
    const out = await aiComplete("DEEPSEEK", { ...req, model: "deepseek-chat" });
    expect(out).toMatchObject({ text: "Answer", provider: "DEEPSEEK", usage: { inputTokens: 12, outputTokens: 7 }, attempts: 1 });
    expect(calls[0].url).toBe("https://api.deepseek.com/chat/completions");
    expect(calls[0].headers.authorization).toBe(`Bearer ${KEY}`);
    expect(calls[0].body).toMatchObject({ model: "deepseek-chat", max_tokens: 300, temperature: 0.3, messages: [{ role: "system", content: "SYS" }, { role: "user", content: "Hi" }] });
  });

  it("a custom OpenAI-compatible base URL is honoured (OpenRouter / Groq / self-hosted)", async () => {
    setEnv({ AI_PROVIDER_CUSTOM_API_KEY: KEY, AI_PROVIDER_CUSTOM_BASE_URL: "https://llm.example.test/v1/" });
    const { impl, calls } = fakeFetch([{ json: { choices: [{ message: { content: "ok" } }] } }]);
    setAiFetch(impl);
    await aiComplete("CUSTOM", req);
    expect(calls[0].url).toBe("https://llm.example.test/v1/chat/completions");
  });

  it("Anthropic: Messages API shape — x-api-key, version header, no sampling params, effort, fallback, text blocks only", async () => {
    setEnv({ AI_PROVIDER_ANTHROPIC_API_KEY: KEY, AI_ANTHROPIC_EFFORT: undefined, AI_ANTHROPIC_FALLBACKS: undefined });
    const { impl, calls } = fakeFetch([{ json: { model: "claude-opus-5-6", stop_reason: "end_turn", content: [{ type: "thinking", thinking: "" }, { type: "text", text: "Part 1. " }, { type: "text", text: "Part 2." }], usage: { input_tokens: 40, output_tokens: 90 } } }]);
    setAiFetch(impl);
    const out = await aiComplete("ANTHROPIC", { ...req, model: "claude-opus-5-6" });
    expect(out).toMatchObject({ text: "Part 1. Part 2.", usage: { inputTokens: 40, outputTokens: 90 } });
    const c = calls[0];
    expect(c.url).toBe("https://api.anthropic.com/v1/messages");
    expect(c.headers["x-api-key"]).toBe(KEY);
    expect(c.headers["anthropic-version"]).toBeTruthy();
    expect(c.headers["anthropic-beta"]).toContain("server-side-fallback");
    expect(c.body).toMatchObject({ model: "claude-opus-5-6", system: "SYS", messages: [{ role: "user", content: "Hi" }], output_config: { effort: "medium" }, fallbacks: "default" });
    expect(c.body.max_tokens).toBeGreaterThan(300); // headroom for thinking
    for (const k of ["temperature", "top_p", "top_k", "thinking"]) expect(c.body).not.toHaveProperty(k);
  });

  it("Anthropic: no fallback field for models without it; effort can be switched off; a refusal is not retried", async () => {
    setEnv({ AI_PROVIDER_ANTHROPIC_API_KEY: KEY, AI_ANTHROPIC_EFFORT: "off" });
    const ok = fakeFetch([{ json: { content: [{ type: "text", text: "hi" }], usage: {} } }]);
    setAiFetch(ok.impl);
    await aiComplete("ANTHROPIC", { ...req, model: "claude-haiku-5-5" });
    expect(ok.calls[0].body).not.toHaveProperty("fallbacks");
    expect(ok.calls[0].body).not.toHaveProperty("output_config");
    expect(ok.calls[0].headers["anthropic-beta"]).toBeUndefined();

    const refused = fakeFetch([{ json: { stop_reason: "refusal", content: [] } }]);
    setAiFetch(refused.impl);
    await expect(aiComplete("ANTHROPIC", { ...req, model: "claude-opus-5-6" })).rejects.toMatchObject({ kind: "REFUSAL" });
    expect(refused.calls).toHaveLength(1);
    expect(circuitState("ANTHROPIC")).toBe("closed");
  });

  it("Gemini: generateContent shape with the key in a header, not the URL", async () => {
    setEnv({ AI_PROVIDER_GEMINI_API_KEY: KEY });
    const { impl, calls } = fakeFetch([{ json: { candidates: [{ content: { parts: [{ text: "Jawab" }] } }], usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 3 } } }]);
    setAiFetch(impl);
    const out = await aiComplete("GEMINI", { ...req, model: "gemini-x" });
    expect(out).toMatchObject({ text: "Jawab", usage: { inputTokens: 5, outputTokens: 3 } });
    expect(calls[0].url).toContain("/models/gemini-x:generateContent");
    expect(calls[0].url).not.toContain(KEY);
    expect(calls[0].headers["x-goog-api-key"]).toBe(KEY);
    expect(calls[0].body.systemInstruction.parts[0].text).toBe("SYS");
  });

  it("retries a 5xx / 429 with backoff and then succeeds", async () => {
    setEnv({ AI_PROVIDER_OPENAI_API_KEY: KEY });
    const { impl, calls } = fakeFetch([{ status: 503, json: { error: { type: "overloaded" } } }, { status: 429 }, { json: { choices: [{ message: { content: "finally" } }] } }]);
    setAiFetch(impl);
    const out = await aiComplete("OPENAI", req);
    expect(out).toMatchObject({ text: "finally", attempts: 3 });
    expect(calls).toHaveLength(3);
  });

  it("does not retry a 400 / 401, and the error never contains the API key", async () => {
    setEnv({ AI_PROVIDER_OPENAI_API_KEY: KEY });
    for (const status of [400, 401]) {
      const { impl, calls } = fakeFetch([{ status, json: { error: { type: "invalid_request_error", message: `bad key ${KEY}` } } }]);
      setAiFetch(impl);
      const err = await aiComplete("OPENAI", req).catch((e) => e);
      expect(err).toBeInstanceOf(AiProviderError);
      expect(calls).toHaveLength(1);
      expect(JSON.stringify({ m: err.message, k: err.kind })).not.toContain(KEY);
    }
  });

  it("times out a slow provider", async () => {
    setEnv({ AI_PROVIDER_OPENAI_API_KEY: KEY, AI_TIMEOUT_MS: "30", AI_MAX_RETRIES: "0" });
    const { impl } = fakeFetch([{ delayMs: 500, json: {} }]);
    setAiFetch(impl);
    await expect(aiComplete("OPENAI", req)).rejects.toMatchObject({ kind: "TIMEOUT" });
  });

  it("opens the circuit after repeated failures and fails fast until the cooldown is over", async () => {
    setEnv({ AI_PROVIDER_GROQ_API_KEY: KEY, AI_MAX_RETRIES: "0", AI_BREAKER_THRESHOLD: "3", AI_BREAKER_COOLDOWN_MS: "80" });
    const { impl, calls } = fakeFetch([{ status: 500 }]);
    setAiFetch(impl);
    for (let i = 0; i < 3; i++) await expect(aiComplete("GROQ", req)).rejects.toMatchObject({ kind: "HTTP" });
    expect(circuitState("GROQ")).toBe("open");
    await expect(aiComplete("GROQ", req)).rejects.toMatchObject({ kind: "CIRCUIT_OPEN" });
    expect(calls).toHaveLength(3); // the 4th call never reached the provider
    await new Promise((r) => setTimeout(r, 100));
    const ok = fakeFetch([{ json: { choices: [{ message: { content: "back" } }] } }]);
    setAiFetch(ok.impl);
    await expect(aiComplete("GROQ", req)).resolves.toMatchObject({ text: "back" });
  });

  it("a provider without a key is reported as not configured; status lists env names, never values", async () => {
    setEnv({ AI_PROVIDER_OPENROUTER_API_KEY: undefined, AI_PROVIDER_DEEPSEEK_API_KEY: KEY });
    expect(isProviderConfigured("OPENROUTER")).toBe(false);
    await expect(aiComplete("OPENROUTER", req)).rejects.toMatchObject({ kind: "NOT_CONFIGURED" });
    const status = providerStatus();
    expect(status.find((p) => p.id === "DEEPSEEK")).toMatchObject({ configured: true, keyEnv: "AI_PROVIDER_DEEPSEEK_API_KEY" });
    expect(JSON.stringify(status)).not.toContain(KEY);
  });
});
