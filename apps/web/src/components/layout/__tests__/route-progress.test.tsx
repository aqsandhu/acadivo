/** Which clicks count as "going to another page of the app" (progress line, offline guard). */
import { describe, expect, it } from "vitest";
import { linkTarget } from "../RouteProgress";

const here = { origin: "http://localhost", pathname: "/teacher", search: "", href: "http://localhost/teacher" };
const click = (html: string, over: Partial<MouseEvent> = {}) => {
  document.body.innerHTML = html;
  const target = document.querySelector("[data-hit]") ?? document.querySelector("a")!;
  return linkTarget({ button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, target, ...over } as never, here);
};

describe("linkTarget", () => {
  it("finds the page a link opens, also from an icon inside it", () => {
    expect(click('<a href="/teacher/homework?new=1"><span data-hit>Give homework</span></a>')).toBe("/teacher/homework?new=1");
  });
  it("ignores the page we are on, other sites, new tabs, downloads and plain buttons", () => {
    expect(click('<a href="/teacher">Home</a>')).toBeNull();
    expect(click('<a href="/teacher#top">Top</a>')).toBeNull();
    expect(click('<a href="https://example.org/x">Out</a>')).toBeNull();
    expect(click('<a href="/teacher/marks" target="_blank">New tab</a>')).toBeNull();
    expect(click('<a href="/files/report.pdf" download>PDF</a>')).toBeNull();
    expect(click('<button data-hit>Save</button>')).toBeNull();
    expect(click('<a href="tel:+923001234567">Call</a>')).toBeNull();
  });
  it("leaves Ctrl / middle clicks to the browser", () => {
    expect(click('<a href="/teacher/marks">Marks</a>', { ctrlKey: true })).toBeNull();
    expect(click('<a href="/teacher/marks">Marks</a>', { button: 1 })).toBeNull();
  });
});
