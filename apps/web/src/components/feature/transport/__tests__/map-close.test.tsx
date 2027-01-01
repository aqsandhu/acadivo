/** V23: closing a page or form while its map still zooms must not leave Leaflet's zoom timer working on a removed map. */
import { render, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/I18nProvider";

const made = vi.hoisted(() => ({ maps: [] as Array<{ _animatingZoom: boolean; zoomingWhenRemoved?: boolean }> }));
vi.mock("leaflet", () => {
  const layer = () => ({ on: vi.fn(), addTo: vi.fn().mockReturnThis(), clearLayers: vi.fn() });
  const map = () => {
    const m = { _animatingZoom: false, zoomingWhenRemoved: undefined as boolean | undefined, on: vi.fn(), remove: vi.fn(() => void (m.zoomingWhenRemoved = m._animatingZoom)) };
    made.maps.push(m);
    return m;
  };
  const L = { map, tileLayer: layer, layerGroup: layer };
  return { ...L, default: L };
});

import { LiveMap } from "../LiveMap";

describe("LiveMap", () => {
  it("ends a running zoom before the map is removed", async () => {
    const { unmount } = render(
      <I18nProvider initialLocale="en">
        <LiveMap label="Map" />
      </I18nProvider>,
    );
    await waitFor(() => expect(made.maps).toHaveLength(1));
    made.maps[0]!._animatingZoom = true; // the person pressed + and closed the form at once
    unmount();
    expect(made.maps[0]!.zoomingWhenRemoved).toBe(false);
  });
});
