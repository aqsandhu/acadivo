/** Small pure rules fixed after the feature test of the super admin screens (31 Dec 2026). */
import { phoneForms } from "../../src/modules/super-admin/people.service";

describe("super admin > All users: a phone number is found however it is written", () => {
  it("looks for the stored forms 0300-1234567 and +923001234567", () => {
    for (const typed of ["03001234567", "0300-1234567", "+92 300 1234567", "923001234567"]) {
      const forms = phoneForms(typed);
      expect(forms).toContain("3001234567"); // inside +923001234567 and 03001234567
      expect(forms).toContain("300-1234567"); // inside 0300-1234567
    }
  });
  it("leaves names, IDs and short numbers alone", () => {
    expect(phoneForms("Ali")).toEqual(["Ali"]);
    expect(phoneForms("PRN-KHI001-0002")).toEqual(["PRN-KHI001-0002"]);
    expect(phoneForms("5550103")).toEqual(["5550103"]);
  });
});
