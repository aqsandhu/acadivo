/** Notification sound preference + a tiny chime made with Web Audio (no audio file to download). */
export const SOUND_KEY = "acadivo.sound";

export function soundEnabled(): boolean {
  try {
    return window.localStorage.getItem(SOUND_KEY) !== "off";
  } catch {
    return true;
  }
}

export function setSoundEnabled(on: boolean) {
  try {
    window.localStorage.setItem(SOUND_KEY, on ? "on" : "off");
  } catch {
    /* ignore */
  }
}

/** Notification categories that can be muted one by one (match the API's NotificationCategory). */
export const SOUND_CATEGORIES = ["ATTENDANCE", "HOMEWORK", "RESULT", "FEE", "MESSAGE", "ANNOUNCEMENT", "EVENT", "SYSTEM"] as const;
export type SoundCategory = (typeof SOUND_CATEGORIES)[number];
const CATEGORY_KEY = "acadivo.sound.categories";

/** Same mapping as the API (notification.service TYPE_TO_CATEGORY). */
export function categoryForType(type: unknown): SoundCategory {
  switch (String(type ?? "")) {
    case "ATTENDANCE_ALERT":
      return "ATTENDANCE";
    case "HOMEWORK":
      return "HOMEWORK";
    case "RESULT":
    case "REPORT_READY":
      return "RESULT";
    case "FEE_DUE":
      return "FEE";
    case "MESSAGE":
      return "MESSAGE";
    case "ANNOUNCEMENT":
      return "ANNOUNCEMENT";
    case "TIMETABLE_CHANGE":
      return "EVENT";
    default:
      return "SYSTEM";
  }
}

/** Categories the user muted on this device (synced from the server on login). */
export function mutedCategories(): Set<string> {
  try {
    const raw = window.localStorage.getItem(CATEGORY_KEY);
    const obj = raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
    return new Set(Object.entries(obj).filter(([, on]) => on === false).map(([k]) => k));
  } catch {
    return new Set();
  }
}

export function setCategorySounds(map: Record<string, boolean>) {
  try {
    const raw = window.localStorage.getItem(CATEGORY_KEY);
    const prev = raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
    window.localStorage.setItem(CATEGORY_KEY, JSON.stringify({ ...prev, ...map }));
  } catch {
    /* ignore */
  }
}

let ctx: AudioContext | null = null;

/** Play the chime unless sound is off, or off for this notification's type. */
export function playChime(type?: unknown) {
  if (typeof window === "undefined" || !soundEnabled()) return;
  if (type !== undefined && mutedCategories().has(categoryForType(type))) return;
  try {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    ctx = ctx ?? new AC();
    const now = ctx.currentTime;
    [880, 1318.5].forEach((freq, i) => {
      const osc = ctx!.createOscillator();
      const gain = ctx!.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, now + i * 0.12);
      gain.gain.exponentialRampToValueAtTime(0.12, now + i * 0.12 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.12 + 0.35);
      osc.connect(gain).connect(ctx!.destination);
      osc.start(now + i * 0.12);
      osc.stop(now + i * 0.12 + 0.4);
    });
  } catch {
    /* audio blocked until the user interacts — fine */
  }
}
