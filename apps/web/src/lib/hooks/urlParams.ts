/**
 * Takes one-time parameters (?new=1, ?pay=1, ?open=…) out of the address once the page has acted on them,
 * so a refresh or pull-to-refresh does not open the same form again. The page itself does not reload.
 */
export function dropUrlParams(...names: string[]): void {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  let changed = false;
  for (const n of names) {
    if (url.searchParams.has(n)) {
      url.searchParams.delete(n);
      changed = true;
    }
  }
  if (changed) window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
}
