import { describe, expect, it } from "vitest";
import { isOpenConversation, notificationHref } from "./NotificationsProvider";

describe("notificationHref", () => {
  it("sends teachers to the report request list", () => {
    expect(notificationHref({ type: "MESSAGE", data: { kind: "REPORT_REQUESTED", studentId: "s1" } }, "TEACHER")).toBe("/teacher/reports");
  });
  it("opens the exact conversation for a chat message", () => {
    expect(notificationHref({ type: "MESSAGE", data: { kind: "MESSAGE", conversationId: "c 1" } }, "PARENT")).toBe("/messages?c=c%201");
  });
  it("routes Q&A to the right side", () => {
    expect(notificationHref({ type: "MESSAGE", data: { kind: "QA_QUESTION" } }, "TEACHER")).toBe("/teacher/questions");
    expect(notificationHref({ type: "MESSAGE", data: { kind: "QA_ANSWERED" } }, "STUDENT")).toBe("/student/questions");
  });
  it("Q&A and AI notices of type MESSAGE never open a chat (W5 review)", () => {
    expect(notificationHref({ type: "MESSAGE", senderId: "t1", data: { kind: "QA_SHARED", questionId: "q1" } }, "STUDENT")).toBe("/student/questions");
    expect(notificationHref({ type: "MESSAGE", data: { kind: "AI_REVIEW_SUGGESTED", questionId: "q1" } }, "TEACHER")).toBe("/teacher/questions");
    expect(notificationHref({ type: "MESSAGE", data: { kind: "AI_SAFEGUARDING", questionId: "q1" } }, "PRINCIPAL")).toBe("/notifications");
    expect(notificationHref({ type: "MESSAGE", data: { kind: "STUDENT_AI_ACTIVE" } }, "STUDENT")).toBe("/student/questions");
  });
  it("meetings and live classes open their own pages; principal fees exist (W5 review)", () => {
    expect(notificationHref({ type: "TIMETABLE_CHANGE", data: { kind: "ptm_booking", bookingId: "b1" } }, "PARENT")).toBe("/parent/meetings");
    expect(notificationHref({ type: "TIMETABLE_CHANGE", data: { kind: "ptm_booking", bookingId: "b1" } }, "TEACHER")).toBe("/teacher/meetings");
    expect(notificationHref({ type: "TIMETABLE_CHANGE", data: { kind: "live_class", liveClassId: "l1" } }, "STUDENT")).toBe("/student/live-classes");
    expect(notificationHref({ type: "FEE_DUE", data: {} }, "PRINCIPAL")).toBe("/principal/fees");
  });
  it("selects the child for parents", () => {
    expect(notificationHref({ type: "ATTENDANCE_ALERT", data: { studentId: "kid" } }, "PARENT")).toBe("/parent/attendance?child=kid");
    expect(notificationHref({ type: "REPORT_READY", data: { kind: "REPORT_READY", studentId: "kid" } }, "PARENT")).toBe("/parent/reports?child=kid");
  });
  it("ads always go to the Offers page", () => {
    expect(notificationHref({ type: "ADVERTISEMENT", data: { adId: "a1", route: "/ads?adId=a1" } }, "STUDENT")).toBe("/offers?ad=a1");
  });
  it("teachers open the graded homework itself", () => {
    expect(notificationHref({ type: "HOMEWORK", data: { homeworkId: "h1" } }, "TEACHER")).toBe("/teacher/homework/h1");
  });
  it("staff never land on a page that does not exist", () => {
    expect(notificationHref({ type: "ATTENDANCE_ALERT", data: {} }, "PRINCIPAL")).toBe("/principal");
    expect(notificationHref({ type: "FEE_DUE", data: {} }, "ADMIN")).toBe("/admin/fees");
    expect(notificationHref({ type: "HOMEWORK", data: {} }, "ADMIN")).toBe("/admin");
  });
  it("ignores protocol-relative links", () => {
    expect(notificationHref({ type: "ANNOUNCEMENT", data: { link: "//evil.example" } }, "STUDENT")).toBe("/notices");
  });
});

describe("school notifications", () => {
  it("open the notification list (they are not noticeboard posts)", () => {
    for (const kind of ["BROADCAST", "SCHOOL_NOTIFICATION", "PRINCIPAL_NOTICE"]) {
      expect(notificationHref({ type: "ANNOUNCEMENT", data: { kind } }, "PARENT")).toBe("/notifications");
    }
    expect(notificationHref({ type: "ANNOUNCEMENT", data: { kind: "CHILD_LINKED", studentId: "s9" } }, "PARENT")).toBe("/parent?child=s9");
    expect(notificationHref({ type: "MESSAGE", data: { kind: "STUDENT_AI_ACTIVE", studentId: "s9" } }, "PARENT")).toBe("/parent/ai?child=s9");
    expect(notificationHref({ type: "ANNOUNCEMENT", data: {} }, "PARENT")).toBe("/notices");
  });
});

describe("isOpenConversation", () => {
  const n = { type: "MESSAGE", data: { kind: "MESSAGE", conversationId: "c-1" } };
  it("is true only for the conversation open and visible on /messages", () => {
    expect(isOpenConversation(n, { pathname: "/messages", search: "?c=c-1" })).toBe(true);
    expect(isOpenConversation(n, { pathname: "/messages", search: "?c=c-2" })).toBe(false);
    expect(isOpenConversation(n, { pathname: "/parent", search: "" })).toBe(false);
    expect(isOpenConversation(n, { pathname: "/messages", search: "?c=c-1" }, "hidden")).toBe(false);
    expect(isOpenConversation({ type: "HOMEWORK", data: {} }, { pathname: "/messages", search: "?c=c-1" })).toBe(false);
  });
});

describe("notificationHref: cash office", () => {
  const session = { type: "ANNOUNCEMENT", data: { kind: "cash-session", sessionId: "s1" } };
  const reversal = { type: "ANNOUNCEMENT", data: { kind: "cash-reversal", reversalId: "r1" } };
  it("a closed drawer opens the office's list of drawers to confirm", () => {
    expect(notificationHref(session, "PRINCIPAL")).toBe("/principal/cash?tab=drawers");
    expect(notificationHref(session, "ADMIN")).toBe("/admin/cash?tab=drawers");
    expect(notificationHref(session, "SUPER_ADMIN")).toBe("/super-admin/cash?tab=drawers");
  });
  it("a confirmed drawer opens the cashier's own drawer page", () => {
    expect(notificationHref(session, "CASHIER")).toBe("/cashier/drawer");
    expect(notificationHref(session, "SUPER_CASHIER")).toBe("/super-cashier/drawer");
  });
  it("a take-back request goes to the office, its answer to the cashier", () => {
    expect(notificationHref(reversal, "PRINCIPAL")).toBe("/principal/cash?tab=reversals");
    expect(notificationHref(reversal, "ADMIN")).toBe("/admin/cash?tab=reversals");
    expect(notificationHref(reversal, "SUPER_ADMIN")).toBe("/super-admin/cash?tab=reversals");
    expect(notificationHref(reversal, "CASHIER")).toBe("/cashier/receipts?tab=asked");
    expect(notificationHref(reversal, "SUPER_CASHIER")).toBe("/super-cashier/payments");
  });
  it("roles without a cash page stay on their notifications", () => {
    expect(notificationHref(session, "TEACHER")).toBe("/notifications");
    expect(notificationHref(reversal, "PARENT")).toBe("/notifications");
  });
  it("a cashier never lands on a page that does not exist for them", () => {
    expect(notificationHref({ type: "FEE_DUE", data: {} }, "CASHIER")).toBe("/cashier/dues");
    expect(notificationHref({ type: "HOMEWORK", data: {} }, "CASHIER")).toBe("/cashier");
    expect(notificationHref({ type: "ATTENDANCE_ALERT", data: {} }, "SUPER_CASHIER")).toBe("/super-cashier");
    // Narrow roles have no notices, messages or offers page.
    expect(notificationHref({ type: "ANNOUNCEMENT", data: {} }, "CASHIER")).toBe("/notifications");
    expect(notificationHref({ type: "MESSAGE", data: { conversationId: "c1" } }, "SUPER_CASHIER")).toBe("/notifications");
    expect(notificationHref({ type: "ADVERTISEMENT", data: {} }, "DRIVER")).toBe("/notifications");
  });
});
