import { expect, test } from "@playwright/test";
import { apiLogin, API_URL, IDS, PASSWORD } from "./users.helpers";

/**
 * The van map with REAL map tiles (OpenStreetMap by default): needs the internet, so it runs only
 * with E2E_MAP=1 (.github/workflows/system-check.yml does). A driver starts a trip through the API,
 * the parent opens "School van" in the browser and must see streets, the stops and the van.
 */
test.skip(!process.env.E2E_MAP, "E2E_MAP not set (needs the internet)");
test.skip(({ isMobile }) => isMobile, "runs once: a van has one trip at a time");

test("parent follows the van on a real map", async ({ page }) => {
  const driver = await apiLogin(process.env.E2E_DRIVER_ID || "DRV-LHR001-0001");
  const me = await driver.get("/transport/driver/me");
  if (me.data.activeTrip) await driver.send("POST", `/transport/driver/trips/${me.data.activeTrip.id ?? me.data.activeTrip.tripId}/end`);
  const trip = await driver.send("POST", "/transport/driver/trips", { type: "PICKUP" });
  try {
    await driver.send("POST", `/transport/driver/trips/${trip.data.id}/location`, { lat: 31.5324, lng: 74.3497 });

    const tiles: number[] = [];
    page.on("response", (r) => {
      if (r.request().resourceType() === "image" && !r.url().startsWith(new URL(API_URL).origin) && /\/\d+\/\d+\/\d+(@2x)?\.png/.test(r.url())) tiles.push(r.status());
    });
    const blocked: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "error" && /Content Security Policy/i.test(m.text())) blocked.push(m.text());
    });

    await page.goto("/login");
    await page.getByLabel("Your ID").fill(IDS.parent);
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Log in" }).click();
    await page.waitForURL("**/parent");
    await page.goto("/parent/transport");

    const map = page.locator(".acadivo-map").first();
    await expect(map).toBeVisible();
    await map.scrollIntoViewIfNeeded();
    await expect(map).toHaveClass(/has-tiles/, { timeout: 30_000 });
    // Real pictures, not empty boxes: decoded, 256 px, and several of them.
    await expect
      .poll(() => map.locator("img.leaflet-tile-loaded").evaluateAll((els) => els.filter((e) => (e as HTMLImageElement).naturalWidth >= 256).length), { timeout: 30_000 })
      .toBeGreaterThanOrEqual(4);
    expect(tiles.filter((s) => s === 200).length).toBeGreaterThanOrEqual(4);
    expect(blocked).toEqual([]);
    await expect(map.locator(".acadivo-map-stop").first()).toBeVisible();
    await page.screenshot({ path: "test-results/van-map.png" });
  } finally {
    await driver.send("POST", `/transport/driver/trips/${trip.data.id}/end`);
  }
});
