import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { ActionTile, TileGrid, wideTail } from "./action-tile";

describe("phone tile grid", () => {
  it("never leaves one tile alone in the last row", () => {
    expect([3, 6, 9].map((n) => wideTail(n))).toEqual([0, 0, 0]);
    expect([2, 5, 8, 11].map((n) => wideTail(n))).toEqual([2, 2, 2, 2]); // last row: two wide tiles
    expect([4, 7, 10].map((n) => wideTail(n))).toEqual([4, 4, 4]); // last two rows: two wide tiles each
  });

  it("gives the last tiles of an 8-tile grid half a row each; fragments count as their tiles", () => {
    const { container } = render(
      <TileGrid>
        {Array.from({ length: 6 }, (_, i) => (
          <ActionTile key={i} area="leaf" icon={<i />} label={`Tile ${i}`} href="/x" />
        ))}
        <>
          <ActionTile area="sky" icon={<i />} label="Advertisements" href="/x" />
          <ActionTile area="sky" icon={<i />} label="Last" href="/x" />
        </>
      </TileGrid>
    );
    const cells = Array.from(container.firstElementChild!.children);
    expect(cells).toHaveLength(8);
    expect(cells.filter((c) => c.className.includes("max-sm:col-span-3"))).toHaveLength(2);
    expect(cells.slice(0, 6).every((c) => c.className.includes("max-sm:col-span-2"))).toBe(true);
    // a very long single word gets smaller letters instead of crossing the edge
    expect(container.querySelector("a:nth-child(1) span.text-\\[11\\.5px\\]")?.textContent).toBe("Advertisements");
  });
});
