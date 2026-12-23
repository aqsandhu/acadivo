import { describe, expect, it } from "vitest";
import { friendlyError } from "./validation";

describe("friendlyError", () => {
  it("turns API validation text into plain English and Urdu", () => {
    expect(friendlyError("Required", "en")).toBe("This field is required.");
    expect(friendlyError("String must contain at least 1 character(s)", "ur")).toBe("یہ خانہ ضروری ہے۔");
    expect(friendlyError("String must contain at least 8 character(s)", "en")).toBe("Enter at least 8 characters.");
    expect(friendlyError("Invalid phone number", "en")).toMatch(/phone number/);
    expect(friendlyError("Validation failed", "ur")).toBe("براہِ کرم نشان زدہ خانے درست کریں۔");
  });
  it("leaves other messages alone", () => {
    expect(friendlyError("This phone number is already used by another account", "en")).toBe("This phone number is already used by another account");
    expect(friendlyError(undefined, "en")).toBeUndefined();
  });
});

describe("friendlyError: sign-in messages", () => {
  it("translates blocked-school and code messages for Urdu and keeps English as sent", () => {
    const msg = "Your institution account is suspended. Please contact Acadivo support.";
    expect(friendlyError(msg, "en")).toBe(msg);
    expect(friendlyError(msg, "ur")).toContain("معطل");
    expect(friendlyError("Invalid or expired code", "ur")).toContain("کوڈ");
  });
});
