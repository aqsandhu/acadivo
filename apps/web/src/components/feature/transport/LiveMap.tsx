"use client";
/**
 * OpenStreetMap map (Leaflet, no API key) for transport tracking: vans, stops and an optional
 * travelled track. Leaflet is loaded on demand, so pages without a map never download it.
 * Tiles come from NEXT_PUBLIC_MAP_TILE_URL (default: tile.openstreetmap.org) — the same host
 * the CSP allows in img-src (lib/security/csp.ts).
 *
 * Under the tiles lies a drawn map background in the app's own colours (soft blocks and roads,
 * light and dark). While tiles load, or when they cannot load at all (no internet, blocked host),
 * stops and vans are still shown on it instead of on a grey slab. Colours live in globals.css.
 */
import { useEffect, useRef, useState } from "react";
import type * as Leaflet from "leaflet";
import "leaflet/dist/leaflet.css";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { cn } from "@/lib/utils";

export interface MapStop {
  id: string;
  name: string;
  lat: number;
  lng: number;
  sequence?: number;
  /** The viewer's own stop (parents) or the stop being edited (staff). */
  highlight?: boolean;
}

export interface MapVehicle {
  id: string;
  label: string;
  lat: number;
  lng: number;
}

export interface LiveMapProps {
  stops?: MapStop[];
  vehicles?: MapVehicle[];
  track?: Array<{ lat: number; lng: number }>;
  /** Called with the tapped position (route editor: place a stop). */
  onPick?: (pos: { lat: number; lng: number }) => void;
  /** Keep every marker in view when data changes (default true). */
  autoFit?: boolean;
  className?: string;
  label: string;
}

export const MAP_TILE_URL = process.env.NEXT_PUBLIC_MAP_TILE_URL || "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
/** Lahore — used until there is something to show. */
export const DEFAULT_CENTER: [number, number] = [31.5204, 74.3587];

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);

/** Everything that should be inside the viewport. */
export function boundsPoints(p: Pick<LiveMapProps, "stops" | "vehicles" | "track">): Array<[number, number]> {
  const valid = (lat: number, lng: number) => Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
  return [
    ...(p.vehicles ?? []).filter((v) => valid(v.lat, v.lng)).map((v) => [v.lat, v.lng] as [number, number]),
    ...(p.stops ?? []).filter((s) => valid(s.lat, s.lng) && !(s.lat === 0 && s.lng === 0)).map((s) => [s.lat, s.lng] as [number, number]),
    ...(p.track ?? []).filter((t) => valid(t.lat, t.lng)).map((t) => [t.lat, t.lng] as [number, number]),
  ];
}

export function LiveMap({ stops, vehicles, track, onPick, autoFit = true, className, label }: LiveMapProps) {
  const el = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<Leaflet.Map | null>(null);
  const layerRef = useRef<Leaflet.LayerGroup | null>(null);
  const leafletRef = useRef<typeof Leaflet | null>(null);
  const pickRef = useRef(onPick);
  pickRef.current = onPick;
  const fitted = useRef("");
  const [ready, setReady] = useState(false);
  /** Tiles: still coming, showing, or not reachable (then the drawn background stays and a note says so). */
  const [tiles, setTiles] = useState<"loading" | "ok" | "failed">("loading");
  const { t } = useI18n();

  useEffect(() => {
    let cancelled = false;
    void import("leaflet").then((mod) => {
      const L = ((mod as unknown as { default?: typeof Leaflet }).default ?? mod) as typeof Leaflet;
      if (cancelled || !el.current || mapRef.current) return;
      const map = L.map(el.current, { center: DEFAULT_CENTER, zoom: 12, scrollWheelZoom: false, attributionControl: true });
      const layer = L.tileLayer(MAP_TILE_URL, { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors' });
      let loaded = 0;
      let failed = 0;
      layer.on("tileload", () => {
        loaded++;
        if (!cancelled) setTiles("ok");
      });
      layer.on("tileerror", () => {
        failed++;
        if (!cancelled && loaded === 0 && failed >= 2) setTiles("failed");
      });
      layer.addTo(map);
      map.on("click", (e: Leaflet.LeafletMouseEvent) => pickRef.current?.({ lat: Number(e.latlng.lat.toFixed(6)), lng: Number(e.latlng.lng.toFixed(6)) }));
      layerRef.current = L.layerGroup().addTo(map);
      leafletRef.current = L;
      mapRef.current = map;
      setReady(true);
    });
    return () => {
      cancelled = true;
      const map = mapRef.current as (Leaflet.Map & { _animatingZoom?: boolean }) | null;
      // Leaflet ends a zoom with a 250 ms timer that neither stop() nor remove() clears: on a removed map it
      // throws "_leaflet_pos". The timer does nothing once the map no longer counts as zooming.
      if (map) map._animatingZoom = false;
      map?.remove();
      mapRef.current = null;
      layerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const L = leafletRef.current;
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!ready || !L || !map || !layer) return;
    layer.clearLayers();
    if (track && track.length > 1) L.polyline(track.map((p) => [p.lat, p.lng] as [number, number]), { className: "acadivo-map-track", weight: 4, opacity: 0.85 }).addTo(layer);
    for (const s of stops ?? []) {
      if (!Number.isFinite(s.lat) || !Number.isFinite(s.lng) || (s.lat === 0 && s.lng === 0)) continue;
      const icon = L.divIcon({
        className: "",
        html: `<div class="acadivo-map-stop${s.highlight ? " is-mine" : ""}">${s.sequence ?? ""}</div>`,
        iconSize: [26, 26],
        iconAnchor: [13, 13],
      });
      L.marker([s.lat, s.lng], { icon, title: s.name, keyboard: false }).bindTooltip(escapeHtml(s.name), { direction: "top", offset: [0, -12] }).addTo(layer);
    }
    for (const v of vehicles ?? []) {
      if (!Number.isFinite(v.lat) || !Number.isFinite(v.lng)) continue;
      const icon = L.divIcon({ className: "", html: `<div class="acadivo-map-van"><span>${escapeHtml(v.label)}</span></div>`, iconSize: [36, 36], iconAnchor: [18, 18] });
      L.marker([v.lat, v.lng], { icon, title: v.label, zIndexOffset: 1000, keyboard: false }).addTo(layer);
    }
    if (!autoFit) return;
    const pts = boundsPoints({ stops, vehicles, track });
    // Re-fit when the set of things changes, not on every GPS tick (the user may have zoomed in).
    const signature = `${(stops ?? []).map((s) => s.id).join(",")}|${(vehicles ?? []).map((v) => v.id).join(",")}|${track?.length ? "t" : ""}`;
    if (pts.length > 0 && fitted.current !== signature) {
      fitted.current = signature;
      if (pts.length === 1) map.setView(pts[0]!, 15, { animate: false });
      else map.fitBounds(L.latLngBounds(pts), { padding: [32, 32], maxZoom: 16, animate: false });
    } else if (vehicles?.length === 1 && pts.length > 0) {
      const v = vehicles[0]!;
      if (!map.getBounds().contains([v.lat, v.lng])) map.panTo([v.lat, v.lng]);
    }
  }, [ready, stops, vehicles, track, autoFit]);

  return (
    <div className={cn("acadivo-map relative isolate overflow-hidden rounded-2xl border", tiles === "ok" && "has-tiles", className)}>
      {/* Drawn roads and a river under the tiles: what shows while tiles load or cannot load. */}
      <svg aria-hidden className="acadivo-map-roads pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 400 300" preserveAspectRatio="xMidYMid slice">
        <path className="water" d="M-20 250 C 60 210, 110 280, 190 240 S 330 200, 420 236" />
        <path className="road wide" d="M-10 96 C 70 80, 120 130, 200 118 S 330 60, 410 84" />
        <path className="road wide" d="M150 -10 C 140 70, 190 120, 176 190 S 150 270, 170 310" />
        <path className="road" d="M-10 190 C 60 176, 110 196, 176 190" />
        <path className="road" d="M290 -10 C 300 50, 270 90, 284 150 S 320 250, 300 310" />
        <path className="road" d="M200 118 C 240 150, 262 150, 284 150 S 360 160, 410 150" />
        <path className="road" d="M60 -10 C 70 30, 50 60, 64 88" />
      </svg>
      {/* Leaflet is LTR-only: keep the canvas LTR even on Urdu pages. */}
      <div ref={el} dir="ltr" role="application" aria-label={label} className={cn("relative h-full min-h-[280px] w-full", onPick && "cursor-crosshair")} />
      {tiles === "failed" && (
        <p role="status" className="pointer-events-none absolute inset-x-3 top-3 z-[500] mx-auto w-fit max-w-[calc(100%-1.5rem)] rounded-full border bg-card/95 px-3 py-1.5 text-center text-xs text-muted-foreground shadow-soft">
          {t("data.map.noTiles")}
        </p>
      )}
    </div>
  );
}
