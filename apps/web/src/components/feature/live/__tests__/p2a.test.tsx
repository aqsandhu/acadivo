import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { I18nProvider } from "@/lib/i18n/I18nProvider";
import { ToastProvider } from "@/components/ui/toaster";
import { clearApiCache } from "@/lib/api/hooks";
import { buildCsp, jitsiOrigin, permissionsPolicy } from "@/lib/security/csp";
import { fail, ok, routeFetch } from "@/test/fetchRouter";

const auth = { user: { id: "t1", role: "TEACHER", firstName: "T", lastName: "One", uniqueId: "TCH-X-1" } as Record<string, unknown> };
vi.mock("@/lib/auth/AuthProvider", () => ({ useAuth: () => auth }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/here",
  useSearchParams: () => new URLSearchParams(),
}));

import { LiveClassBoard, MeetingRoom } from "../LiveParts";
import { ParentMeetings, TeacherMeetings } from "../../ptm/PtmParts";

const wrap = (ui: React.ReactElement, locale: "en" | "ur" = "en") =>
  render(
    <I18nProvider initialLocale={locale}>
      <ToastProvider>{ui}</ToastProvider>
    </I18nProvider>
  );

const inMin = (m: number) => new Date(Date.now() + m * 60000).toISOString();
const LC = (over: Record<string, unknown> = {}) => ({
  id: "lc1",
  title: "Fractions live",
  description: "Bring notebook",
  startAt: inMin(-5),
  endAt: inMin(35),
  provider: "JITSI",
  status: "LIVE",
  teacherId: "t1",
  classId: "c1",
  sectionId: "s1",
  subjectId: "m1",
  teacher: { id: "t1", name: "Maryam Khan" },
  class: { id: "c1", name: "Class 5" },
  section: { id: "s1", name: "A" },
  subject: { id: "m1", name: "Mathematics" },
  ...over,
});

beforeEach(() => {
  clearApiCache();
  auth.user = { id: "t1", role: "TEACHER", firstName: "T", lastName: "One", uniqueId: "TCH-X-1" };
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("security headers for embedded Jitsi", () => {
  it("allows frames, camera and microphone only for the Jitsi origin", () => {
    expect(jitsiOrigin()).toBe("https://meet.jit.si");
    expect(jitsiOrigin("video.school.pk")).toBe("https://video.school.pk");
    expect(jitsiOrigin("javascript:alert(1)")).toBe("https://meet.jit.si");
    const csp = buildCsp({ nonce: "n", apiUrl: "/api/v1" });
    expect(csp).toContain("frame-src https://meet.jit.si;");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(permissionsPolicy()).toBe('geolocation=(self), microphone=("https://meet.jit.si"), camera=("https://meet.jit.si"), display-capture=("https://meet.jit.si"), payment=(), usb=(), interest-cohort=()');
  });
});

describe("Online classes", () => {
  it("shows the plan upsell when the school lacks the feature (402)", async () => {
    routeFetch({ "GET /live-classes": fail(402, "FEATURE_NOT_IN_PLAN", "This feature needs a paid Acadivo plan") });
    wrap(<LiveClassBoard />);
    expect(await screen.findByTestId("live-upsell")).toBeInTheDocument();
    expect(screen.getByText(/online classes are a premium feature/i)).toBeInTheDocument();
  });

  it("teacher starts a live class: the Jitsi room opens embedded", async () => {
    const { calls } = routeFetch({
      "GET /live-classes": ok([LC()], { page: 1, limit: 20, total: 1, totalPages: 1 }),
      "POST /live-classes/lc1/join": ok({ provider: "JITSI", url: "https://meet.jit.si/AcadivoRoom#config.prejoinPageEnabled=false", embeddable: true, displayName: "T One", moderator: true }),
    });
    wrap(<LiveClassBoard />);
    expect(await screen.findByText("Fractions live")).toBeInTheDocument();
    expect(screen.getByText("Live now")).toBeInTheDocument();
    // the owner teacher can take attendance (before the room covers the page)
    expect(screen.getByRole("button", { name: /attendance/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /start class/i }));
    const frame = await screen.findByTestId("jitsi-frame");
    expect(frame).toHaveAttribute("src", "https://meet.jit.si/AcadivoRoom#config.prejoinPageEnabled=false");
    expect(frame.getAttribute("allow")).toContain("camera");
    expect(calls.some((c) => c.method === "POST" && c.path === "/live-classes/lc1/join")).toBe(true);
  });

  it("external links are never embedded and unsafe links are not rendered", async () => {
    const onClose = vi.fn();
    const { rerender } = wrap(<MeetingRoom join={{ provider: "EXTERNAL", url: "https://meet.google.com/abc-defg-hij", embeddable: false }} title="X" onClose={onClose} />);
    expect(screen.queryByTestId("jitsi-frame")).toBeNull();
    expect((await screen.findAllByRole("link"))[0]).toHaveAttribute("href", "https://meet.google.com/abc-defg-hij");
    rerender(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <MeetingRoom join={{ provider: "JITSI", url: "javascript:alert(1)", embeddable: true }} title="X" onClose={onClose} />
        </ToastProvider>
      </I18nProvider>
    );
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(screen.queryByTestId("jitsi-frame")).toBeNull();
    expect(screen.queryAllByRole("link")).toHaveLength(0);
  });

  it("a student sees own attendance and the Urdu labels", async () => {
    auth.user = { id: "st1", role: "STUDENT", firstName: "S", lastName: "One", uniqueId: "STD-X-1" };
    routeFetch({ "GET /live-classes": ok([LC({ status: "ENDED", myAttendance: [{ studentId: "st1", status: "LATE" }], recordingUrl: "https://drive.google.com/x" })]) });
    wrap(<LiveClassBoard />, "ur");
    expect(await screen.findByText(/دیر سے/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /ریکارڈنگ/ })).toHaveAttribute("href", "https://drive.google.com/x");
    expect(screen.queryByRole("button", { name: /شامل ہوں/ })).toBeNull();
  });
});

describe("Parent-teacher meetings", () => {
  it("parent picks a teacher, a time and books it", async () => {
    auth.user = { id: "p1", role: "PARENT", firstName: "P", lastName: "One", uniqueId: "PRT-X-1" };
    const { calls } = routeFetch({
      "GET /ptm/events": ok([]),
      "GET /ptm/teachers": ok([{ teacherId: "t1", name: "Tariq Khan", isClassTeacher: true, subjects: [{ id: "e", name: "English" }], openSlots: 2, activeBooking: null }]),
      "GET /ptm/slots": ok([
        { id: "sl1", teacherId: "t1", startAt: inMin(3000), endAt: inMin(3010), mode: "IN_PERSON", durationMinutes: 10, status: "OPEN", booked: false },
        { id: "sl2", teacherId: "t1", startAt: inMin(3015), endAt: inMin(3025), mode: "ONLINE", durationMinutes: 10, status: "OPEN", booked: false },
      ]),
      "POST /ptm/bookings": ok({ id: "b1", status: "BOOKED" }),
    });
    wrap(<ParentMeetings studentId="s1" />);
    expect(await screen.findByText("Tariq Khan")).toBeInTheDocument();
    expect(screen.getByText(/class teacher · english/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /pick a time/i }));
    const radios = await screen.findAllByRole("radio");
    fireEvent.click(radios[1]!);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Reading progress" } });
    fireEvent.click(screen.getByRole("button", { name: /book this time/i }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.path === "/ptm/bookings")).toBe(true));
    const post = calls.find((c) => c.method === "POST" && c.path === "/ptm/bookings")!;
    expect(post.body).toEqual({ slotId: "sl2", studentId: "s1", agenda: "Reading progress" });
    expect(calls.find((c) => c.path === "/ptm/slots")!.query.get("teacherId")).toBe("t1");
  });

  it("teacher agenda shows the parent, child and topic", async () => {
    routeFetch({
      "GET /ptm/bookings": ok([{ id: "b1", status: "BOOKED", startAt: inMin(600), endAt: inMin(615), mode: "IN_PERSON", location: "Room 5", teacherName: "Tariq", parentName: "Khalid Khan", studentName: "Sara Khan", studentClass: "Class 5 A", agenda: "Reading progress", parentPhone: "03001234567" }]),
    });
    wrap(<TeacherMeetings />);
    expect(await screen.findByText(/about sara khan/i)).toBeInTheDocument();
    expect(screen.getByText(/parent: khalid khan/i)).toBeInTheDocument();
    expect(screen.getByText("Reading progress")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /cancel meeting/i })).toBeInTheDocument();
  });
});
