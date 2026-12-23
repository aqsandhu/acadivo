// ═══════════════════════════════════════════════
// Transport geo helpers: distance + ETA.
// The ETA is a simple distance / speed estimate. It sits behind `EtaProvider` so a
// routing API (OSRM, Google Directions, …) can replace it later without touching callers.
// ═══════════════════════════════════════════════

export interface LatLng {
  lat: number;
  lng: number;
}

export interface EtaEstimate {
  /** Estimated road distance in metres. */
  distanceMeters: number;
  etaSeconds: number;
}

export interface EtaProvider {
  estimate(from: LatLng, to: LatLng, ctx: { speedMps?: number | null }): EtaEstimate | Promise<EtaEstimate>;
}

const EARTH_RADIUS_M = 6371000;
const rad = (deg: number) => (deg * Math.PI) / 180;

/** Great-circle distance in metres. */
export function haversineMeters(a: LatLng, b: LatLng): number {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** City streets are not straight lines: road distance ≈ 1.3 × straight distance. */
export const ROAD_FACTOR = 1.3;
/** A school van in city traffic: ~25 km/h when the device reports no usable speed. */
export const DEFAULT_SPEED_MPS = 7;
/** Never assume slower than ~15 km/h or faster than ~60 km/h (a van standing at a stop is not "hours away"). */
export const MIN_SPEED_MPS = 4;
export const MAX_SPEED_MPS = 17;

export const simpleEtaProvider: EtaProvider = {
  estimate(from, to, ctx) {
    const distanceMeters = Math.round(haversineMeters(from, to) * ROAD_FACTOR);
    const reported = typeof ctx.speedMps === "number" && Number.isFinite(ctx.speedMps) && ctx.speedMps > 1 ? ctx.speedMps : DEFAULT_SPEED_MPS;
    const speed = Math.min(MAX_SPEED_MPS, Math.max(MIN_SPEED_MPS, reported));
    return { distanceMeters, etaSeconds: Math.round(distanceMeters / speed) };
  },
};

let provider: EtaProvider = simpleEtaProvider;

/** Swap the ETA engine (e.g. a routing API). Pass nothing to restore the default. */
export function setEtaProvider(p?: EtaProvider): void {
  provider = p ?? simpleEtaProvider;
}

export async function estimateEta(from: LatLng, to: LatLng, speedMps?: number | null): Promise<EtaEstimate> {
  try {
    return await provider.estimate(from, to, { speedMps });
  } catch {
    return simpleEtaProvider.estimate(from, to, { speedMps }) as EtaEstimate;
  }
}
