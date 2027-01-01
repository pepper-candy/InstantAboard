"use client";

/**
 * Route detail sheet (ETA card + stop list) and map overlay payload for HomeMap.
 *
 * Debug map:
 *   Live ETA poll     → fetchArrivals (eta.ts) via ETA_POLL_MS
 *   Vehicle dots      → useRouteFleet
 *   MTR branch shapes → useMtrBranchLines
 *   Direction swap    → oppositeBound (opposite.ts)
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useMtrBranchLines } from "@/hooks/useMtrBranchLines";
import { useRouteLine } from "@/hooks/useRouteLine";
import { mtrLineName, onRouteColor, routeColor } from "@/lib/colors";
import { fetchArrivals } from "@/lib/eta";
import { RECONNECT_EVENT } from "@/lib/online";
import { destAtStop } from "@/lib/circular";
import { nameOf, t, towardLabel } from "@/lib/i18n";
import { companyMode } from "@/lib/mode";
import { ensureRacecourseStop, isRacecourseRoute, isRacecourseStopId, mergeMtrDetailStops, type MergedMtrStop } from "@/lib/mtrBranches";
import { mtrTitleDests } from "@/lib/mtrTitle";
import { closestStopForPin, isSameWatchPin } from "@/lib/nearest";
import { oppositeBound, stopLocation } from "@/lib/opposite";
import { lrtLineColorsAtStop, mtrLineColorsAtStop } from "@/lib/stopIndex";
import { kaitoServiceOf } from "@/lib/extras";
import { tramHoursAtStop } from "@/lib/tramHours";
import { ETA_POLL_MS, sameArrivals } from "@/hooks/useEtas";
import { useRouteFleet } from "@/hooks/useRouteFleet";
import { navClipTop } from "@/lib/sheetScroll";
import { hktYmd } from "@/lib/time";
import { estimateVehicle, isRoadFleet, pathUpTo } from "@/lib/vehicle";
import type { LatLng } from "@/lib/geo";
import type { Arrival, Lang, Pin, RouteListEntry } from "@/lib/types";
import { EtaStrip, rankDests, TowardDests } from "./EtaStrip";
import { FilterChips } from "./FilterChips";
import { MtrHours } from "./MtrHours";
import { IconInfo, IconSwapDir, IconTram, LrtLogo, MtrLogo } from "./Icons";
import { RouteTramHours } from "./TramHours";
import type { RouteOverlay } from "./RouteMap";
import { useApp } from "./Providers";

function pinKeyOf(pin: Pick<Pin, "routeId" | "company" | "stopId" | "stopSeq">): string {
  return `${pin.routeId}:${pin.company}:${pin.stopId}:${pin.stopSeq}`;
}

/** Boarding fare for a stop, or null when hkbus has none (last stop, MTR, tram, …). */
function boardingFare(route: RouteListEntry, company: string, stopSeq: number, holidays: string[]): string | null {
  const table = company === "nlb" && holidays.includes(hktYmd()) ? route.faresHoliday : route.fares;
  const raw = table?.[stopSeq];
  if (!raw) return null;
  return raw.includes(".") ? `$${raw}` : `$${raw}.0`;
}

export function RouteSheet({
  pinId,
  draft,
  seedArrivals,
  refreshToken = 0,
  onDraft,
  onSaved,
  listRef,
  onClose,
  onMap,
  onFocus,
  focusToken,
  locateToken = 0,
}: {
  pinId: string;
  draft?: Pin | null;
  seedArrivals?: Arrival[];
  refreshToken?: number;
  onDraft?: (pin: Pin) => void;
  onSaved?: (id: string | null) => void;
  listRef: RefObject<HTMLDivElement | null>;
  onClose: () => void;
  onMap: (overlay: RouteOverlay | null) => void;
  onFocus: () => void;
  focusToken: number;
  locateToken?: number;
}) {
  const { db, pins, etas, updatedAt, busy, settings, addPin, removePin, refreshPin, updatePin, pos, origin, devPin } =
    useApp();
  const [guestBusy, setGuestBusy] = useState(false);
  const [view, setView] = useState<{ routeId: string; stopId: string; stopSeq: number } | null>(null);
  /** Header tap re-fit; reset with route open so FitRoute owns first paint. */
  const [fitToken, setFitToken] = useState(0);
  const [liveEta, setLiveEta] = useState<{ key: string; rows: Arrival[] } | undefined>(() =>
    seedArrivals && draft ? { key: pinKeyOf(draft), rows: seedArrivals } : undefined,
  );
  const activeRef = useRef<HTMLButtonElement>(null);
  const engagedPin = useRef<string | null>(null);
  const didScroll = useRef(false);
  const storedById = pinId ? pins.find((p) => p.id === pinId) : undefined;
  const pin = draft ?? storedById;
  const live = pin && view ? { ...pin, ...view, auto: false } : pin;
  const viewing = live ?? pin;
  const stored = viewing
    ? pins.find((p) => isSameWatchPin(db, p, viewing))
    : storedById;
  const route = viewing ? db?.routeList[viewing.routeId] : undefined;
  const guest = Boolean(draft) || !stored;
  const viewKey = viewing ? pinKeyOf(viewing) : "";
  const storedKey = stored ? pinKeyOf(stored) : "";
  // Hold last ETA while the new stop's fetch is in flight; only empty after a completed miss.
  const matchedLive = liveEta?.key === viewKey ? liveEta.rows : undefined;
  const matchedStored =
    stored && storedKey === viewKey && etas[stored.id] !== undefined ? etas[stored.id] : undefined;
  const etaPending =
    pin?.company !== "tram" &&
    Boolean(viewKey) &&
    matchedLive === undefined &&
    matchedStored === undefined;
  const arrivals =
    matchedLive !== undefined
      ? matchedLive
      : matchedStored !== undefined
        ? matchedStored
        : etaPending && liveEta
          ? liveEta.rows
          : undefined;

  const company = viewing?.company ?? pin?.company;
  const routeId = viewing?.routeId;
  const stopSeq = viewing?.stopSeq ?? 0;
  const stopKey = route && company ? (route.stops[company] ?? []).join("|") : "";
  const routeStops = useMemo(() => {
    if (!db || !company || !routeId) return [];
    const ids = db.routeList[routeId]?.stops[company] ?? [];
    const rows: { lat: number; lng: number; seq: number }[] = [];
    ids.forEach((id, seq) => {
      const loc = db.stopList[id]?.location;
      if (loc) rows.push({ lat: loc.lat, lng: loc.lng, seq });
    });
    return rows;
  }, [db, company, routeId, stopKey]);
  const path = useMemo<LatLng[]>(() => routeStops.map(({ lat, lng }) => ({ lat, lng })), [routeStops]);

  const selected = viewing && db ? (db.stopList[viewing.stopId]?.location ?? null) : null;
  const singleLine = useRouteLine(company === "mtr" ? undefined : company, route, path);
  const branchGeo = useMtrBranchLines(db, company, route, routeId, path);
  const mtrGraph = company === "mtr" ? branchGeo.graph : null;
  const line = company === "mtr" ? mtrGraph?.spine ?? (path.length > 1 ? path : null) : singleLine;
  const branchArms = company === "mtr" ? mtrGraph?.stubs ?? [] : [];
  const fullTrack = useMemo(() => (line && line.length > 1 ? line : path), [line, path]);
  const stopIds = useMemo(() => (route && company ? (route.stops[company] ?? []) : []), [route, company]);
  const detailStops = useMemo((): MergedMtrStop[] => {
    if (!db || !routeId || company !== "mtr") {
      return stopIds.map((stopId, activeSeq) => ({
        stopId,
        activeSeq,
        routeId: routeId ?? "",
        branch: false,
      }));
    }
    return mergeMtrDetailStops(db, routeId);
  }, [db, company, routeId, stopIds]);
  // Map marker `seq` must be the detailStops index — pickStop(index) reads detailStops[index].
  // Active-arm seq diverges on branched DOWN (sibling termini prepended), which shifted every
  // map tap toward the branch end (TKO→坑口→寶琳→康城) and left 康城/馬場 as seq 10000 no-ops.
  const mapStops = useMemo(() => {
    if (!db || company !== "mtr" || detailStops.length === 0) return routeStops;
    // Ensure 馬場 has coordinates before building markers (synthetic stop).
    if (detailStops.some((row) => isRacecourseStopId(row.stopId))) ensureRacecourseStop(db);
    return detailStops.flatMap((row, index) => {
      const loc = db.stopList[row.stopId]?.location;
      if (!loc || !Number.isFinite(loc.lat) || !Number.isFinite(loc.lng)) return [];
      if (loc.lat === 0 && loc.lng === 0) return [];
      return [{ lat: loc.lat, lng: loc.lng, seq: index }];
    });
  }, [db, company, detailStops, routeStops]);
  const raceSelected = Boolean(route && isRacecourseRoute(route));
  const fleet = useRouteFleet(company, route, stopIds, path, fullTrack, db?.holidays ?? [], {
    // Y-graph placement: each clock rides spine + the stub matching its dest
    // (UP peel / DOWN merge). Racecourse carts appear only with live RAC clocks.
    allowRacecourse: raceSelected,
    graph: mtrGraph ?? undefined,
    flagSeq: stopSeq,
  });
  const road = isRoadFleet(company) || company === "mtr" || company === "lightRail";
  const track = useMemo(
    () => (road ? fullTrack : pathUpTo(path, stopSeq, line)),
    [road, fullTrack, path, stopSeq, line],
  );
  const sampledAt = stored ? (updatedAt[stored.id] ?? 0) : 0;
  const vehicle = useMemo(() => {
    if (!company || road || company === "tram") return null;
    if (companyMode(company) === "ferry") {
      const gps = (arrivals ?? []).find((row) => row.gps && row.lat != null && row.lng != null);
      if (!gps) return null;
    }
    return estimateVehicle(track, arrivals ?? [], company);
  }, [road, track, arrivals, company, sampledAt]);
  const pinStopId = viewing?.stopId;
  const stationColors = useMemo(() => {
    if (!db || !pinStopId) return [];
    if (company === "mtr") return mtrLineColorsAtStop(db, pinStopId);
    if (company === "lightRail") return lrtLineColorsAtStop(db, pinStopId);
    return [];
  }, [db, company, pinStopId]);
  const color = route && pin ? routeColor(pin.company, route.route) : "#888888";
  const ink = route && pin ? onRouteColor(pin.company, route.route) : "#ffffff";
  const follow = !view;
  const posRef = useRef(pos);
  const originRef = useRef(origin);
  const devPinRef = useRef(devPin);
  const pinRef = useRef(pin);
  const onFocusRef = useRef(onFocus);
  const storedRef = useRef(stored);
  const onDraftRef = useRef(onDraft);
  posRef.current = pos;
  originRef.current = origin;
  devPinRef.current = devPin;
  pinRef.current = pin;
  onFocusRef.current = onFocus;
  storedRef.current = stored;
  onDraftRef.current = onDraft;
  const viewingRef = useRef(viewing);
  const dbRef = useRef(db);
  const langRef = useRef(settings.lang);
  viewingRef.current = viewing;
  dbRef.current = db;
  langRef.current = settings.lang;
  const etaTicket = useRef(0);

  const regrabEta = useCallback((silent: boolean) => {
    const currentDb = dbRef.current;
    const current = viewingRef.current;
    if (!currentDb || !current?.stopId) return;
    if (current.company === "tram") return;
    if (silent && document.hidden) return;
    const key = pinKeyOf(current);
    const mine = ++etaTicket.current;
    if (!silent) setGuestBusy(true);
    void fetchArrivals(currentDb, current, langRef.current)
      .then((rows) => {
        if (etaTicket.current !== mine) return;
        setLiveEta((prev) => (prev?.key === key && sameArrivals(prev.rows, rows) ? prev : { key, rows }));
      })
      .catch(() => {
        if (etaTicket.current !== mine) return;
        setLiveEta((prev) => (prev?.key === key ? prev : { key, rows: [] }));
      })
      .finally(() => {
        if (etaTicket.current === mine && !silent) setGuestBusy(false);
      });
  }, []);
  const regrabEtaRef = useRef(regrabEta);
  regrabEtaRef.current = regrabEta;

  const userHere = () => (devPinRef.current ? originRef.current : posRef.current);

  /** `fly` = stop focus (locate / stop tap). Omit on open / routeId change — FitRoute frames the line. */
  const applyClosest = (at: LatLng, nextRouteId?: string, opts?: { fly?: boolean }) => {
    const current = pinRef.current;
    if (!db || !current) return null;
    const rid = nextRouteId ?? viewingRef.current?.routeId ?? current.routeId;
    const atPin = viewingRef.current ?? current;
    const sameRoute = rid === atPin.routeId;
    const liveRoute = db.routeList[rid];
    const preferDest =
      sameRoute && liveRoute && atPin.stopId
        ? destAtStop(db, liveRoute, current.company, atPin.stopId, atPin.stopSeq)
        : undefined;
    const stop = closestStopForPin(db, { ...current, routeId: rid }, at, rid, preferDest ? { preferDest } : undefined);
    if (!stop) return null;
    const next = { routeId: rid, ...stop };
    setView(next);
    if (opts?.fly) onFocusRef.current();
    return next;
  };

  const pickStop = (index: number) => {
    const current = pinRef.current;
    if (!db || !current) return;
    const row = detailStops[index];
    if (!row?.stopId) return;
    const rid = row.routeId || viewingRef.current?.routeId || current.routeId;
    const ids = db.routeList[rid]?.stops[current.company] ?? [];
    const want = row.stopId.replace(/^mtr:/i, "").toUpperCase();
    const onArm = ids.findIndex((id) => id.replace(/^mtr:/i, "").toUpperCase() === want);
    // Synthetic stops (馬場) are not on the active arm — keep row.stopId; never fall
    // through Math.max(0, -1) → first station of the line.
    const seq = row.activeSeq >= 0 ? row.activeSeq : onArm >= 0 ? onArm : index;
    const id = onArm >= 0 ? (ids[onArm] ?? row.stopId) : row.stopId;
    if (isRacecourseStopId(id)) ensureRacecourseStop(db);
    setView({ routeId: rid, stopId: id, stopSeq: seq });
    if (onDraftRef.current && (draft || !storedRef.current)) {
      onDraftRef.current({ ...current, routeId: rid, stopId: id, stopSeq: seq, auto: false });
    }
    onFocusRef.current();
  };
  const pickStopRef = useRef(pickStop);
  pickStopRef.current = pickStop;

  // First enter only: snap to closest if a fix already exists. Later GPS polls must not move the map/list.
  // Camera: FitRoute frames the full line (no flyVisible on open). Never bump focusToken here.
  useEffect(() => {
    engagedPin.current = null;
    didScroll.current = false;
    setFitToken(0);
    const here = userHere();
    const current = pinRef.current;
    // Saved stars stay on the chosen stop. Only unsaved drafts snap to nearest.
    if (here && draft && current?.auto !== false) applyClosest(here);
    else if (current?.stopId) {
      setView({ routeId: current.routeId, stopId: current.stopId, stopSeq: current.stopSeq });
    } else setView(null);
    // pin.id is the open session; direction swap keeps the same pin id.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pin?.id, db]);

  // Locate is a click: pan/select with the last known watch fix only (no getCurrentPosition).
  useEffect(() => {
    if (!locateToken) return;
    const at = userHere();
    if (at) applyClosest(at, undefined, { fly: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locateToken]);

  useEffect(() => {
    regrabEta(false);
    // viewing is rebuilt each render; pin fields are the actual inputs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [db, settings.lang, refreshToken, viewing?.routeId, viewing?.stopId, viewing?.stopSeq, viewing?.company, regrabEta]);

  useEffect(() => {
    const poll = () => regrabEtaRef.current(true);
    const timer = window.setInterval(poll, ETA_POLL_MS);
    const onVisibility = () => {
      if (!document.hidden) poll();
    };
    document.addEventListener("visibilitychange", onVisibility);
    const onReconnect = () => poll();
    window.addEventListener(RECONNECT_EVENT, onReconnect);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener(RECONNECT_EVENT, onReconnect);
    };
  }, []);
  const overlayKey = viewing
    ? `${pin?.id}:${viewing.routeId}:${viewing.stopId}:${viewing.stopSeq}:${follow ? 1 : 0}:${focusToken}:${fitToken}`
    : "";

  useEffect(() => {
    if (!pin || !route || !viewing) {
      onMap(null);
      return;
    }
    onMap({
      path,
      stops: mapStops,
      line,
      arms: branchArms,
      selected,
      vehicle,
      vehicles: company === "mtr" || company === "lightRail" ? (fleet.vehicles ?? []) : undefined,
      simCores: isRoadFleet(company) ? (fleet.simCores ?? []) : undefined,
      simStale: isRoadFleet(company) ? fleet.simStale : undefined,
      track,
      mode: companyMode(pin.company),
      color,
      ink,
      follow,
      focusToken,
      routeKey: viewing.routeId,
      fitToken,
      onStop: (seq) => pickStopRef.current(seq),
    });
    // overlayKey stands in for the pin fields this view actually draws.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onMap, overlayKey, route, path, mapStops, line, branchArms, selected, vehicle, road, fleet, track, color, ink]);

  useEffect(() => () => onMap(null), [onMap]);

  useLayoutEffect(() => {
    if (!pin || !db) return;
    if (engagedPin.current === viewing?.routeId) return;
    engagedPin.current = viewing?.routeId ?? pin.routeId;
    didScroll.current = false;
  }, [pin, db, viewing?.routeId]);

  useLayoutEffect(() => {
    const row = activeRef.current;
    const list = listRef.current;
    if (!viewing || !row || !list) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const run = () => {
      const r = activeRef.current;
      const l = listRef.current;
      if (!r || !l) return;
      const listBox = l.getBoundingClientRect();
      const rowBox = r.getBoundingClientRect();
      // Clip to nav — list box extends under the bar, so a peeking card looked "seen".
      const clipBottom = Math.min(listBox.bottom, navClipTop() ?? listBox.bottom);
      // Whole card must sit in the visible clip; a bit of peek = not viewable → scroll.
      const seen = rowBox.top >= listBox.top - 1 && rowBox.bottom <= clipBottom - 1;
      if (view && seen && didScroll.current) return;
      const topPad = parseFloat(getComputedStyle(l).paddingTop);
      const offset = Number.isFinite(topPad) && topPad > 0 ? topPad : 8;
      const top = rowBox.top - listBox.top + l.scrollTop;
      didScroll.current = true;
      // Smooth into the selected stop (default mid / stop change) — no jump.
      l.scrollTo({ top: Math.max(0, top - offset), behavior: reduce ? "auto" : "smooth" });
    };
    // First open / stop change: Board may retarget mid height first — scroll after that.
    if (!didScroll.current) {
      let frames = 0;
      const wait = () => {
        frames += 1;
        if (frames < 3) {
          requestAnimationFrame(wait);
          return;
        }
        run();
      };
      requestAnimationFrame(wait);
      return;
    }
    // Stop change while at default mid: wait for sheet height travel, then scroll.
    const sheetEl = document.querySelector(".home") ?? document.querySelector(".sheet");
    const durRaw =
      sheetEl instanceof HTMLElement
        ? getComputedStyle(sheetEl).getPropertyValue("--sheet-dur").trim()
        : "";
    const durCss = durRaw.endsWith("ms")
      ? parseFloat(durRaw)
      : durRaw.endsWith("s")
        ? parseFloat(durRaw) * 1000
        : parseFloat(durRaw);
    const delay = Number.isFinite(durCss) && durCss > 0 ? Math.min(420, Math.max(220, durCss)) : 280;
    const t = window.setTimeout(run, delay);
    return () => window.clearTimeout(t);
  }, [view, viewing?.stopId, viewing?.stopSeq, viewing?.routeId, listRef]);

  if (!pin || !route) {
    return (
      <div className="route-sheet">
        <FilterChips onClosePeek={onClose} />
      </div>
    );
  }

  const etaLoading = guestBusy || etaPending;
  const pinned = Boolean(stored);
  const at = viewing ?? pin;
  const flip = db && viewing ? oppositeBound(db, viewing) : null;
  const alongDir = (route.bound[pin.company] ?? "").toUpperCase().includes("DT") ? "DOWN" : "UP";
  const headerDests =
    pin.company === "mtr"
      ? mtrTitleDests(db, route, alongDir === "DOWN" ? "DOWN" : "UP")
      : [db ? destAtStop(db, route, at.company, at.stopId, at.stopSeq) : route.dest];
  const togglePin = () => {
    const current = viewing ?? pin;
    if (!current) return;
    if (stored) {
      removePin(stored.id);
      onDraft?.({ ...current, id: crypto.randomUUID(), auto: true });
      onSaved?.(null);
      return;
    }
    const id = crypto.randomUUID();
    addPin({ ...current, id, auto: true });
    onSaved?.(id);
  };
  const swapDir = () => {
    if (!db || !flip || !viewing) return;
    let next: { routeId: string; stopId: string; stopSeq: number } | null = null;
    if (flip.stopId != null && flip.stopSeq != null) {
      next = { routeId: flip.routeId, stopId: flip.stopId, stopSeq: flip.stopSeq };
      setView(next);
    } else {
      const stationAt = stopLocation(db, viewing.stopId);
      const near = stationAt ?? userHere();
      if (!near) return;
      next = applyClosest(near, flip.routeId);
    }
    if (!next) return;
    const patch = { ...next, auto: false as const };
    if (draft) onDraft?.({ ...pin, ...patch });
    else if (stored) updatePin(stored.id, patch);
    else onDraft?.({ ...pin, ...patch });
  };
  const showFullRoute = () => setFitToken((n) => n + 1);

  const headerInner = (
    <>
      {pin.company === "mtr" ? (
        <MtrLogo className="mode-logo" lines={stationColors.length ? stationColors : [color]} />
      ) : pin.company === "lightRail" ? (
        <LrtLogo className="mode-logo" lines={stationColors.length ? stationColors : [color]} />
      ) : null}
      {pin.company === "mtr" ? (
        <span className="mtr-line-label">{mtrLineName(settings.lang, route.route)}</span>
      ) : pin.company === "lightRail" ? (
        <span className="mtr-line-label">{route.route}</span>
      ) : companyMode(pin.company) === "tram" ? (
        <IconTram className="kind-tram" />
      ) : (
        <span className="route-badge" style={{ background: color, color: ink }}>
          {route.route}
        </span>
      )}
      <div className="dest">
        {headerDests.length > 1 ? (
          <TowardDests lang={settings.lang} dests={headerDests} />
        ) : (
          towardLabel(settings.lang, headerDests[0] ?? route.dest)
        )}
      </div>
    </>
  );

  return (
    <div className="route-sheet">
      <FilterChips
        onClosePeek={onClose}
        pinOn={pinned}
        onPin={togglePin}
        routeChip={
          <div
            className={`chip chip-kind route-chip${flip ? " can-swap" : ""}`}
            role="button"
            tabIndex={0}
            aria-label={
              flip
                ? t(settings.lang, "Switch direction", "轉換方向")
                : t(settings.lang, "Show full route", "顯示整條路線")
            }
            onClick={() => {
              if (flip) swapDir();
              else showFullRoute();
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                if (flip) swapDir();
                else showFullRoute();
              }
            }}
          >
            {headerInner}
            {flip ? (
              <span className="dir-swap" aria-hidden>
                <IconSwapDir className="icon-md" />
              </span>
            ) : null}
          </div>
        }
      />
      <div
        className="card route-eta-card"
        onClick={() => {
          regrabEta(false);
          if (stored && !guest) void refreshPin(stored.id);
        }}
      >
        <div className="route-eta-head">
          {pin.company === "tram" ? (
            <p className="route-eta-kicker">{t(settings.lang, "Service hours", "服務時間")}</p>
          ) : arrivals?.some((row) => row.dir === "depart" || row.dir === "arrive") ? null : (
            <p className="route-eta-kicker">
              {t(settings.lang, "Est. Time of Arrival", "預計到站時間")}
              {etaLoading ? <span className="stop-mark is-loading eta-kicker-spin" aria-hidden /> : null}
            </p>
          )}
          {pin.company === "tram" || companyMode(pin.company) === "ferry" ? null : (
            <p className="route-eta-note">{t(settings.lang, "Map Simulations are for Reference only", "地圖上行車模擬僅供參考")}</p>
          )}
          {pin.company === "mtr" && !isRacecourseStopId(viewing?.stopId ?? pin.stopId) ? (
            <MtrHours line={route.route} stopId={viewing?.stopId ?? pin.stopId} lang={settings.lang} />
          ) : null}
          {pin.company === "tram" ? (
            <RouteTramHours hours={tramHoursAtStop(route, viewing?.stopSeq ?? pin.stopSeq)} lang={settings.lang} />
          ) : null}
          {pin.company === "kaito" ? <KaitoHours routeId={pin.routeId} lang={settings.lang} /> : null}
        </div>
        {pin.company === "tram" ? null : (
          <EtaStrip
            arrivals={arrivals}
            lang={settings.lang}
            busy={guest || view ? guestBusy : busy[stored?.id ?? ""]}
            company={pin.company}
            onRefresh={() => {
              regrabEta(false);
              if (stored && !guest) void refreshPin(stored.id);
            }}
          />
        )}
      </div>
      <div className="stack detail-stops" ref={listRef}>
        {detailStops.map((row, index) => {
          const id = row.stopId;
          const stop = db?.stopList[id];
          const want = id.replace(/^mtr:/i, "").toUpperCase();
          const cur = (viewing?.stopId ?? pin.stopId).replace(/^mtr:/i, "").toUpperCase();
          const on =
            want === cur &&
            (row.activeSeq < 0
              ? row.routeId === (viewing?.routeId ?? pin.routeId)
              : row.activeSeq === (viewing?.stopSeq ?? pin.stopSeq));
          const fare = on ? boardingFare(route, pin.company, row.activeSeq, db?.holidays ?? []) : null;
          return (
            <button
              key={`${id}-${index}`}
              type="button"
              ref={on ? activeRef : undefined}
              className={`card tap-row ${on ? "is-on-stop" : ""}`}
              onClick={() => pickStop(index)}
            >
              <span className="dest">{nameOf(settings.lang, stop?.name)}</span>
              {on ? (
                etaLoading || !fare ? (
                  <span className={`stop-mark${etaLoading ? " is-loading" : ""}`} aria-hidden />
                ) : (
                  <span className="stop-fare">{fare}</span>
                )
              ) : (
                <span className="stop-seq">{index + 1}</span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function KaitoHours({ routeId, lang }: { routeId: string; lang: Lang }) {
  const svc = kaitoServiceOf(routeId);
  const [open, setOpen] = useState(false);
  if (!svc) return null;
  const url = lang === "zh" ? svc.timetableUrl.zh : svc.timetableUrl.en;
  const lines = svc.schedule
    .map((row) => {
      if (row.type === "note") return row.text;
      return Array.isArray(row.raw) ? row.raw.filter(Boolean).join(" ") : row.raw;
    })
    .filter(Boolean);
  return (
    <div className="mtr-hours">
      <button
        type="button"
        className="mtr-hours-btn"
        aria-expanded={open}
        aria-label={t(lang, "Timetable", "時間表")}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
      >
        <IconInfo className="icon-sm" />
      </button>
      {open ? (
        <div className="kaito-hours" onClick={(e) => e.stopPropagation()}>
          {lines.map((line, i) => (
            <p key={i} className="route-eta-note">
              {line}
            </p>
          ))}
          {url ? (
            <a className="kaito-tt" href={url} target="_blank" rel="noreferrer">
              {t(lang, "Timetable", "時間表")}
            </a>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
