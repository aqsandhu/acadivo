/**
 * A fresh page of the newest messages replaces the list, but must not drop what arrived or was
 * sent while that request was in flight (slow networks: the GET can finish after a send).
 */
export function mergeLatest<T extends { id: string; _tmp?: boolean; createdAt?: string }>(fetched: T[], prev: T[]): T[] {
  const ids = new Set(fetched.map((m) => String(m.id)));
  const newest = fetched.length ? String(fetched[fetched.length - 1]!.createdAt ?? "") : "";
  const extra = prev.filter((m) => !ids.has(String(m.id)) && (m._tmp || String(m.createdAt ?? "") > newest));
  return extra.length ? [...fetched, ...extra] : fetched;
}

/**
 * The send request came back: put the saved message where the optimistic copy was. The socket
 * echo of the same message can arrive first and has already replaced the copy — then keep that
 * one and drop nothing else (the old code filtered the echo out and the message disappeared).
 */
export function replaceOptimistic<T extends { id: string }>(prev: T[], tmpId: string, saved: T): T[] {
  if (prev.some((m) => m.id === saved.id)) return prev.filter((m) => m.id !== tmpId);
  return prev.map((m) => (m.id === tmpId ? saved : m));
}
