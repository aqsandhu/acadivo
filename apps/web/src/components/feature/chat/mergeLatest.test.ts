import { describe, expect, it } from "vitest";
import { mergeLatest, replaceOptimistic } from "./mergeLatest";

describe("mergeLatest", () => {
  const a = { id: "1", createdAt: "2026-12-23T10:00:00.000Z" };
  const b = { id: "2", createdAt: "2026-12-23T10:01:00.000Z" };
  it("keeps a message sent while the first page was loading", () => {
    const tmp = { id: "tmp-1", createdAt: "2026-12-23T10:05:00.000Z", _tmp: true };
    expect(mergeLatest([a, b], [tmp])).toEqual([a, b, tmp]);
  });
  it("keeps a newer saved message that the fetched page does not have yet", () => {
    const saved = { id: "3", createdAt: "2026-12-23T10:06:00.000Z" };
    expect(mergeLatest([a, b], [a, saved])).toEqual([a, b, saved]);
  });
  it("replaces the list when nothing newer is pending", () => {
    expect(mergeLatest([a, b], [{ id: "old", createdAt: "2026-12-01T00:00:00.000Z" }])).toEqual([a, b]);
  });
});

describe("replaceOptimistic", () => {
  const a = { id: "1" };
  const tmp = { id: "tmp-1" };
  const saved = { id: "2" };
  it("swaps the optimistic copy for the saved message", () => {
    expect(replaceOptimistic([a, tmp], "tmp-1", saved)).toEqual([a, saved]);
  });
  it("keeps the message when the socket echo already replaced the copy", () => {
    // echo arrived first: the list holds the saved message and no temp copy
    expect(replaceOptimistic([a, saved], "tmp-1", saved)).toEqual([a, saved]);
  });
  it("drops a leftover copy when the saved message is already listed", () => {
    expect(replaceOptimistic([a, saved, tmp], "tmp-1", saved)).toEqual([a, saved]);
  });
});
