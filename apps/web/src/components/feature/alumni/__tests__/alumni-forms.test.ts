import { describe, expect, it } from "vitest";
import { translate } from "@/lib/i18n/I18nProvider";
import { unfilled } from "../AlumniParts";
import { publicView } from "../AlumniPages";

describe("alumni forms check their own required boxes (no English browser bubble on Urdu screens)", () => {
  const rules = [{ key: "title", label: "Title", min: 3 }, { key: "content", label: "Details" }];
  it("names every empty box, in the order of the form", () => {
    expect(unfilled({ title: "  ", content: "" }, rules)).toEqual({ title: "empty", content: "empty" });
  });
  it("says a title of two letters is too short", () => {
    expect(unfilled({ title: "ab", content: "x" }, rules)).toEqual({ title: "short" });
  });
  it("lets a complete form through", () => {
    expect(unfilled({ title: "Junior developer", content: "We are hiring." }, rules)).toEqual({});
  });
});

describe("the alumni home shows the card exactly as the directory does", () => {
  const me = { id: "1", name: "Usman Tariq", batchYear: 2019, currentCity: "Lahore", occupation: "Engineer", organization: "Systems Ltd", university: "LUMS", linkedinUrl: "https://www.linkedin.com/in/x", mentorshipOptIn: false, mentorshipTopics: "CS", privacy: { showCity: true, showOccupation: false, showOrganization: true, showUniversity: false, showLinkedin: false } };
  it("hides what the person chose not to share", () => {
    const v = publicView(me);
    expect(v.currentCity).toBe("Lahore");
    expect(v.organization).toBe("Systems Ltd");
    expect(v.occupation).toBeNull();
    expect(v.university).toBeNull();
    expect(v.linkedinUrl).toBeNull();
    expect(v.mentorshipTopics).toBeNull();
  });
});

describe("to-do rows speak of one thing in the singular", () => {
  it("English", () => {
    expect(translate("en", "alumni.staff.postsWaiting", { n: 1 })).toBe("1 post from alumni waits for your review");
    expect(translate("en", "alumni.staff.postsWaiting", { n: 3 })).toBe("3 posts from alumni wait for your review");
    expect(translate("en", "alumni.staff.requestsWaiting", { n: 1 })).toBe("1 guidance request waits for your approval");
    expect(translate("en", "alumni.home.requestsWaiting", { n: 1 })).toBe("1 student is waiting for your answer");
  });
  it("Urdu", () => {
    expect(translate("ur", "alumni.staff.postsWaiting", { n: 1 })).toContain("پوسٹ آپ کے جائزے کی منتظر ہے");
    expect(translate("ur", "platform.dash.needSuspended", { n: 1 })).toBe("1 ادارہ معطل ہے");
    expect(translate("ur", "platform.dash.needSuspended", { n: 2 })).toBe("2 ادارے معطل ہیں");
    // "آج:" already stands before this line on the home screen.
    expect(translate("ur", "platform.dash.notificationsToday", { n: 5 })).not.toContain("آج");
  });
});
