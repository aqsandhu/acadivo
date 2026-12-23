// Parent notifications name the van once: never "Van Van 1 (LHR-4521)" (walkthrough 2026-12-23).
import { vanRef } from "../../src/modules/transport/transport.trips";

describe("vanRef", () => {
  it("does not repeat 'van' when the school named the vehicle a van", () => {
    expect(vanRef({ name: "Van 1 (Hiace)", plateNumber: "LHR-4521" }, true)).toBe("Van 1 (Hiace) (LHR-4521)");
    expect(vanRef({ name: "van 2", plateNumber: "LHR-1" })).toBe("van 2 (LHR-1)");
  });
  it("adds 'van' to a plain name or a bare plate", () => {
    expect(vanRef({ name: "Blue coaster", plateNumber: "LEB 1" }, true)).toBe("Van Blue coaster (LEB 1)");
    expect(vanRef({ name: null, plateNumber: "LEB 1" })).toBe("van LEB 1");
    expect(vanRef({ name: "Vanguard", plateNumber: "X" })).toBe("van Vanguard (X)");
  });
});
