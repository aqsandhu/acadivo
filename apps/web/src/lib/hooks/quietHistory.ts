/**
 * "Quiet" steps back in the browser history.
 *
 * Dialogs and the phone menu each add one step to the history, so the phone's back button closes
 * them instead of leaving the page. When they are closed by hand, that step is walked back with
 * history.back(). The framework's router hears every "back" as a navigation of its own and, while
 * another page is still loading, drops that page for it: a menu link tapped right after closing a
 * dialog or the menu (slow phone, slow network) left the person on the old page.
 *
 * A quiet step is one we asked for ourselves between two steps of the same page: only the parts
 * that subscribed here hear of it; the router does not. For that, the filter below has to be the
 * first popstate listener on the window, so this module is imported by the root Providers (it is
 * evaluated before the router adds its listener in an effect).
 */
type Listener = (e: PopStateEvent) => void;

const listeners = new Set<Listener>();
/** When we last asked for a quiet step (0: not waiting for one). */
let askedAt = 0;
/** A step we asked for arrives within milliseconds; after this long the next "back" is the person's own. */
const ANSWER_WITHIN_MS = 4000;
let installed = false;

function filter(e: PopStateEvent) {
  const quiet = askedAt > 0 && performance.now() - askedAt < ANSWER_WITHIN_MS;
  askedAt = 0;
  if (!quiet) return;
  e.stopImmediatePropagation();
  for (const l of [...listeners]) l(e);
}

/** Idempotent; called at import in the browser. */
export function installQuietHistory() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("popstate", filter, true);
}
installQuietHistory();

/** Walk one step back without the router noticing. Only between two steps of the same page. */
export function stepBackQuietly() {
  installQuietHistory();
  askedAt = performance.now();
  window.history.back();
}

/** Hear the popstate of quiet steps (ordinary ones still arrive through window "popstate"). */
export function onQuietStep(listener: Listener): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
