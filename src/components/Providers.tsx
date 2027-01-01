"use client";

/**
 * App-wide state: db, pins, ETAs, GPS, settings, develop mode.
 * Every screen reads this via `useApp()`.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useDb } from "@/hooks/useDb";
import { useEtas } from "@/hooks/useEtas";
import { useGeo } from "@/hooks/useGeo";
import { usePins } from "@/hooks/usePins";
import { useSettings } from "@/hooks/useSettings";
import { HkBasemapProvider } from "@/hooks/useHkBasemap";
import { GpsToast } from "./GpsToast";
import { IncidentToast } from "./IncidentToast";
import { LaunchOverlay } from "./LaunchOverlay";
import { OfflineToast } from "./OfflineToast";
import { WatchboardUpdate } from "./WatchboardUpdate";
import { captureFirstVisit } from "@/lib/storage";
import { ensureSearchLayer, getTopLayer, hasLayer } from "@/lib/backLayer";
import { DEV_OFF, loadDev, saveDev, type DevPinMode, type DevState } from "@/lib/devMode";
import { HANG_HAU, type LatLng } from "@/lib/geo";
import { clampToServiceBounds } from "@/lib/mapBounds";
import { resolvePin } from "@/lib/nearest";
import type { Arrival, EtaDb, Lang, Pin, Settings } from "@/lib/types";

type AppCtx = {
  db: EtaDb | null;
  dbError: string | null;
  settings: Settings;
  toggleLang: () => void;
  setLang: (lang: Lang) => void;
  toggleTheme: () => void;
  setFilter: ReturnType<typeof useSettings>["setFilter"];
  pins: Pin[];
  pinsReady: boolean;
  addPin: (pin: Pin) => void;
  removePin: (id: string) => void;
  clearAllPins: () => void;
  restorePin: (pin: Pin, index: number) => void;
  movePin: (from: number, to: number) => void;
  updatePinStop: (id: string, stopId: string, stopSeq: number, auto?: boolean) => void;
  updatePin: (id: string, patch: Partial<Pin>) => void;
  applyWatchboardSeeds: () => void;
  etas: Record<string, Arrival[]>;
  updatedAt: Record<string, number>;
  busy: Record<string, boolean>;
  refreshAll: (ids?: string[]) => Promise<void>;
  refreshPin: (id: string) => Promise<void>;
  pos: LatLng | null;
  /** True when location is blocked or denied (not a timeout or inaccurate fix). */
  gpsDenied: boolean;
  requestPos: (opts?: PositionOptions) => Promise<LatLng | null>;
  origin: LatLng;
  devOn: boolean;
  devArmed: boolean;
  devPin: boolean;
  devPinMode: DevPinMode;
  devShowAll: boolean;
  armDev: () => void;
  confirmDev: () => void;
  cancelDev: () => void;
  exitDev: () => void;
  setDevPinMode: (mode: DevPinMode, spot?: LatLng | null) => void;
  setDevShowAll: (on: boolean) => void;
  setDevSpot: (spot: LatLng) => void;
  adding: boolean;
  setAdding: (on: boolean) => void;
  goHome: () => void;
  homeSeq: number;
  openWatchboardSearch: () => void;
  searchSeq: number;
  splashDone: boolean;
  watchboardUpdatePending: boolean;
};

const Ctx = createContext<AppCtx | null>(null);

function useDevSession() {
  const [dev, setDev] = useState<DevState>(DEV_OFF);
  const [ready, setReady] = useState(false);
  const [armed, setArmed] = useState(false);

  useEffect(() => {
    setDev(loadDev());
    setReady(true);
  }, []);

  useEffect(() => {
    if (!ready) return;
    saveDev(dev);
  }, [dev, ready]);

  const armDev = useCallback(() => setArmed(true), []);
  const confirmDev = useCallback(() => {
    setArmed(false);
    setDev((s) => ({ ...s, on: true }));
  }, []);
  const cancelDev = useCallback(() => setArmed(false), []);
  const exitDev = useCallback(() => {
    setArmed(false);
    setDev((s) => ({ ...s, on: false, showAll: false }));
  }, []);
  const setDevPinMode = useCallback((mode: DevPinMode, spot?: LatLng | null) => {
    setDev((s) => ({
      ...s,
      pinMode: mode,
      spot:
        mode === "off"
          ? null
          : spot === undefined
            ? s.spot
            : spot
              ? clampToServiceBounds(spot.lat, spot.lng)
              : null,
    }));
  }, []);
  const setDevShowAll = useCallback((on: boolean) => {
    setDev((s) => ({ ...s, showAll: on }));
  }, []);
  const setDevSpot = useCallback((spot: LatLng) => {
    const next = clampToServiceBounds(spot.lat, spot.lng);
    setDev((s) => {
      if (s.spot && Math.abs(s.spot.lat - next.lat) < 1e-6 && Math.abs(s.spot.lng - next.lng) < 1e-6) return s;
      return { ...s, spot: next };
    });
  }, []);

  return { dev, armed, armDev, confirmDev, cancelDev, exitDev, setDevPinMode, setDevShowAll, setDevSpot };
}

export function Providers({ children }: { children: ReactNode }) {
  captureFirstVisit();
  const { settings, hydrated, toggleLang, setLang, toggleTheme, setFilter, markSeeded } = useSettings();
  const [splashDone, setSplashDone] = useState(false);
  const { db, error } = useDb();
  const { dev, armed, armDev, confirmDev, cancelDev, exitDev, setDevPinMode, setDevShowAll, setDevSpot } = useDevSession();
  const pinMode = dev.pinMode;
  const pinSpot = pinMode !== "off" && dev.spot ? dev.spot : null;
  const { pos, denied: gpsDenied, requestPos } = useGeo(!pinSpot);
  const [adding, setAdding] = useState(false);
  const [homeSeq, setHomeSeq] = useState(0);
  const [searchSeq, setSearchSeq] = useState(0);
  const plusGen = useRef(0);
  const goHome = useCallback(() => {
    plusGen.current += 1;
    setAdding(false);
    setHomeSeq((n) => n + 1);
  }, []);
  const openWatchboardSearch = useCallback(() => {
    // Search already showing on the watchboard — not parked under detail/peek.
    if (adding && getTopLayer() === "search" && !hasLayer("detail") && !hasLayer("peek")) return;
    const gen = ++plusGen.current;
    const reopen = adding;
    ensureSearchLayer(() => setAdding(false));
    setSearchSeq((n) => n + 1);
    if (!reopen) {
      setAdding(true);
      return;
    }
    // Unmount AddFlow for a fresh query, then reopen so the watchboard fade runs.
    // Layer is already search (opened in this click for CloseWatcher).
    setAdding(false);
    window.setTimeout(() => {
      if (plusGen.current !== gen) return;
      setAdding(true);
    }, 0);
  }, [adding]);
  useEffect(() => () => {
    plusGen.current += 1;
  }, []);
  const origin = pinSpot ?? pos ?? HANG_HAU;
  const requestHere = useCallback((opts?: PositionOptions): Promise<LatLng | null> => {
    if (pinSpot) return Promise.resolve(pinSpot);
    return requestPos(opts);
  }, [pinSpot, requestPos]);
  const { pins, ready, addPin, removePin, clearAllPins, restorePin, movePin, updatePinStop, updatePin, applyWatchboardSeeds, watchboardUpdatePending } = usePins(
    db,
    settings.seeded,
    markSeeded,
    hydrated,
  );
  const resolved = useMemo(() => pins.map((p) => resolvePin(db, p, origin)), [pins, db, origin]);
  const { etas, updatedAt, busy, etasReady, refreshAll, refreshPin } = useEtas(db, resolved, settings.lang);

  const value = useMemo<AppCtx>(
    () => ({
      db,
      dbError: error,
      settings,
      toggleLang,
      setLang,
      toggleTheme,
      setFilter,
      pins: resolved,
      pinsReady: ready,
      addPin,
      removePin,
      clearAllPins,
      restorePin,
      movePin,
      updatePinStop,
      updatePin,
      applyWatchboardSeeds,
      etas,
      updatedAt,
      busy,
      refreshAll,
      refreshPin,
      pos: pinSpot ?? pos,
      gpsDenied,
      requestPos: requestHere,
      origin,
      devOn: dev.on,
      devArmed: armed,
      devPin: pinMode !== "off",
      devPinMode: pinMode,
      devShowAll: dev.showAll,
      armDev,
      confirmDev,
      cancelDev,
      exitDev,
      setDevPinMode,
      setDevShowAll,
      setDevSpot,
      adding,
      setAdding,
      goHome,
      homeSeq,
      openWatchboardSearch,
      searchSeq,
      splashDone,
      watchboardUpdatePending,
    }),
    [
      db,
      error,
      settings,
      toggleLang,
      setLang,
      toggleTheme,
      setFilter,
      resolved,
      ready,
      addPin,
      removePin,
      clearAllPins,
      restorePin,
      movePin,
      updatePinStop,
      updatePin,
      applyWatchboardSeeds,
      etas,
      updatedAt,
      busy,
      refreshAll,
      refreshPin,
      pinSpot ?? pos,
      gpsDenied,
      requestHere,
      origin,
      pinSpot,
      dev,
      armed,
      armDev,
      confirmDev,
      cancelDev,
      exitDev,
      pinMode,
      setDevPinMode,
      setDevShowAll,
      setDevSpot,
      adding,
      goHome,
      homeSeq,
      openWatchboardSearch,
      searchSeq,
      splashDone,
      watchboardUpdatePending,
    ],
  );

  return (
    <Ctx.Provider value={value}>
      <HkBasemapProvider>
        {children}
        <LaunchOverlay
          pinsReady={ready}
          pinCount={resolved.length}
          etasReady={etasReady}
          dbError={error}
          hydrated={hydrated}
          pos={pinSpot ?? pos}
          gpsDenied={gpsDenied}
          onFinished={() => setSplashDone(true)}
        />
        <div className="toast-stack">
          <OfflineToast lang={settings.lang} />
          <GpsToast lang={settings.lang} denied={gpsDenied} />
          <IncidentToast lang={settings.lang} />
        </div>
        <WatchboardUpdate
          db={db}
          pins={resolved}
          pinsReady={ready}
          lang={settings.lang}
          pending={watchboardUpdatePending}
          applyWatchboardSeeds={applyWatchboardSeeds}
        />
      </HkBasemapProvider>
    </Ctx.Provider>
  );
}

export function useApp(): AppCtx {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useApp");
  return ctx;
}
