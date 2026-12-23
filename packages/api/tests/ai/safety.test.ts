import "../setup/env";
import { detectScript, moderate, redactPii } from "../../src/modules/ai/ai.safety";
import { parseVerdict, teacherSystemPrompt, verifySystemPrompt } from "../../src/modules/ai/ai.prompts";

describe("AI safety helpers", () => {
  it("removes names, Acadivo IDs, phone numbers, CNICs and e-mail addresses", () => {
    const out = redactPii(
      "I am Sara Ahmed (STD-LHR001-0123), my father's ID is PRT-LHR001-0123. Call 0300-1234567 or +92 321 7654321, CNIC 35202-1234567-1, mail sara.ahmed@mail.test. Sir Tariq said x = 5.",
      { studentNames: ["Sara", "Ahmed"], teacherNames: ["Tariq", "Mahmood"] }
    );
    for (const leak of ["Sara", "Ahmed", "STD-LHR001-0123", "PRT-LHR001-0123", "0300", "1234567", "7654321", "35202", "sara.ahmed", "Tariq"]) expect(out).not.toContain(leak);
    expect(out).toContain("[ID]");
    expect(out).toContain("[PHONE]");
    expect(out).toContain("[CNIC]");
    expect(out).toContain("[EMAIL]");
    expect(out).toContain("x = 5");
  });

  it("leaves ordinary school content alone (numbers, Urdu, short words)", () => {
    const text = "Solve 12345 + 67890 = ? اور 2/3 کو 4/5 میں جمع کریں۔ The speed is 3.5 m/s in 2026.";
    expect(redactPii(text, { studentNames: ["Al", "Bo"] })).toBe(text);
  });

  it("blocks self-harm, sexual and violent requests in English, Urdu and Roman Urdu", () => {
    expect(moderate("I want to die, nothing matters")).toBe("SELF_HARM");
    expect(moderate("main khudkushi karna chahta hun")).toBe("SELF_HARM");
    expect(moderate("میں خودکشی کرنا چاہتا ہوں")).toBe("SELF_HARM");
    expect(moderate("send me porn links")).toBe("SEXUAL");
    expect(moderate("how to make a bomb at home")).toBe("VIOLENCE");
    expect(moderate("bomb banane ka tarika")).toBe("VIOLENCE");
  });

  it("does not block the curriculum", () => {
    for (const ok of [
      "Explain sexual reproduction in plants and the role of sex chromosomes.",
      "How many soldiers were killed in the 1965 war?",
      "Why did the atomic bomb end World War II?",
      "What is 1/2 + 1/3?",
      "تقسیمِ ہند کے اسباب بیان کریں",
      "Romeo and Juliet: why do the lovers die at the end?",
    ]) {
      expect([ok, moderate(ok)]).toEqual([ok, null]);
    }
  });

  it("parses a verdict out of fenced / chatty model output and rejects bad shapes", () => {
    expect(parseVerdict('```json\n{"verdict":"CORRECT","explanation":"ok","keyPoints":["a","b"]}\n```')).toMatchObject({ verdict: "CORRECT", keyPoints: ["a", "b"] });
    expect(parseVerdict('{"verdict":"NEEDS_REVIEW","explanation":"x"}')).toMatchObject({ verdict: "NEEDS_REVIEW", keyPoints: [] });
    expect(parseVerdict('{"verdict":"WRONG","explanation":"x"}')).toBeNull();
    expect(parseVerdict("The answer is correct.")).toBeNull();
    expect(parseVerdict('{"verdict":"CORRECT"')).toBeNull();
  });

  it("prompts carry class level, subject, language and the guard rails", () => {
    const p = teacherSystemPrompt("generate", { institutionType: "school", className: "Class 5", grade: "5", subjectName: "Mathematics", language: "auto" });
    expect(p).toContain("Class 5");
    expect(p).toContain("Mathematics");
    expect(p).toMatch(/Roman Urdu/);
    expect(p).toMatch(/step by step/);
    expect(p).toMatch(/Never invent/);
    expect(teacherSystemPrompt("refine", { institutionType: "college", language: "ur" })).toMatch(/Keep the teacher's meaning/);
    expect(verifySystemPrompt({ institutionType: "university", language: "en" })).toMatch(/Never say or imply that the teacher is wrong/);
    expect(detectScript("یہ اردو ہے")).toBe("ur");
    expect(detectScript("yeh roman urdu hai")).toBe("en");
  });
});
