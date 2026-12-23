// ─────────────────────────────────────────────
// Video meeting helpers (online classes + online parent-teacher meetings).
//
// Jitsi Meet needs no account: a meeting is just an unguessable room on a Jitsi server.
//   JITSI_DOMAIN       Jitsi server host (default meet.jit.si). Self-host for production use.
//   JITSI_APP_ID       } optional: a self-hosted Jitsi with token authentication (prosody
//   JITSI_APP_SECRET   } "token" auth, HS256). When both are set every join link carries a
//                        short-lived JWT for exactly that room; teachers join as moderators.
// Teachers may instead give an external meeting link (Zoom / Google Meet …, https only).
// ─────────────────────────────────────────────

import { randomBytes } from "crypto";
import jwt from "jsonwebtoken";
import { isHttpUrl } from "../../utils/safeUrl";
import { SCHOOL_TIMEZONE } from "../academic-common/dates";

const HOST_RE = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}(:\d{2,5})?$/i;

/** Jitsi host from JITSI_DOMAIN (a bare host name; a scheme or path is stripped). */
export function jitsiDomain(): string {
  const raw = (process.env.JITSI_DOMAIN || "meet.jit.si").trim().replace(/^https?:\/\//i, "").replace(/\/.*$/, "");
  return HOST_RE.test(raw) ? raw.toLowerCase() : "meet.jit.si";
}

/** 128 random bits — nobody can guess or enumerate a class's room. */
export function newRoomName(prefix = "Acadivo"): string {
  return `${prefix}${randomBytes(16).toString("hex")}`;
}

/** External meeting links: plain https only (no credentials, no control characters). */
export function isSafeMeetingUrl(url: unknown): boolean {
  return isHttpUrl(url) && /^https:\/\//i.test(String(url));
}

export interface JoinInfo {
  provider: "JITSI" | "EXTERNAL";
  url: string;
  domain: string | null;
  roomName: string | null;
  jwt: string | null;
  displayName: string;
  moderator: boolean;
  /** Web clients may embed JITSI rooms with the Jitsi iframe API; EXTERNAL links open in a new tab. */
  embeddable: boolean;
}

/** Signed room token for a self-hosted Jitsi with JWT auth, or null when not configured. */
export function jitsiToken(roomName: string, user: { id: string; name: string; moderator: boolean }, expiresAt: Date): string | null {
  const appId = process.env.JITSI_APP_ID;
  const secret = process.env.JITSI_APP_SECRET;
  if (!appId || !secret) return null;
  const now = Math.floor(Date.now() / 1000);
  // Short-lived (security review W4-6): the token sits in the join URL, so a copied link must not
  // admit anyone for hours. It ends at the meeting's end or after JITSI_JWT_TTL_MINUTES (default
  // 90), whichever comes first — a client simply asks /join again for a fresh link.
  const ttl = intEnv("JITSI_JWT_TTL_MINUTES", 90, 5, 24 * 60) * 60;
  const exp = Math.max(now + 300, Math.min(now + ttl, Math.floor(expiresAt.getTime() / 1000)));
  return jwt.sign(
    {
      aud: process.env.JITSI_JWT_AUDIENCE || "jitsi",
      iss: appId,
      // Prosody compares `sub` with the XMPP domain: the host name without a port.
      sub: jitsiDomain().replace(/:\d+$/, ""),
      room: roomName,
      nbf: now - 60,
      exp,
      context: { user: { id: user.id, name: user.name, moderator: user.moderator } },
      moderator: user.moderator,
    },
    secret,
    { algorithm: "HS256", noTimestamp: false }
  );
}

/** Build the join link. `expiresAt` bounds the JWT (when token auth is configured). */
export function buildJoin(
  meeting: { provider: "JITSI" | "EXTERNAL"; roomName: string | null; externalUrl: string | null },
  user: { id: string; name: string; moderator: boolean; muted?: boolean },
  expiresAt: Date
): JoinInfo {
  if (meeting.provider === "EXTERNAL" || !meeting.roomName) {
    return { provider: "EXTERNAL", url: meeting.externalUrl ?? "", domain: null, roomName: null, jwt: null, displayName: user.name, moderator: user.moderator, embeddable: false };
  }
  const domain = jitsiDomain();
  const token = jitsiToken(meeting.roomName, user, expiresAt);
  const hash = [
    `userInfo.displayName=${encodeURIComponent(JSON.stringify(user.name))}`,
    "config.prejoinPageEnabled=false",
    "config.disableDeepLinking=false",
    ...(user.muted ? ["config.startWithAudioMuted=true", "config.startWithVideoMuted=true"] : []),
  ].join("&");
  const url = `https://${domain}/${meeting.roomName}${token ? `?jwt=${encodeURIComponent(token)}` : ""}#${hash}`;
  return { provider: "JITSI", url, domain, roomName: meeting.roomName, jwt: token, displayName: user.name, moderator: user.moderator, embeddable: true };
}

/** "Tue 22 Dec, 4:30 PM" in the school time zone (notification text). */
export function formatSchoolDateTime(d: Date): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: SCHOOL_TIMEZONE, weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true }).format(d);
}

/** "4:30 PM" in the school time zone. */
export function formatSchoolTime(d: Date): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: SCHOOL_TIMEZONE, hour: "numeric", minute: "2-digit", hour12: true }).format(d);
}

export const intEnv = (name: string, fallback: number, min = 0, max = 10000): number => {
  const v = parseInt(process.env[name] ?? "", 10);
  return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
};
