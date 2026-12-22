import { describe, expect, it } from "vitest";
import { toAttachments } from "@/components/ui/file-picker";
describe("toAttachments", () => {
  it("keeps web links and drops script/data URLs", () => {
    const out = toAttachments([{ url: "https://cdn.example/a.pdf", name: "a.pdf" }, { url: "javascript:alert(1)", name: "x" }, "data:text/html,hi", "http://x.example/b.png"]);
    expect(out.map((a) => a.url)).toEqual(["https://cdn.example/a.pdf", "http://x.example/b.png"]);
  });
});
