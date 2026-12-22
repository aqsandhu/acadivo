/**
 * Contract between the API and packages/shared (used by web and mobile):
 * socket event names and REST mounts must match exactly.
 */
import "./realtime.env";
import fs from "fs";
import path from "path";
import * as apiEvents from "../src/realtime/events";
import * as sharedEvents from "../../shared/src/constants/socketEvents";
import { API_MOUNTS, API_PREFIX } from "../../shared/src/constants/apiRoutes";

describe("realtime ↔ @acadivo/shared contract", () => {
  it("socket event names are identical", () => {
    expect(apiEvents.SOCKET_EVENTS).toEqual(sharedEvents.SOCKET_EVENTS);
    expect(apiEvents.SOCKET_ERROR_CODES).toEqual(sharedEvents.SOCKET_ERROR_CODES);
    expect(apiEvents.SOCKET_PATH).toBe(sharedEvents.SOCKET_PATH);
  });

  it("uses the event names the build contract fixes", () => {
    expect(apiEvents.SOCKET_EVENTS).toMatchObject({
      MESSAGE_NEW: "message:new",
      MESSAGE_READ: "message:read",
      NOTIFICATION_NEW: "notification:new",
      TYPING: "typing",
      PRESENCE: "presence",
    });
  });

  it("room names are identical", () => {
    for (const key of ["user", "tenant", "presence"] as const) {
      expect(apiEvents.rooms[key]("abc")).toBe(sharedEvents.SOCKET_ROOMS[key]("abc"));
    }
    expect(apiEvents.rooms.role("t", "TEACHER")).toBe(sharedEvents.SOCKET_ROOMS.role("t", "TEACHER"));
  });

  it("every API mount in src/app.ts / src/index.ts is listed in the shared API route map", () => {
    const src = ["../src/app.ts", "../src/index.ts"]
      .map((f) => path.join(__dirname, f))
      .filter((f) => fs.existsSync(f))
      .map((f) => fs.readFileSync(f, "utf8"))
      .join("\n");
    const mounts = new Set<string>();
    for (const m of src.matchAll(/`\$\{API_V1\}(\/[a-zA-Z0-9/_-]+)`/g)) mounts.add(`${API_PREFIX}${m[1]}`);
    expect(mounts.size).toBeGreaterThan(10);
    const known = new Set<string>(Object.values(API_MOUNTS));
    const missing = Array.from(mounts).filter((m) => !known.has(m));
    expect(missing).toEqual([]);
  });
});
