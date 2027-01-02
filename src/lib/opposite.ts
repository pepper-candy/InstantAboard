import { circularCounterpartStop } from "./circular";
import { mtrLineCode } from "./colors";
import type { LatLng } from "./geo";
import {
  isMainMtrBound,
  isRacecourseRoute,
  mtrBoundDir,
  mtrBranchFamily,
  mtrDestKey,
} from "./mtrBranches";
import { tramServiceKey } from "./stopIndex";
import type { Company, EtaDb, Pin, RouteListEntry } from "./types";

function inbound(bound: string | undefined): boolean {
  const b = (bound ?? "").toUpperCase();
  return b.startsWith("I") || b.includes("DT") || b === "2";
}

function sameService(route: RouteListEntry, other: RouteListEntry, company: Company): boolean {
  if (company === "mtr") return mtrLineCode(other.route) === mtrLineCode(route.route);
  if (company === "tram") return tramServiceKey(other) === tramServiceKey(route);
  return other.route === route.route;
}

function destKey(route: RouteListEntry): string {
  return mtrDestKey(route.dest);
}

/** True when two kaito geos run opposite ways (ends swapped, typically an exact reverse). */
function kaitoOppositeStops(a: string[] | undefined, b: string[] | undefined): boolean {
  if (!a || !b || a.length < 2 || b.length < 2) return false;
  return a[0] === b[b.length - 1] && a[a.length - 1] === b[0];
}

function oppositeDirection(route: RouteListEntry, other: RouteListEntry, company: Company): boolean {
  if (company === "mtr") {
    const here = mtrBoundDir(route.bound.mtr);
    const there = mtrBoundDir(other.bound.mtr);
    return Boolean(here && there && here !== there);
  }
  if (company === "kaito") {
    if (inbound(other.bound[company]) === inbound(route.bound[company])) return false;
    return kaitoOppositeStops(route.stops.kaito, other.stops.kaito);
  }
  if (inbound(other.bound[company]) !== inbound(route.bound[company])) return true;
  const a = destKey(route);
  const b = destKey(other);
  return Boolean(a && b && a !== "|" && a !== b);
}

type OppositeCand = {
  routeId: string;
  route: RouteListEntry;
  stops: number;
  main: boolean;
  service: boolean;
  family: string;
  dest: string;
  racecourse: boolean;
};

function betterOpposite(cur: OppositeCand | null, next: OppositeCand, preferFamily: string, preferDest: string): boolean {
  if (!cur) return true;
  const nextFamily = next.family === preferFamily;
  const curFamily = cur.family === preferFamily;
  if (nextFamily !== curFamily) return nextFamily;
  const nextDest = Boolean(preferDest && next.dest === preferDest);
  const curDest = Boolean(preferDest && cur.dest === preferDest);
  if (nextDest !== curDest) return nextDest;
  if (next.racecourse !== cur.racecourse) return !next.racecourse;
  if (next.service !== cur.service) return next.service;
  if (next.main !== cur.main) return next.main;
  return next.stops > cur.stops;
}

export type OppositeBound = {
  routeId: string;
  route: RouteListEntry;
  /** Set when flipping a circular route onto the other-leg stop at the same place. */
  stopId?: string;
  stopSeq?: number;
};

/** Opposite bound of the same route/line, or the other circular leg at this stop. */
export function oppositeBound(db: EtaDb, pin: Pin): OppositeBound | null {
  const route = db.routeList[pin.routeId];
  if (!route) return null;
  const company = pin.company;
  const preferFamily = company === "mtr" ? mtrBranchFamily(route) : "";
  const preferDest = company === "mtr" ? destKey(route) : "";
  let best: OppositeCand | null = null;
  for (const [id, other] of Object.entries(db.routeList)) {
    if (id === pin.routeId || !other.co.includes(company)) continue;
    if (!sameService(route, other, company)) continue;
    if (!oppositeDirection(route, other, company)) continue;
    const stops = (other.stops[company] ?? []).length;
    if (stops < 2) continue;
    const cand: OppositeCand = {
      routeId: id,
      route: other,
      stops,
      main: company === "mtr" ? isMainMtrBound(other.bound.mtr) : true,
      service: company === "mtr" || other.serviceType === route.serviceType,
      family: company === "mtr" ? mtrBranchFamily(other) : "",
      dest: company === "mtr" ? destKey(other) : "",
      racecourse: company === "mtr" ? isRacecourseRoute(other) : false,
    };
    if (betterOpposite(best, cand, preferFamily, preferDest)) best = cand;
  }
  if (best) return { routeId: best.routeId, route: best.route };
  const loop = circularCounterpartStop(db, route, company, pin.stopId, pin.stopSeq);
  if (!loop) return null;
  return { routeId: pin.routeId, route, stopId: loop.stopId, stopSeq: loop.stopSeq };
}

export function stopLocation(db: EtaDb, stopId: string | undefined): LatLng | null {
  if (!stopId) return null;
  const loc = db.stopList[stopId]?.location;
  return loc ? { lat: loc.lat, lng: loc.lng } : null;
}
