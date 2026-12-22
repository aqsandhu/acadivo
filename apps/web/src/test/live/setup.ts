/** jsdom shims for rendering real pages (live tests only). */
import { vi } from "vitest";

export const nav = { pathname: "/", search: new URLSearchParams(), params: {} as Record<string, string>, pushed: [] as string[] };

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: (u: string) => nav.pushed.push(u), replace: (u: string) => nav.pushed.push(u), back: () => undefined, prefetch: () => undefined, refresh: () => undefined }),
  usePathname: () => nav.pathname,
  useSearchParams: () => nav.search,
  useParams: () => nav.params,
  redirect: (u: string) => {
    nav.pushed.push(u);
  },
  notFound: () => undefined,
}));

class IO {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
}
class RO {
  observe() {}
  unobserve() {}
  disconnect() {}
}
Object.assign(globalThis, { IntersectionObserver: IO, ResizeObserver: RO });
if (!window.matchMedia) {
  window.matchMedia = ((q: string) => ({ matches: false, media: q, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false })) as typeof window.matchMedia;
}
window.scrollTo = (() => undefined) as typeof window.scrollTo;
Element.prototype.scrollIntoView = function () {};
