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

  it("turns the platform's code-word messages into plain text", () => {
    expect(friendlyError("endDate must be after the start date", "en")).toBe("The end date must be after the start date.");
    expect(friendlyError("videoUrl is required for a video ad", "en")).toBe("Add the video link for a video advertisement.");
    expect(friendlyError("videoUrl is required for a video ad", "ur")).toBe("ویڈیو اشتہار کے لیے ویڈیو کا لنک لکھیں۔");
    expect(friendlyError("No users match these filters", "en")).toMatch(/^Nobody matches/);
    expect(friendlyError("You cannot grant permissions you do not have: SCHOOLS_MANAGE, ADS_MANAGE", "en")).toBe("You can only give or take away permissions that you have yourself.");
  });

  it("canteen money is whole rupees (fault P9)", () => {
    expect(friendlyError("Use whole rupees, without paisa", "en")).toBe("Use whole rupees, without paisa.");
    expect(friendlyError("Use whole rupees, without paisa", "ur")).toContain("پورے روپے");
    expect(friendlyError("Expected integer, received float", "ur")).toBe("پورا عدد درج کریں۔");
  });
});
