/**
 * A stored notification is shown in the reader's language of today, not the language they
 * had when it was written (design fault: English titles on Urdu screens).
 */
import { localizeStoredNotification } from "../../src/i18n/notificationTemplates";

describe("localizeStoredNotification", () => {
  it("renders a row that kept its template again in the reader's language", () => {
    const row = { id: "n1", title: "Your question was answered", body: "Use the formula", data: { templateKey: "qa.answered", templateParams: { first: true, excerpt: "Use the formula" } } };
    const ur = localizeStoredNotification(row, "ur");
    expect(ur.title).not.toMatch(/[A-Za-z]/);
    expect(ur.body).toBe("Use the formula");
    expect(ur.id).toBe("n1");
    expect(localizeStoredNotification(ur, "en").title).toBe("Your question was answered");
  });

  it("swaps a known fixed English title on old rows that kept no template", () => {
    for (const title of ["New parent meeting booked", "Your question was answered", "Mentorship request to review", "Alumni post waiting for review"]) {
      const ur = localizeStoredNotification({ title, body: "x", data: null }, "ur");
      expect(ur.title).not.toBe(title);
      expect(ur.title).not.toMatch(/[A-Za-z]/);
      expect(localizeStoredNotification(ur, "en").title).toBe(title);
    }
  });

  it("leaves text a person typed exactly as stored", () => {
    const row = { title: "Sports day on Friday", body: "Bring a cap", data: { kind: "announcement" } };
    expect(localizeStoredNotification(row, "ur")).toBe(row);
    expect(localizeStoredNotification({ title: "x", body: "y", data: { templateKey: "no.such.template" } }, "ur").title).toBe("x");
  });
});
