"use client";

/**
 * Home map: Leaflet camera + MapLibre overlays on the same container.
 *
 * Debug map:
 *   Basemap / PMTiles     → src/lib/basemap.ts
 *   Place dots / clusters → src/lib/glHomePlaces.ts
 *   GPS blue pin          → src/lib/glUserPin.ts
 *   Dev route-net         → src/lib/allRouteLines.ts + glAllRouteLines.ts
 *   Traffic overlay       → src/lib/roadSpeed.ts
 *   Route-detail line     → RouteLayer in RouteMap.tsx
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import L from "leaflet";
import { CircleMarker, MapContainer, useMap } from "react-leaflet";
import { BrightBasemap, getIaMaplibreMap, registerIaGlStyleEnsure } from "@/lib/basemap";
import { HANG_HAU, haversine, type LatLng } from "@/lib/geo";
import {
  collectStationRouteJobs,
  resolveStationRouteLine,
  stationRouteColor,
} from "@/lib/allRouteLines";
import {
  clearIaAllRouteLines,
  ensureIaAllRouteLinesForMap,
  patchIaAllRouteLines,
  setIaAllRouteLines,
  type IaAllRoutesOpacity,
  type IaDevRouteLine,
} from "@/lib/glAllRouteLines";
import {
  clearIaHomePlaces,
  ensureIaHomePlacesForMap,
  setIaHomePlaces,
} from "@/lib/glHomePlaces";
import {
  clearIaUserPin,
  ensureIaUserPinForMap,
  setIaUserPin,
} from "@/lib/glUserPin";
import {
  cachedCongestionHk,
  loadCongestionArea,
  loadCongestionHk,
  refreshCongestionSpeeds,
  type CongestionSegment,
} from "@/lib/roadSpeed";
import { cachedTomTomFlow, subscribeTomTomFlow, type TomTomFlowPaint } from "@/lib/tomtomFlow";
import type { Lang, NearbyPlace } from "@/lib/types";
import { IconFlow, IconLocate, IconLock, IconPinpoint, IconRouteNet, IconSignal, IconTraffic } from "./Icons";
import { IncidentToast } from "./IncidentToast";
import type { DevPinMode } from "@/lib/devMode";
import { flyVisible, setViewVisibleCenter, visibleCenterLatLng } from "@/lib/mapCamera";
import {
  getAutomatedCameraBusy,
  primeAutomatedCameraBusy,
  subscribeAutomatedCameraBusy,
} from "@/lib/mapCameraBusy";
import { clampToServiceBounds, MAP_MAX_BOUNDS } from "@/lib/mapBounds";
import { applyPackFillMinZoom } from "@/lib/mapBoundsLeaflet";
import { useApp } from "./Providers";
import { RouteLayer, type RouteOverlay } from "./RouteMap";
import { MapNavHandoff } from "./MapNavHandoff";
import "leaflet/dist/leaflet.css";

function subscribeCamBusy(onChange: () => void) {
  return subscribeAutomatedCameraBusy(() => onChange());
}

const START_ZOOM = 16;
const DETAIL_ZOOM = 15;

/** Dynamic pack fill minZoom on load / resize / invalidateSize. Fallback prop = 11. */
function PackFillMinZoom() {
  const map = useMap();
  useEffect(() => {
    const apply = () => applyPackFillMinZoom(map);
    apply();
    map.on("load", apply);
    map.on("resize", apply);
    const el = map.getContainer();
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    return () => {
      map.off("load", apply);
      map.off("resize", apply);
      ro.disconnect();
    };
  }, [map]);
  return null;
}


/** How often live speeds are refetched after the first paint (ms). */
const CONGESTION_TTL_MS = 60 * 1000;

function ratioBucket(ratio: number): { color: string; band: "free" | "moderate" | "heavy" | "congested" } {
  if (ratio > 0.75) return { color: "#22c55e", band: "free" };
  if (ratio > 0.5) return { color: "#eab308", band: "moderate" };
  if (ratio > 0.3) return { color: "#f97316", band: "heavy" };
  return { color: "#ef4444", band: "congested" };
}

type CongestionCanvas = L.Layer & { setSegments: (segments: CongestionSegment[]) => void };

function createCongestionCanvas(): CongestionCanvas {
  const layer = new (L.Layer.extend({
    initialize(this: { _segments: CongestionSegment[] }) {
      this._segments = [];
    },
    onAdd(this: {
      _map: L.Map;
      _canvas: HTMLCanvasElement;
      _segments: CongestionSegment[];
      _onView: () => void;
      _redraw: () => void;
    }, map: L.Map) {
      this._map = map;
      this._canvas = L.DomUtil.create("canvas", "congestion-layer");
      this._canvas.style.pointerEvents = "none";
      map.getPanes().overlayPane.appendChild(this._canvas);
      this._onView = () => this._redraw();
      map.on("move zoom resize", this._onView);
      this._redraw();
    },
    onRemove(this: { _map: L.Map; _canvas?: HTMLCanvasElement; _onView?: () => void }, map: L.Map) {
      if (this._onView) map.off("move zoom resize", this._onView);
      this._canvas?.remove();
      this._canvas = undefined;
    },
    setSegments(this: { _segments: CongestionSegment[]; _redraw?: () => void }, segments: CongestionSegment[]) {
      this._segments = segments;
      const counts = { free: 0, moderate: 0, heavy: 0, congested: 0, estimated: 0, interpolated: 0 };
      for (const seg of segments) {
        const interp = seg.interpolated === true;
        const bucket = interp || !seg.estimated ? ratioBucket(seg.limit > 0 ? seg.kmh / seg.limit : 0) : null;
        if (bucket) counts[bucket.band] += 1;
        else counts.estimated += 1;
        if (interp) counts.interpolated += 1;
      }
      console.log(
        `[dev] Congestion overlay: ${segments.length} segments | Free-flow: ${counts.free} | Moderate: ${counts.moderate} | Heavy: ${counts.heavy} | Congested: ${counts.congested} | Estimated: ${counts.estimated} | Interpolated: ${counts.interpolated}`,
      );
      this._redraw?.();
    },
    _redraw(this: { _map?: L.Map; _canvas?: HTMLCanvasElement; _segments: CongestionSegment[] }) {
      const map = this._map;
      const canvas = this._canvas;
      if (!map || !canvas) return;
      const size = map.getSize();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(size.x * dpr);
      canvas.height = Math.round(size.y * dpr);
      canvas.style.width = `${size.x}px`;
      canvas.style.height = `${size.y}px`;
      const topLeft = map.containerPointToLayerPoint(L.point(0, 0));
      L.DomUtil.setPosition(canvas, topLeft);
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, size.x, size.y);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      const bounds = map.getBounds().pad(0.2);
      for (const seg of this._segments) {
        let visible = false;
        for (const p of seg.pts) {
          if (bounds.contains([p.lat, p.lng])) {
            visible = true;
            break;
          }
        }
        if (!visible) continue;
        const interp = seg.interpolated === true;
        const bucket = interp || !seg.estimated ? ratioBucket(seg.limit > 0 ? seg.kmh / seg.limit : 0) : null;
        ctx.beginPath();
        ctx.strokeStyle = bucket ? bucket.color : "#9ca3af";
        ctx.globalAlpha = interp ? 0.7 : bucket ? 0.85 : 0.5;
        ctx.lineWidth = 4;
        for (let i = 0; i < seg.pts.length; i++) {
          const p = seg.pts[i];
          if (!p) continue;
          const pt = map.latLngToContainerPoint([p.lat, p.lng]);
          if (i === 0) ctx.moveTo(pt.x, pt.y);
          else ctx.lineTo(pt.x, pt.y);
        }
        ctx.stroke();
      }
    },
  }))() as CongestionCanvas;
  return layer;
}

function CongestionFx({ on, onBusy }: { on: boolean; onBusy: (busy: boolean) => void }) {
  const map = useMap();
  useEffect(() => {
    if (!on) {
      onBusy(false);
      return;
    }
    const overlay = createCongestionCanvas();
    overlay.addTo(map);
    let cancelled = false;
    const apply = (segments: CongestionSegment[]) => {
      if (cancelled || !segments.length) return;
      overlay.setSegments(segments);
    };
    const ready = cachedCongestionHk();
    if (ready?.length) apply(ready);
    const boundsBox = () => {
      const b = map.getBounds().pad(0.15);
      return { west: b.getWest(), south: b.getSouth(), east: b.getEast(), north: b.getNorth() };
    };
    onBusy(true);
    void (async () => {
      try {
        const view = await loadCongestionArea(boundsBox(), true);
        apply(view);
        const full = await loadCongestionHk(false);
        apply(full.length ? full : view);
      } finally {
        if (!cancelled) onBusy(false);
      }
    })();
    const timer = window.setInterval(() => {
      void refreshCongestionSpeeds().then(apply);
    }, CONGESTION_TTL_MS);
    return () => {
      cancelled = true;
      onBusy(false);
      window.clearInterval(timer);
      overlay.remove();
    };
  }, [map, on, onBusy]);
  return null;
}

function tomtomStroke(seg: TomTomFlowPaint): { color: string; alpha: number } {
  const cur = seg.currentSpeed;
  const free = seg.freeFlowSpeed;
  if (cur == null || !(cur > 0)) return { color: "#9ca3af", alpha: 0.5 };
  const ratio = free != null && free > 0 ? cur / free : cur / 50;
  return { color: ratioBucket(ratio).color, alpha: 0.9 };
}

type TomTomCanvas = L.Layer & { setSegments: (segments: TomTomFlowPaint[]) => void };

function createTomTomFlowCanvas(): TomTomCanvas {
  const layer = new (L.Layer.extend({
    initialize(this: { _segments: TomTomFlowPaint[] }) {
      this._segments = [];
    },
    onAdd(this: {
      _map: L.Map;
      _canvas: HTMLCanvasElement;
      _segments: TomTomFlowPaint[];
      _onView: () => void;
      _redraw: () => void;
    }, map: L.Map) {
      this._map = map;
      this._canvas = L.DomUtil.create("canvas", "tomtom-flow-layer");
      this._canvas.style.pointerEvents = "none";
      map.getPanes().overlayPane.appendChild(this._canvas);
      this._onView = () => this._redraw();
      map.on("move zoom resize", this._onView);
      this._redraw();
    },
    onRemove(this: { _map: L.Map; _canvas?: HTMLCanvasElement; _onView?: () => void }, map: L.Map) {
      if (this._onView) map.off("move zoom resize", this._onView);
      this._canvas?.remove();
      this._canvas = undefined;
    },
    setSegments(this: { _segments: TomTomFlowPaint[]; _redraw?: () => void }, segments: TomTomFlowPaint[]) {
      this._segments = segments;
      this._redraw?.();
    },
    _redraw(this: { _map?: L.Map; _canvas?: HTMLCanvasElement; _segments: TomTomFlowPaint[] }) {
      const map = this._map;
      const canvas = this._canvas;
      if (!map || !canvas) return;
      const size = map.getSize();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(size.x * dpr);
      canvas.height = Math.round(size.y * dpr);
      canvas.style.width = `${size.x}px`;
      canvas.style.height = `${size.y}px`;
      const topLeft = map.containerPointToLayerPoint(L.point(0, 0));
      L.DomUtil.setPosition(canvas, topLeft);
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, size.x, size.y);
      if (!this._segments.length) return;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      const bounds = map.getBounds().pad(0.2);
      for (const seg of this._segments) {
        if (seg.pts.length < 2) continue;
        let visible = false;
        for (const p of seg.pts) {
          if (bounds.contains([p.lat, p.lng])) {
            visible = true;
            break;
          }
        }
        if (!visible) continue;
        const stroke = tomtomStroke(seg);
        ctx.beginPath();
        ctx.strokeStyle = stroke.color;
        ctx.globalAlpha = stroke.alpha;
        ctx.lineWidth = 5;
        for (let i = 0; i < seg.pts.length; i++) {
          const p = seg.pts[i];
          if (!p) continue;
          const pt = map.latLngToContainerPoint([p.lat, p.lng]);
          if (i === 0) ctx.moveTo(pt.x, pt.y);
          else ctx.lineTo(pt.x, pt.y);
        }
        ctx.stroke();
      }
    },
  }))() as TomTomCanvas;
  return layer;
}

/** Dev-only: paint last-good TomTom fragments. No fetch. */
function TomTomFlowFx({ on }: { on: boolean }) {
  const map = useMap();
  useEffect(() => {
    if (!on) return;
    const overlay = createTomTomFlowCanvas();
    overlay.addTo(map);
    overlay.setSegments(cachedTomTomFlow());
    const unsub = subscribeTomTomFlow(() => overlay.setSegments(cachedTomTomFlow()));
    return () => {
      unsub();
      overlay.remove();
    };
  }, [map, on]);
  return null;
}

/** Develop-mode cycle: off | on (full opacity) | dim (~20% opacity). */
type AllRoutesMode = "off" | "on" | "dim";

function allRoutesOpacity(mode: "on" | "dim"): IaAllRoutesOpacity {
  return mode === "dim" ? 0.2 : 1;
}

const STATION_ROUTE_ADD_DELAY_MS = 80;

/**
 * Lazy per-visible-station route lines (detail-page shapes/colors).
 * Mounted only while mode is on/dim — no fetch until first press; Off unmount tears down.
 * Load furthest→closest; shared shapeFileName drawn once; hover promotes that place’s keys.
 */
function AllRoutesFx({
  mode,
  places,
  origin,
  hoverPlaceId,
  onBusy,
}: {
  mode: "on" | "dim";
  places: NearbyPlace[];
  origin: LatLng;
  hoverPlaceId: string | null;
  onBusy: (busy: boolean) => void;
}) {
  const map = useMap();
  const { db } = useApp();
  useIaGlPoll(map, ensureIaAllRouteLinesForMap, clearIaAllRouteLines);

  const routesRef = useRef<IaDevRouteLine[]>([]);
  const stackRef = useRef<string[]>([]);
  const placeKeysRef = useRef<Map<string, string[]>>(new Map());
  const opacity = allRoutesOpacity(mode);
  const opacityRef = useRef(opacity);
  opacityRef.current = opacity;
  const hoverRef = useRef(hoverPlaceId);
  hoverRef.current = hoverPlaceId;
  const placesKey = useMemo(
    () =>
      places
        .map((p) => p.id)
        .sort()
        .join("|"),
    [places],
  );

  const publish = useCallback(() => {
    const hid = hoverRef.current;
    const hoverKeys = hid ? (placeKeysRef.current.get(hid) ?? []) : [];
    setIaAllRouteLines(map, {
      routes: routesRef.current,
      stackOrder: stackRef.current,
      opacity: opacityRef.current,
      hoverKeys,
    });
  }, [map]);

  useEffect(() => {
    const hid = hoverPlaceId;
    const hoverKeys = hid ? (placeKeysRef.current.get(hid) ?? []) : [];
    patchIaAllRouteLines(map, { opacity, hoverKeys });
  }, [map, hoverPlaceId, opacity]);

  useEffect(() => {
    let cancelled = false;

    if (!db) {
      onBusy(false);
      return () => {
        cancelled = true;
        onBusy(false);
      };
    }

    const jobs = collectStationRouteJobs(places, db, origin);
    const placeKeys = new Map<string, string[]>();
    for (const job of jobs) {
      for (const pid of job.placeIds) {
        const list = placeKeys.get(pid) ?? [];
        if (!list.includes(job.key)) list.push(job.key);
        placeKeys.set(pid, list);
      }
    }
    placeKeysRef.current = placeKeys;

    const wanted = new Set(jobs.map((j) => j.key));
    routesRef.current = routesRef.current.filter((r) => wanted.has(r.key));
    const already = new Set(routesRef.current.map((r) => r.key));
    // Proximity stack for keys already drawn (furthest first).
    stackRef.current = jobs.map((j) => j.key).filter((k) => already.has(k));
    publish();

    const toLoad = jobs.filter((j) => !already.has(j.key));
    if (toLoad.length === 0) {
      onBusy(false);
      return () => {
        cancelled = true;
        onBusy(false);
      };
    }

    onBusy(true);
    void (async () => {
      try {
        for (let i = 0; i < 100 && !getIaMaplibreMap(map); i++) {
          if (cancelled) return;
          await new Promise<void>((resolve) => {
            window.setTimeout(resolve, 50);
          });
        }
        if (cancelled || !getIaMaplibreMap(map)) return;

        for (const job of toLoad) {
          if (cancelled) return;
          const points = await resolveStationRouteLine(job);
          if (cancelled) return;
          if (points.length < 2) continue;
          if (routesRef.current.some((r) => r.key === job.key)) continue;

          routesRef.current = [
            ...routesRef.current,
            {
              key: job.key,
              points,
              color: stationRouteColor(job),
              water: job.water,
            },
          ];
          stackRef.current = [...stackRef.current, job.key];
          publish();
          await new Promise<void>((resolve) => {
            window.setTimeout(resolve, STATION_ROUTE_ADD_DELAY_MS);
          });
        }
      } finally {
        if (!cancelled) onBusy(false);
      }
    })();

    return () => {
      cancelled = true;
      onBusy(false);
    };
    // placesKey + origin coords stand in for places/origin identity
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, db, placesKey, origin.lat, origin.lng, onBusy, publish]);

  return null;
}

function cycleAllRoutesMode(mode: AllRoutesMode): AllRoutesMode {
  if (mode === "off") return "on";
  if (mode === "on") return "dim";
  return "off";
}

type Cluster = {
  key: string;
  lat: number;
  lng: number;
  count: number;
  color: string;
  places: NearbyPlace[];
};

function isFixedPlace(place: NearbyPlace) {
  return (
    place.kind === "station" ||
    place.kind === "lrt" ||
    place.kind === "tram" ||
    place.kind === "taxi" ||
    place.kind === "pier"
  );
}

function groupPlaces(places: NearbyPlace[], zoom: number): { pins: NearbyPlace[]; clusters: Cluster[] } {
  const fixed = places.filter(isFixedPlace);
  if (zoom >= DETAIL_ZOOM) return { pins: places, clusters: [] };
  const cell = zoom >= 14 ? 0.003 : zoom >= 13 ? 0.006 : 0.012;
  const buckets = new Map<string, NearbyPlace[]>();
  for (const place of places) {
    if (isFixedPlace(place)) continue;
    const key = `${Math.round(place.lat / cell)}:${Math.round(place.lng / cell)}`;
    const list = buckets.get(key);
    if (list) list.push(place);
    else buckets.set(key, [place]);
  }
  const pins: NearbyPlace[] = [...fixed];
  const clusters: Cluster[] = [];
  for (const [key, members] of buckets) {
    if (members.length === 1) {
      pins.push(members[0]);
      continue;
    }
    clusters.push({
      key,
      lat: members.reduce((sum, item) => sum + item.lat, 0) / members.length,
      lng: members.reduce((sum, item) => sum + item.lng, 0) / members.length,
      count: members.length,
      color: members[0].color,
      places: members,
    });
  }
  return { pins, clusters };
}

const TAXI_FOCUS_ZOOM = 17;

function holdSpot(skip: { current: number } | undefined) {
  if (skip) skip.current += 1;
}

function frameAroundOrigin(map: L.Map, origin: LatLng, points: NearbyPlace[], skip?: { current: number }) {
  holdSpot(skip);
  if (points.length === 0) {
    map.setView([origin.lat, origin.lng], START_ZOOM, { animate: false });
    return;
  }
  let north = 0;
  let east = 0;
  for (const point of points) {
    north = Math.max(north, Math.abs(point.lat - origin.lat));
    east = Math.max(east, Math.abs(point.lng - origin.lng));
  }
  const bounds = L.latLngBounds(
    [origin.lat - north, origin.lng - east],
    [origin.lat + north, origin.lng + east],
  );
  const zoom = Math.max(map.getMinZoom(), Math.min(START_ZOOM, map.getBoundsZoom(bounds, false, L.point(64, 64))));
  map.setView([origin.lat, origin.lng], zoom, { animate: false });
}

function MapFx({
  origin,
  token,
  onZoom,
  frameTaxi,
  frameFerry,
  framePlaces,
  focus,
  holdCenter,
  routeLock,
  skipSpot,
  sheetFrac,
}: {
  origin: LatLng;
  token: number;
  onZoom: (zoom: number) => void;
  frameTaxi: boolean;
  frameFerry: boolean;
  framePlaces: NearbyPlace[];
  focus: { lat: number; lng: number; token: number } | null;
  holdCenter: boolean;
  routeLock: boolean;
  skipSpot?: { current: number };
  sheetFrac: number;
}) {
  const map = useMap();
  const sized = useRef(false);
  const located = useRef(false);
  const ferryFramed = useRef(false);
  const lastFocus = useRef(0);
  const originRef = useRef(origin);
  originRef.current = origin;
  const sheetFracRef = useRef(sheetFrac);
  sheetFracRef.current = sheetFrac;

  useEffect(() => {
    const sync = () => onZoom(map.getZoom());
    sync();
    map.on("zoomend", sync);
    return () => {
      map.off("zoomend", sync);
    };
  }, [map, onZoom]);

  // Leaflet caches its viewport in pixels. .home-map stays 100dvh while the
  // sheet moves; coalesce invalidateSize for orientation / sidebar layout.
  useEffect(() => {
    const mapContainer = map.getContainer();
    const parent = mapContainer.parentElement;
    const SETTLE_MS = 120;
    let idle = 0;
    let raf = 0;
    const flush = () => {
      if (idle) {
        window.clearTimeout(idle);
        idle = 0;
      }
      if (raf) cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        raf = 0;
        map.invalidateSize({ pan: false, animate: false });
      });
    };
    const schedule = () => {
      if (idle) window.clearTimeout(idle);
      idle = window.setTimeout(flush, SETTLE_MS);
    };
    const observer = new ResizeObserver(schedule);
    observer.observe(mapContainer);
    if (parent && parent !== mapContainer) observer.observe(parent);
    return () => {
      observer.disconnect();
      window.clearTimeout(idle);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [map]);

  // First GPS fix only. Later watchPosition ticks must not yank the camera.
  useEffect(() => {
    if (located.current || holdCenter || frameTaxi || routeLock) return;
    if (haversine(origin, HANG_HAU) < 80) return;
    located.current = true;
    holdSpot(skipSpot);
    setViewVisibleCenter(map, origin.lat, origin.lng, START_ZOOM, sheetFracRef.current);
  }, [origin, map, frameTaxi, holdCenter, routeLock, skipSpot]);

  // Locate button only — never yank camera from background GPS ticks.
  useEffect(() => {
    if (routeLock || token === 0) return;
    const here = originRef.current;
    holdSpot(skipSpot);
    flyVisible(map, here.lat, here.lng, START_ZOOM, sheetFracRef.current, "locate");
  }, [token, map, routeLock, skipSpot]);

  useEffect(() => {
    const id = window.setTimeout(() => {
      const here = originRef.current;
      if (routeLock) {
        sized.current = true;
        return;
      }
      if (focus && focus.token !== lastFocus.current) {
        lastFocus.current = focus.token;
        holdSpot(skipSpot);
        flyVisible(map, focus.lat, focus.lng, TAXI_FOCUS_ZOOM, sheetFracRef.current, "locate");
        sized.current = true;
        return;
      }
      if (frameFerry) {
        if (!ferryFramed.current && framePlaces.length > 0 && lastFocus.current === 0) {
          ferryFramed.current = true;
          frameAroundOrigin(map, here, framePlaces, skipSpot);
        }
        sized.current = true;
        return;
      }
      ferryFramed.current = false;
      if (holdCenter) {
        sized.current = true;
        return;
      }
      if (focus) {
        sized.current = true;
        return;
      }
      if (frameTaxi) {
        sized.current = true;
        return;
      }
      lastFocus.current = 0;
      if (!sized.current) {
        holdSpot(skipSpot);
        setViewVisibleCenter(map, here.lat, here.lng, START_ZOOM, sheetFracRef.current, { animate: false });
        sized.current = true;
      }
    }, sized.current ? 0 : 80);
    return () => window.clearTimeout(id);
  }, [map, frameTaxi, frameFerry, framePlaces, focus, holdCenter, routeLock, skipSpot]);

  return null;
}

function useIaGlPoll(map: L.Map, ensure: (m: L.Map) => void, clear: (m: L.Map) => void) {
  useEffect(() => {
    const apply = () => ensure(map);
    const unsub = registerIaGlStyleEnsure(apply);
    let pollId: number | undefined;
    let pollTimeoutId: number | undefined;
    if (!getIaMaplibreMap(map)) {
      pollId = window.setInterval(() => {
        if (!getIaMaplibreMap(map)) return;
        if (pollId !== undefined) window.clearInterval(pollId);
        pollId = undefined;
        apply();
      }, 50);
      pollTimeoutId = window.setTimeout(() => {
        if (pollId !== undefined) window.clearInterval(pollId);
        pollId = undefined;
      }, 5000);
    } else {
      apply();
    }
    return () => {
      unsub();
      if (pollId !== undefined) window.clearInterval(pollId);
      if (pollTimeoutId !== undefined) window.clearTimeout(pollTimeoutId);
      clear(map);
    };
    // ensure/clear are stable module fns
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map]);
}

/** Catalog overlays on MapLibre (no Leaflet zoom fade). Hits stay invisible CircleMarkers. */
function GlHomePlaces({
  pins,
  clusters,
  selectedId,
}: {
  pins: NearbyPlace[];
  clusters: Cluster[];
  selectedId: string | null;
}) {
  const map = useMap();
  useIaGlPoll(map, ensureIaHomePlacesForMap, clearIaHomePlaces);

  useEffect(() => {
    setIaHomePlaces(map, {
      pins,
      clusters: clusters.map((c) => ({
        key: c.key,
        lat: c.lat,
        lng: c.lng,
        count: c.count,
        color: c.color,
      })),
      selectedId,
    });
  }, [map, pins, clusters, selectedId]);

  return null;
}

/** GPS blue dot + expanding pulse on MapLibre (sticks through pan/zoom/fly). */
function GlUserPin({ user }: { user: LatLng | null }) {
  const map = useMap();
  useIaGlPoll(map, ensureIaUserPinForMap, clearIaUserPin);

  useEffect(() => {
    setIaUserPin(map, user ? { lat: user.lat, lng: user.lng } : null);
  }, [map, user]);

  return null;
}

function MapHandle({ onMap }: { onMap: (map: L.Map) => void }) {
  const map = useMap();
  useEffect(() => {
    onMap(map);
  }, [map, onMap]);
  return null;
}

function SpotWatch({
  onSpot,
  skipMoves,
  sheetFrac = 0,
  visibleCenter = false,
}: {
  onSpot: (spot: LatLng) => void;
  skipMoves?: { current: number };
  sheetFrac?: number;
  visibleCenter?: boolean;
}) {
  const map = useMap();
  const onSpotRef = useRef(onSpot);
  onSpotRef.current = onSpot;
  const skipRef = useRef(skipMoves);
  skipRef.current = skipMoves;
  const sheetFracRef = useRef(sheetFrac);
  sheetFracRef.current = sheetFrac;
  useEffect(() => {
    const send = (force = false) => {
      const skip = skipRef.current;
      if (!force && skip && skip.current > 0) {
        skip.current -= 1;
        return;
      }
      if (visibleCenter) {
        const v = visibleCenterLatLng(map, sheetFracRef.current);
        onSpotRef.current(clampToServiceBounds(v.lat, v.lng));
        return;
      }
      const c = map.getCenter();
      onSpotRef.current(clampToServiceBounds(c.lat, c.lng));
    };
    send(true);
    // Skip while Recenter/automated camera is spinning — intermediate moveends would thrash pin spot.
    const onEnd = () => {
      if (getAutomatedCameraBusy()) return;
      send();
    };
    map.on("moveend", onEnd);
    map.on("zoomend", onEnd);
    map.on("dragend", onEnd);
    // One catch-up when spin clears (final settle may have been skipped while busy).
    const unsubBusy = subscribeAutomatedCameraBusy((busy) => {
      if (!busy) send();
    });
    return () => {
      map.off("moveend", onEnd);
      map.off("zoomend", onEnd);
      map.off("dragend", onEnd);
      unsubBusy();
    };
  }, [map, visibleCenter]);
  return null;
}

function placesInView(map: L.Map, places: NearbyPlace[]): NearbyPlace[] {
  if (places.length < 250) return places;
  const bounds = map.getBounds().pad(0.35);
  return places.filter((place) => bounds.contains([place.lat, place.lng]));
}

export function HomeMap({
  origin,
  user,
  places,
  selectedId,
  onSelect,
  onSelectGroup,
  onRecenter,
  recenterToken,
  awaitingGps = false,
  frameTaxi = false,
  frameFerry = false,
  framePlaces = [],
  taxiFocus = null,
  dev = false,
  pinMode = "off",
  showAll = false,
  onPinCycle,
  onShowAll,
  onSpot,
  route = null,
  onRouteStop,
  sheetFrac = 0,
  lang,
  showIncident = false,
}: {
  origin: LatLng;
  user: LatLng | null;
  places: NearbyPlace[];
  selectedId: string | null;
  onSelect: (place: NearbyPlace) => void;
  onSelectGroup?: (places: NearbyPlace[]) => void;
  onRecenter: () => void;
  recenterToken: number;
  /** First GPS fix not in yet — Recenter locate control spins until pos or deny. */
  awaitingGps?: boolean;
  frameTaxi?: boolean;
  frameFerry?: boolean;
  framePlaces?: NearbyPlace[];
  taxiFocus?: { lat: number; lng: number; token: number } | null;
  dev?: boolean;
  pinMode?: DevPinMode;
  showAll?: boolean;
  onPinCycle?: (mode: DevPinMode, spot: LatLng | null) => void;
  onShowAll?: (on: boolean) => void;
  onSpot?: (spot: LatLng) => void;
  route?: RouteOverlay | null;
  onRouteStop?: (seq: number) => void;
  sheetFrac?: number;
  lang: Lang;
  showIncident?: boolean;
}) {
  const [zoom, setZoom] = useState(START_ZOOM);
  const [viewTick, setViewTick] = useState(0);
  const mapRef = useRef<L.Map | null>(null);
  const skipSpot = useRef(0);
  const [congestionOn, setCongestionOn] = useState(false);
  const [congestionBusy, setCongestionBusy] = useState(false);
  const [tomtomOn, setTomtomOn] = useState(false);
  const [allRoutesMode, setAllRoutesMode] = useState<AllRoutesMode>("off");
  const [allRoutesBusy, setAllRoutesBusy] = useState(false);
  const [allRoutesHoverId, setAllRoutesHoverId] = useState<string | null>(null);
  // Keep is-busy in React className so setRecenterToken re-renders cannot strip spin.
  const camBusy = useSyncExternalStore(subscribeCamBusy, getAutomatedCameraBusy, () => false);
  const locateBusy = camBusy || awaitingGps;
  const routeLinesOn = allRoutesMode !== "off";
  /** Prefer GPS when available — anchor distance for furthest→closest stack. */
  const routeLinesOrigin = user ?? origin;
  const takeMap = useCallback((map: L.Map) => {
    mapRef.current = map;
    setViewTick((n) => n + 1);
  }, []);
  const bumpView = useCallback(() => setViewTick((n) => n + 1), []);
  const shown = useMemo(() => {
    if (!showAll) return places;
    const map = mapRef.current;
    if (!map) return [];
    return placesInView(map, places);
  }, [places, showAll, viewTick]);
  const grouped = useMemo(() => {
    const next = groupPlaces(shown, zoom);
    const seen = new Set<string>();
    return {
      clusters: next.clusters,
      pins: next.pins.filter((place) => {
        if (seen.has(place.id)) return false;
        seen.add(place.id);
        return true;
      }),
    };
  }, [shown, zoom]);

  return (
    <div className="home-map">
      <MapContainer
        center={[origin.lat, origin.lng]}
        zoom={START_ZOOM}
        minZoom={11}
        maxZoom={19}
        maxBounds={MAP_MAX_BOUNDS}
        maxBoundsViscosity={1}
        zoomSnap={0}
        zoomDelta={0.5}
        wheelPxPerZoomLevel={80}
        preferCanvas={false}
        zoomAnimation={true}
        markerZoomAnimation={false}
        className="map home-leaflet"
        scrollWheelZoom
        touchZoom
        attributionControl={true}
        zoomControl={false}
      >
        <BrightBasemap />
        <MapNavHandoff />
        <PackFillMinZoom />
        <MapHandle onMap={takeMap} />
        {dev && congestionOn ? <CongestionFx on onBusy={setCongestionBusy} /> : null}
        {dev && tomtomOn ? <TomTomFlowFx on /> : null}
        {dev && routeLinesOn ? (
          <AllRoutesFx
            mode={allRoutesMode === "dim" ? "dim" : "on"}
            places={grouped.pins}
            origin={routeLinesOrigin}
            hoverPlaceId={allRoutesHoverId}
            onBusy={setAllRoutesBusy}
          />
        ) : null}
        {showAll || (dev && routeLinesOn) ? <SpotWatch onSpot={bumpView} /> : null}
        {pinMode === "follow" && onSpot ? (
          <SpotWatch onSpot={onSpot} sheetFrac={sheetFrac} visibleCenter />
        ) : null}
        <MapFx
          origin={origin}
          token={recenterToken}
          onZoom={setZoom}
          frameTaxi={frameTaxi}
          frameFerry={frameFerry}
          framePlaces={framePlaces}
          focus={taxiFocus}
          skipSpot={skipSpot}
          holdCenter={pinMode !== "off"}
          routeLock={Boolean(route)}
          sheetFrac={sheetFrac}
        />
        <GlHomePlaces
          pins={route ? [] : grouped.pins}
          clusters={route ? [] : grouped.clusters}
          selectedId={selectedId}
        />
        <GlUserPin user={user} />
        {route ? (
          <RouteLayer {...route} sheetFrac={sheetFrac} onStop={route.onStop ?? onRouteStop} />
        ) : (
          <>
            {grouped.pins.map((place) => (
              <CircleMarker
                key={place.id}
                center={[place.lat, place.lng]}
                radius={place.kind === "stop" ? 12 : 18}
                pathOptions={{
                  color: "#000000",
                  weight: 0,
                  fillColor: "#000000",
                  fillOpacity: 0,
                  opacity: 0,
                }}
                eventHandlers={{
                  click: () => onSelect(place),
                  ...(routeLinesOn
                    ? {
                        mouseover: () => setAllRoutesHoverId(place.id),
                        mouseout: () =>
                          setAllRoutesHoverId((id) => (id === place.id ? null : id)),
                      }
                    : {}),
                }}
              />
            ))}
            {grouped.clusters.map((cluster) => (
              <CircleMarker
                key={cluster.key}
                center={[cluster.lat, cluster.lng]}
                radius={16}
                pathOptions={{
                  color: "#000000",
                  weight: 0,
                  fillColor: "#000000",
                  fillOpacity: 0,
                  opacity: 0,
                }}
                eventHandlers={{
                  click: () => (onSelectGroup ?? ((places) => onSelect(places[0])))(cluster.places),
                }}
              />
            ))}
          </>
        )}
      </MapContainer>
      {pinMode === "follow" ? <div className="dev-crosshair" aria-hidden>📍</div> : null}
      <div className="map-tools">
        <IncidentToast lang={lang} visible={showIncident} />
        {dev ? (
        <button
          type="button"
          className={`recenter${pinMode !== "off" ? " is-on" : ""}${pinMode === "locked" ? " is-locked" : ""}`}
          aria-label={pinMode === "locked" ? "Unlock" : "Pin"}
          aria-pressed={pinMode !== "off"}
          onClick={() => {
            const map = mapRef.current;
            const sample = map ? visibleCenterLatLng(map, sheetFrac) : null;
            if (pinMode === "off") {
              onPinCycle?.("follow", sample);
              return;
            }
            if (pinMode === "follow") {
              onPinCycle?.("locked", sample);
              return;
            }
            onPinCycle?.("off", null);
          }}
        >
          {pinMode === "locked" ? <IconLock className="icon-md" /> : <IconPinpoint className="icon-md" />}
        </button>
        ) : null}
        {dev ? (
          <button
            type="button"
            className={`recenter${showAll ? " is-on" : ""}`}
            aria-label="All"
            aria-pressed={showAll}
            onClick={() => onShowAll?.(!showAll)}
          >
            <IconSignal className="icon-md" />
          </button>
        ) : null}
        {dev ? (
          <button
            type="button"
            className={`recenter${congestionOn ? " is-on" : ""}${congestionBusy ? " is-busy" : ""}`}
            aria-label="Traffic"
            aria-pressed={congestionOn}
            aria-busy={congestionBusy}
            onClick={() => setCongestionOn((v) => !v)}
          >
            <IconTraffic className="icon-md" />
          </button>
        ) : null}
        {dev ? (
          <button
            type="button"
            className={`recenter${tomtomOn ? " is-on" : ""}`}
            aria-label="TomTom flow"
            aria-pressed={tomtomOn}
            onClick={() => setTomtomOn((v) => !v)}
          >
            <IconFlow className="icon-md" />
          </button>
        ) : null}
        {dev ? (
          <button
            type="button"
            className={`recenter${allRoutesMode !== "off" ? " is-on" : ""}${allRoutesMode === "dim" ? " is-dim" : ""}${allRoutesBusy ? " is-busy" : ""}`}
            aria-label="Route lines"
            aria-pressed={allRoutesMode !== "off"}
            aria-busy={allRoutesBusy || undefined}
            onClick={() =>
              setAllRoutesMode((m) => {
                const next = cycleAllRoutesMode(m);
                if (next === "off") setAllRoutesHoverId(null);
                return next;
              })
            }
          >
            <IconRouteNet className="icon-md" />
          </button>
        ) : null}
        <button
          type="button"
          className={`recenter${route?.follow ? " is-on" : ""}${locateBusy ? " is-busy" : ""}`}
          data-tut="locate"
          onPointerDown={(e) => {
            // Same press tick as finger/mouse down — before click/mouseup or React setState.
            if (e.button !== 0) return;
            primeAutomatedCameraBusy();
          }}
          onClick={onRecenter}
          aria-label="Recenter"
          aria-pressed={route ? Boolean(route.follow) : undefined}
          aria-busy={locateBusy || undefined}
        >
          <IconLocate className={`icon-md${locateBusy ? " icon-spin" : ""}`} />
        </button>
      </div>
    </div>
  );
}

export default HomeMap;
