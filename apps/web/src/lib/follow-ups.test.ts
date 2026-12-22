import { describe, expect, it } from "vitest";
import { fieldErrorUnder, isHttpUrl } from "@/lib/utils";
import { isGatewayOff, markOnlinePayOff, onlinePayIsOff } from "@/components/learner/FeesView";

describe("link fields (security review F3)", () => {
  it("accepts only plain http(s) URLs", () => {
    expect(isHttpUrl("https://cdn.acadivo.pk/a.png")).toBe(true);
    expect(isHttpUrl("http://localhost:5000/uploads/x.pdf")).toBe(true);
    for (const bad of ["javascript:alert(1)", "data:text/html,hi", "ftp://x", "https://a b", 'https://x"y', "/uploads/x.png", ""]) {
      expect(isHttpUrl(bad), bad).toBe(false);
    }
  });

  it("finds the API error of a nested field (attachments.0.url)", () => {
    expect(fieldErrorUnder({ "attachments.0.url": "Use an http(s) link" }, "attachments")).toBe("Use an http(s) link");
    expect(fieldErrorUnder({ avatar: "Bad" }, "avatar")).toBe("Bad");
    expect(fieldErrorUnder({ attachmentsCount: "x" }, "attachments")).toBeUndefined();
  });
});

describe("online fee payment without a gateway (security review F1)", () => {
  it("treats 501 / GATEWAY_NOT_CONFIGURED as 'online payment off' and remembers it", () => {
    expect(isGatewayOff({ status: 501, code: "ERROR" })).toBe(true);
    expect(isGatewayOff({ status: 400, code: "GATEWAY_NOT_CONFIGURED" })).toBe(true);
    expect(isGatewayOff({ status: 400, code: "OVERPAYMENT" })).toBe(false);
    expect(isGatewayOff(undefined)).toBe(false);
    sessionStorage.clear();
    expect(onlinePayIsOff()).toBe(false);
    markOnlinePayOff();
    expect(onlinePayIsOff()).toBe(true);
  });
});
