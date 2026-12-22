/** Stand-in for next/navigation in live render checks. */
export const nav = { pathname: "/", params: {} as Record<string, string>, search: new URLSearchParams(), pushed: [] as string[] };

export const navigationMock = {
  useRouter: () => ({
    push: (h: string) => nav.pushed.push(h),
    replace: (h: string) => nav.pushed.push(h),
    back: () => undefined,
    forward: () => undefined,
    refresh: () => undefined,
    prefetch: () => undefined,
  }),
  usePathname: () => nav.pathname,
  useSearchParams: () => nav.search,
  useParams: () => nav.params,
  redirect: () => undefined,
  notFound: () => undefined,
};
