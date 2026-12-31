import { describe, expect, it } from "vitest";
import type { Role } from "@/lib/api/types";
import { translate } from "@/lib/i18n/I18nProvider";
import { NAV, NAV_SYNONYMS, bottomBarItems, currentItem, isCollapsible, isExactPageName, matchesProfile, normalizeSearch, openGroupLabels, searchJobs, searchPages, synonymKey, visibleGroups } from "../nav";

const top = (role: Role, q: string, permissions?: string[]) => searchPages(visibleGroups(role, permissions), q)[0]?.item.href;
const all = (role: Role, q: string, permissions?: string[]) => searchPages(visibleGroups(role, permissions), q).map((h) => h.item.href);

describe("find a page", () => {
  it("finds a page by its English name, also half typed or with a typo", () => {
    expect(top("PRINCIPAL", "Timetable")).toBe("/principal/timetable");
    expect(top("PRINCIPAL", "timet")).toBe("/principal/timetable");
    expect(top("TEACHER", "atendance")).toBe("/teacher/attendance");
    expect(top("ADMIN", "  FEES ")).toBe("/admin/fees");
  });

  it("finds a page by its Urdu name", () => {
    expect(top("PARENT", "فیس")).toBe("/parent/fees");
    expect(top("TEACHER", "حاضری")).toBe("/teacher/attendance");
    expect(top("STUDENT", "ہوم ورک")).toBe("/student/homework");
    // Arabic-keyboard letter shapes (ي, ك) and vowel marks do not matter
    expect(top("TEACHER", "حاضري")).toBe("/teacher/attendance");
    expect(normalizeSearch("کِتاب")).toBe("کتاب");
  });

  it("understands everyday words and Roman Urdu", () => {
    expect(top("PRINCIPAL", "who has not paid")).toBe("/principal/fees");
    expect(top("ADMIN", "defaulters")).toBe("/admin/fees");
    expect(top("PARENT", "result")).toBe("/parent/results");
    expect(top("STUDENT", "nateeja")).toBe("/student/results");
    expect(top("PARENT", "haazri")).toBe("/parent/attendance");
    expect(top("PARENT", "meri fees kahan hai")).toBe("/parent/fees");
    expect(top("PARENT", "where is the van")).toBe("/parent/transport");
    expect(top("ADMIN", "new admission")).toBe("/admin/students");
    expect(top("TEACHER", "چھٹی")).toBe("/teacher/attendance");
  });

  it("puts the page whose name matches above pages that only mention the word", () => {
    const hits = all("TEACHER", "marks");
    expect(hits[0]).toBe("/teacher/marks");
    expect(all("PRINCIPAL", "message")[0]).toBe("/messages");
  });

  it("returns nothing for an empty search or nonsense", () => {
    expect(all("TEACHER", "   ")).toEqual([]);
    expect(all("TEACHER", "zzzzqqq")).toEqual([]);
  });

  it("never offers a page of another role", () => {
    expect(all("PARENT", "marks").every((h) => !h.startsWith("/teacher"))).toBe(true);
    expect(all("STUDENT", "settings")).toEqual([]);
    expect(all("DRIVER", "fees")).toEqual([]);
    expect(all("DRIVER", "messages")).toEqual([]);
  });

  it("offers a super admin only the pages their permissions allow", () => {
    expect(all("SUPER_ADMIN", "schools", ["ADS_MANAGE"])).toEqual([]);
    expect(all("SUPER_ADMIN", "advertisements", ["ADS_MANAGE"])).toEqual(["/super-admin/ads"]);
    // permissions not loaded yet: nothing gated is shown
    expect(all("SUPER_ADMIN", "schools")).toEqual([]);
    expect(all("SUPER_ADMIN", "schools", ["SCHOOLS_MANAGE"])).toEqual(["/super-admin/schools"]);
  });

  it("has everyday words for every page of every role", () => {
    const missing = new Set<string>();
    for (const role of Object.keys(NAV) as Role[]) for (const g of NAV[role]) for (const i of g.items) if (!NAV_SYNONYMS[synonymKey(i.href)]) missing.add(i.href);
    expect([...missing]).toEqual([]);
  });
});

describe("find a job (the words on the buttons)", () => {
  const job = (role: Role, q: string, permissions?: string[]) => searchJobs(role, visibleGroups(role, permissions), q)[0]?.job.href;

  it("opens the form for a job typed the way the button says it, in English or Urdu", () => {
    expect(job("TEACHER", "give homework")).toBe("/teacher/homework?new=1");
    expect(job("TEACHER", "ہوم ورک دیں")).toBe("/teacher/homework?new=1");
    expect(job("ADMIN", "collect fee")).toBe("/admin/fees?tab=collect");
    expect(job("ADMIN", "add student")).toBe("/admin/students?add=1");
    expect(job("ADMIN", "new admission")).toBe("/admin/students?add=1");
    expect(job("ADMIN", "فیس وصول کریں")).toBe("/admin/fees?tab=collect");
    expect(job("PRINCIPAL", "post notice")).toBe("/notices?new=1");
    expect(job("SUPER_ADMIN", "record payment", ["SUBSCRIPTIONS_MANAGE"])).toBe("/super-admin/payments?record=1");
  });

  it("offers a job only to someone who may open its page", () => {
    expect(job("PARENT", "give homework")).toBeUndefined();
    expect(job("STUDENT", "collect fee")).toBeUndefined();
    expect(job("SUPER_ADMIN", "add school", ["ADS_MANAGE"])).toBeUndefined();
    expect(job("SUPER_ADMIN", "add school", ["SCHOOLS_MANAGE"])).toBe("/super-admin/schools?onboard=1");
  });

  it("still finds the page when only some of the words fit, and forgives swapped letters", () => {
    expect(top("TEACHER", "give homework")).toBe("/teacher/homework");
    expect(top("ADMIN", "collect fee")).toBe("/admin/fees");
    expect(top("ADMIN", "timetabel")).toBe("/admin/timetable");
    expect(top("PARENT", "atendance")).toBe("/parent/attendance");
    // a page that fits every word still beats pages that fit one
    expect(all("ADMIN", "new admission")).toEqual(["/admin/students"]);
  });
});

describe("links for an extra duty", () => {
  const hrefs = (permissions?: string[] | null) => visibleGroups("TEACHER", permissions).flatMap((g) => g.items.map((i) => i.href));
  it("hides Canteen from a teacher who does not run it", () => {
    expect(hrefs()).not.toContain("/teacher/canteen");
    expect(hrefs([])).not.toContain("/teacher/canteen");
    expect(hrefs()).toContain("/teacher/library");
  });
  it("shows Canteen to the teacher who runs it", () => {
    expect(hrefs(["CANTEEN_MANAGER"])).toContain("/teacher/canteen");
  });
  it("keeps Canteen for everyone else", () => {
    for (const [role, base] of [["PRINCIPAL", "/principal"], ["ADMIN", "/admin"], ["STUDENT", "/student"], ["PARENT", "/parent"]] as [Role, string][])
      expect(visibleGroups(role).flatMap((g) => g.items.map((i) => i.href))).toContain(`${base}/canteen`);
  });
});

describe("side menu groups", () => {
  const principal = visibleGroups("PRINCIPAL");
  const labels = (set: Set<string>) => principal.filter((g) => set.has(g.label)).map((g) => g.label);

  it("folds only the long menus (principal, admin)", () => {
    expect(isCollapsible(visibleGroups("PRINCIPAL"))).toBe(true);
    expect(isCollapsible(visibleGroups("ADMIN"))).toBe(true);
    for (const role of ["TEACHER", "STUDENT", "PARENT", "DRIVER", "ALUMNI"] as Role[]) expect(isCollapsible(visibleGroups(role))).toBe(false);
    expect(isCollapsible(visibleGroups("SUPER_ADMIN", ["SCHOOLS_MANAGE", "SUBSCRIPTIONS_MANAGE", "ANALYTICS_VIEW", "ANNOUNCEMENTS_SEND", "ADS_MANAGE", "USERS_DATA_VIEW", "SUPER_ADMINS_MANAGE", "AUDIT_VIEW"]))).toBe(false);
  });

  it("shows every group of a short menu, whatever was stored", () => {
    const teacher = visibleGroups("TEACHER");
    expect(openGroupLabels(teacher, "/teacher", { "nav.groupClassroom": false }).size).toBe(teacher.length);
  });

  it("opens the everyday groups of a long menu and closes the rest", () => {
    expect(labels(openGroupLabels(principal, "/principal"))).toEqual(["nav.groupMain", "nav.groupPeople", "nav.groupFinance", "nav.groupCommunication"]);
  });

  it("always opens the group of the current page, even one the person closed", () => {
    expect(openGroupLabels(principal, "/principal/exams").has("nav.groupAcademics")).toBe(true);
    expect(openGroupLabels(principal, "/principal/exams/abc/marks", { "nav.groupAcademics": false }).has("nav.groupAcademics")).toBe(true);
    expect(openGroupLabels(principal, "/principal/settings").has("nav.groupAccount")).toBe(true);
  });

  it("remembers what the person opened or closed", () => {
    const open = openGroupLabels(principal, "/principal", { "nav.groupAcademics": true, "nav.groupPeople": false });
    expect(open.has("nav.groupAcademics")).toBe(true);
    expect(open.has("nav.groupPeople")).toBe(false);
    expect(open.has("nav.groupMain")).toBe(true);
  });

  it("knows which link the address belongs to", () => {
    expect(currentItem(principal, "/principal")?.item.href).toBe("/principal");
    expect(currentItem(principal, "/principal/fees/records")?.item.href).toBe("/principal/fees");
    expect(currentItem(principal, "/profile")).toBeNull();
  });
});

describe("phone tab bar", () => {
  const bar = (role: Role, permissions?: string[]) => bottomBarItems(role, permissions).map((i) => i.href);
  const names = (role: Role) => bottomBarItems(role).map((i) => translate("en", i.short ?? i.label));

  it("holds the four everyday pages of each role (the fifth cell is Menu)", () => {
    expect(bar("TEACHER")).toEqual(["/teacher", "/teacher/attendance", "/teacher/homework", "/messages"]);
    expect(bar("PARENT")).toEqual(["/parent", "/parent/attendance", "/parent/homework", "/parent/fees"]);
    expect(bar("STUDENT")).toEqual(["/student", "/student/homework", "/student/questions", "/student/results"]);
    expect(bar("PRINCIPAL")).toEqual(["/principal", "/principal/send", "/principal/attendance", "/principal/fees"]);
    expect(bar("ADMIN")).toEqual(["/admin", "/admin/students", "/admin/fees", "/notices"]);
    expect(bar("DRIVER")).toEqual(["/driver", "/notifications"]);
    expect(bar("ALUMNI")).toEqual(["/alumni", "/alumni/directory", "/alumni/jobs", "/alumni/profile"]);
  });

  it("uses short words that fit a narrow cell", () => {
    expect(names("TEACHER")).toEqual(["Home", "Attendance", "Homework", "Messages"]);
    expect(names("PRINCIPAL")).toEqual(["Home", "Send", "Attendance", "Fees"]);
    expect(names("ADMIN")).toEqual(["Home", "Students", "Fees", "Notices"]);
    for (const role of Object.keys(NAV) as Role[]) for (const n of names(role)) expect(n.length).toBeLessThanOrEqual(13);
  });

  it("shows a super admin only the links their permissions allow", () => {
    expect(bar("SUPER_ADMIN")).toEqual(["/super-admin", "/notifications"]);
    expect(bar("SUPER_ADMIN", ["ANALYTICS_VIEW"])).toEqual(["/super-admin", "/super-admin/analytics", "/notifications"]);
    expect(bar("SUPER_ADMIN", ["SCHOOLS_MANAGE", "ANALYTICS_VIEW"])).toEqual(["/super-admin", "/super-admin/schools", "/super-admin/analytics", "/notifications"]);
  });

  it("never has more than four links, and every one is a page of that role's menu", () => {
    for (const role of Object.keys(NAV) as Role[]) {
      const hrefs = NAV[role].flatMap((g) => g.items.map((i) => i.href));
      expect(NAV[role].flatMap((g) => g.items).filter((i) => i.mobile).length).toBeLessThanOrEqual(4);
      for (const h of bottomBarItems(role, [])) expect(hrefs).toContain(h.href);
    }
  });
});

describe("Find a page: my profile and exact page names", () => {
  it("finds the profile page by everyday words in both languages", () => {
    for (const q of ["profile", "password", "change password", "language", "log out", "پروفائل", "پاس ورڈ"]) expect(matchesProfile(q), q).toBe(true);
    for (const q of ["attendance", "fees", "xyzzy", ""]) expect(matchesProfile(q), q).toBe(false);
  });
  it("knows when exactly a page's own name was typed", () => {
    const page = searchPages(visibleGroups("TEACHER"), "homework").find((h) => h.item.href === "/teacher/homework")!;
    expect(isExactPageName(page.item, "Homework")).toBe(true);
    expect(isExactPageName(page.item, "home")).toBe(false);
  });
});

describe("quick search: which row Enter opens", () => {
  it("a page named by the word typed fits better than a job that only resembles it", () => {
    const groups = visibleGroups("TEACHER");
    const page = searchPages(groups, "marks")[0];
    const job = searchJobs("TEACHER", groups, "marks")[0];
    expect(page.item.href).toBe("/teacher/marks");
    // QuickSearch lists pages first when this holds, so Enter opens "Enter marks", not "Mark attendance".
    if (job) expect(page.score).toBeGreaterThan(job.score);
  });
});

describe("the cash office in the menu", () => {
  const hrefs = (role: Role, permissions?: string[]) => visibleGroups(role, permissions).flatMap((g) => g.items.map((i) => i.href));

  it("gives the school cashier their six pages, in the order of the day", () => {
    expect(hrefs("CASHIER").filter((h) => h.startsWith("/cashier"))).toEqual(["/cashier", "/cashier/collect", "/cashier/receipts", "/cashier/drawer", "/cashier/dues", "/cashier/other"]);
    expect(bottomBarItems("CASHIER").map((i) => i.href)).toEqual(["/cashier", "/cashier/collect", "/cashier/receipts", "/cashier/drawer"]);
  });

  it("gives the super cashier only the platform's plan pages", () => {
    const h = hrefs("SUPER_CASHIER");
    expect(h.filter((x) => x.startsWith("/super-cashier"))).toEqual(["/super-cashier", "/super-cashier/receive", "/super-cashier/payments", "/super-cashier/schools", "/super-cashier/drawer"]);
    expect(h.some((x) => x.startsWith("/cashier") || x.startsWith("/super-admin"))).toBe(false);
  });

  it("keeps both cashiers narrow: no messages, notices or offers, short menu", () => {
    for (const role of ["CASHIER", "SUPER_CASHIER"] as Role[]) {
      const h = hrefs(role);
      for (const p of ["/messages", "/notices", "/offers"]) expect(h).not.toContain(p);
      expect(isCollapsible(visibleGroups(role))).toBe(false);
      expect(all(role, "messages")).toEqual([]);
    }
  });

  it("every cashier menu label has English and Urdu", () => {
    for (const role of ["CASHIER", "SUPER_CASHIER"] as Role[])
      for (const g of NAV[role])
        for (const i of g.items)
          for (const key of [i.label, i.short].filter(Boolean) as string[]) {
            expect(translate("en", key), key).not.toBe(key);
            expect(translate("ur", key), key).not.toBe(key);
            expect(translate("ur", key), key).not.toBe(translate("en", key));
          }
  });

  it("finds the cashier's pages by everyday words, in English and Urdu", () => {
    expect(top("CASHIER", "drawer")).toBe("/cashier/drawer");
    expect(top("CASHIER", "receipt")).toBe("/cashier/receipts");
    expect(all("CASHIER", "فیس")).toContain("/cashier/collect");
    expect(all("CASHIER", "دراز")).toContain("/cashier/drawer");
  });

  it("shows the cash office to the school office, and to a super admin only with the subscriptions permission", () => {
    expect(hrefs("PRINCIPAL")).toContain("/principal/cash");
    expect(hrefs("ADMIN")).toContain("/admin/cash");
    expect(hrefs("SUPER_ADMIN", ["SUBSCRIPTIONS_MANAGE"])).toContain("/super-admin/cash");
    expect(hrefs("SUPER_ADMIN", ["ADS_MANAGE"])).not.toContain("/super-admin/cash");
    expect(top("ADMIN", "cashier")).toBe("/admin/cash");
  });

  it("a teacher, student or parent has no cash page", () => {
    for (const role of ["TEACHER", "STUDENT", "PARENT", "DRIVER", "ALUMNI"] as Role[]) expect(hrefs(role).some((h) => /\/cash(ier)?(\/|$)/.test(h))).toBe(false);
  });
});
