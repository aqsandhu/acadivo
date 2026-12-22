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
