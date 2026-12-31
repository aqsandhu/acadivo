import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { tabFromUrl, urlWithTab, useUrlTab } from "../useUrlTab";

const TABS = ["live", "drivers", "trips"] as const;
type Tab = (typeof TABS)[number];

afterEach(() => window.history.replaceState(null, "", "/"));

describe("useUrlTab", () => {
  it("reads only tabs the page has", () => {
    expect(tabFromUrl("?tab=drivers", TABS)).toBe("drivers");
    expect(tabFromUrl("?tab=hack", TABS)).toBeNull();
    expect(tabFromUrl("", TABS)).toBeNull();
  });
  it("writes the tab into the address and keeps other parameters", () => {
    expect(urlWithTab("http://x/admin/transport?q=1", "trips", "live")).toBe("/admin/transport?q=1&tab=trips");
    expect(urlWithTab("http://x/admin/transport?tab=trips", "live", "live")).toBe("/admin/transport");
  });
  it("opens the tab named in the address after a reload", () => {
    window.history.replaceState(null, "", "/admin/transport?tab=trips");
    const { result } = renderHook(() => useUrlTab<Tab>("live", TABS));
    expect(result.current[0]).toBe("trips");
  });
  it("remembers a tab change in the address", () => {
    window.history.replaceState(null, "", "/admin/transport");
    const { result } = renderHook(() => useUrlTab<Tab>("live", TABS));
    expect(result.current[0]).toBe("live");
    act(() => result.current[1]("drivers"));
    expect(result.current[0]).toBe("drivers");
    expect(window.location.search).toBe("?tab=drivers");
    act(() => result.current[1]("live"));
    expect(window.location.search).toBe("");
  });
});
