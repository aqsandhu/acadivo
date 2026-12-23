/**
 * Deterministic mock provider: the default everywhere no real provider is switched on, and the
 * only provider used by the test-suite. Same input → same output, no network.
 */
import { AiCompletionRequest, AiCompletionResult, AiProvider } from "./types";

export type MockHandler = (req: AiCompletionRequest) => Promise<AiCompletionResult | string> | AiCompletionResult | string;

let handler: MockHandler | null = null;
/** Test hook: replace the mock's behaviour (throw to simulate an outage, return bad JSON …). */
export function setMockAiHandler(h: MockHandler | null): void {
  handler = h;
}

/** Every request the mock received (tests assert what would have left the server). */
export const mockAiCalls: AiCompletionRequest[] = [];

const approxTokens = (s: string) => Math.max(1, Math.ceil(s.length / 4));

function lastUser(req: AiCompletionRequest): string {
  return [...req.messages].reverse().find((m) => m.role === "user")?.content ?? "";
}

function defaultAnswer(req: AiCompletionRequest): string {
  const user = lastUser(req);
  if (req.purpose === "student_verify") {
    const needsReview = /\[mock:needs-review\]/i.test(user);
    const partial = /\[mock:partial\]/i.test(user);
    return JSON.stringify({
      verdict: needsReview ? "NEEDS_REVIEW" : partial ? "PARTIALLY_CORRECT" : "CORRECT",
      explanation: needsReview
        ? "Some steps in this answer may need another look. It is a good idea to ask your teacher to go over it with you."
        : "Your teacher's answer is explained step by step below so it is easier to follow.",
      keyPoints: ["Read the question carefully.", "Follow the teacher's steps one at a time.", "Check the final result."],
    });
  }
  if (req.purpose === "teacher_refine") {
    // Echo only the teacher's own draft (never the prompt wrapper), tidied the way a model would.
    const draft = /<teacher_draft>([\s\S]*?)<\/teacher_draft>/.exec(user)?.[1]?.trim() ?? user;
    const tidy = draft
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.charAt(0).toUpperCase() + s.slice(1))
      .join(" ");
    return `[MOCK refined answer] ${tidy.slice(0, 400)}`;
  }
  return `[MOCK draft answer] Step 1: understand the question. Step 2: work through it carefully. (${approxTokens(user)} tokens read)`;
}

export class MockAiProvider implements AiProvider {
  readonly id = "MOCK" as const;

  async complete(req: AiCompletionRequest): Promise<AiCompletionResult> {
    mockAiCalls.push(req);
    if (mockAiCalls.length > 200) mockAiCalls.splice(0, mockAiCalls.length - 200);
    const out = handler ? await handler(req) : defaultAnswer(req);
    if (typeof out !== "string") return out;
    const inputTokens = approxTokens(req.system) + req.messages.reduce((n, m) => n + approxTokens(m.content), 0);
    return { text: out, model: req.model, usage: { inputTokens, outputTokens: approxTokens(out) } };
  }
}
