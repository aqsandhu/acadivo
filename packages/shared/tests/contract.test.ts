import { describe, it, expect } from "vitest";
import * as shared from "../src";
import {
  SOCKET_EVENTS,
  MESSAGE_NEW,
  MESSAGE_READ,
  NOTIFICATION_NEW,
  TYPING,
  PRESENCE,
  SOCKET_ROOMS,
  SOCKET_PATH,
} from "../src/constants/socketEvents";
import { API_MOUNTS, API_PREFIX, API_ROUTES } from "../src/constants/apiRoutes";
import {
  ROLES,
  ALL_ROLES,
  ID_PREFIXES,
  isRole,
  parseAcadivoId,
  roleFromId,
  buildAcadivoId,
  parentIdFromStudentId,
} from "../src/constants/roles";
import { UserRole } from "../src/types/user";

describe("socket events", () => {
  it("has the canonical names fixed by the build contract", () => {
    expect(MESSAGE_NEW).toBe("message:new");
    expect(MESSAGE_READ).toBe("message:read");
    expect(NOTIFICATION_NEW).toBe("notification:new");
    expect(TYPING).toBe("typing");
    expect(PRESENCE).toBe("presence");
    expect(SOCKET_PATH).toBe("/socket.io");
  });

  it("has unique event names", () => {
    const values = Object.values(SOCKET_EVENTS);
    expect(new Set(values).size).toBe(values.length);
  });

  it("builds room names", () => {
    expect(SOCKET_ROOMS.user("u1")).toBe("user:u1");
    expect(SOCKET_ROOMS.tenant("t1")).toBe("tenant:t1");
    expect(SOCKET_ROOMS.role("t1", "TEACHER")).toBe("tenant:t1:role:TEACHER");
    expect(SOCKET_ROOMS.presence("u1")).toBe("presence:u1");
  });

  it("is exported from the package root", () => {
    expect(shared.SOCKET_EVENTS).toBe(SOCKET_EVENTS);
    expect(shared.API_ROUTES).toBe(API_ROUTES);
    expect(shared.ROLES).toBe(ROLES);
  });
});

describe("roles and IDs", () => {
  it("roles match the Prisma enum strings and the UserRole enum", () => {
    expect([...ALL_ROLES].sort()).toEqual(["ADMIN", "ALUMNI", "CASHIER", "DRIVER", "PARENT", "PRINCIPAL", "STUDENT", "SUPER_ADMIN", "SUPER_CASHIER", "TEACHER"]);
    for (const r of ALL_ROLES) expect((UserRole as Record<string, string>)[r]).toBe(r);
    expect(isRole("TEACHER")).toBe(true);
    expect(isRole("teacher")).toBe(false);
    expect(isRole(undefined)).toBe(false);
  });

  it("has the agreed ID prefixes", () => {
    expect(ID_PREFIXES).toEqual({ STUDENT: "STD", TEACHER: "TCH", PRINCIPAL: "PRN", ADMIN: "ADM", PARENT: "PRT", SUPER_ADMIN: "SA", DRIVER: "DRV", ALUMNI: "ALM", CASHIER: "CSH", SUPER_CASHIER: "SC" });
  });

  it("parses and builds IDs", () => {
    expect(parseAcadivoId(" std-lhr001-0123 ")).toEqual({ role: "STUDENT", prefix: "STD", schoolCode: "LHR001", serial: "0123" });
    expect(parseAcadivoId("SA-0001")).toEqual({ role: "SUPER_ADMIN", prefix: "SA", schoolCode: null, serial: "0001" });
    expect(parseAcadivoId("XYZ-LHR001-0001")).toBeNull();
    expect(parseAcadivoId("STD-LHR001-12")).toBeNull();
    expect(roleFromId("TCH-KHI002-0045")).toBe("TEACHER");
    expect(roleFromId("PRN-ISB003-0001")).toBe("PRINCIPAL");
    expect(roleFromId("ADM-ISB003-0002")).toBe("ADMIN");
    expect(buildAcadivoId("STUDENT", "lhr001", 123)).toBe("STD-LHR001-0123");
    expect(buildAcadivoId("TEACHER", "LHR001", 12345)).toBe("TCH-LHR001-12345");
    expect(() => buildAcadivoId("PARENT", "LHR001", -1)).toThrow();
  });

  it("derives the parent ID from the student ID (only the prefix changes)", () => {
    expect(parentIdFromStudentId("STD-LHR001-0123")).toBe("PRT-LHR001-0123");
    expect(parentIdFromStudentId("TCH-LHR001-0123")).toBeNull();
    expect(roleFromId(parentIdFromStudentId("STD-LHR001-0123") as string)).toBe("PARENT");
  });
});

describe("API routes", () => {
  it("every mount lives under /api/v1", () => {
    expect(API_PREFIX).toBe("/api/v1");
    for (const m of Object.values(API_MOUNTS)) expect(m.startsWith(`${API_PREFIX}/`)).toBe(true);
  });

  it("uses the API's real paths (singular role mounts, school-admin, communication)", () => {
    expect(API_MOUNTS.TEACHER).toBe("/api/v1/teacher");
    expect(API_MOUNTS.SCHOOL_ADMIN).toBe("/api/v1/school-admin");
    expect(API_ROUTES.auth.LOGIN).toBe("/api/v1/auth/login");
    expect(API_ROUTES.notifications.DEVICE_TOKEN).toBe("/api/v1/notifications/device-token");
    expect(API_ROUTES.communication.conversationWith("u 1")).toBe("/api/v1/communication/messages/conversations/u%201");
    expect(API_ROUTES.communication.messageRead("m1")).toBe("/api/v1/communication/messages/m1/read");
  });
});
