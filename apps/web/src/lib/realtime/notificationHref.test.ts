import { describe, expect, it } from "vitest";
import { notificationHref } from "./NotificationsProvider";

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
