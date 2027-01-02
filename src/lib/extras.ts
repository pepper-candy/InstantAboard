import type { EtaDb, RouteListEntry, Terminal } from "./types";

export type TramPack = {
  routes: Array<{
    id: string;
    route: string;
    orig: Terminal;
    dest: Terminal;
    stops: string[];
  }>;
  stops: Record<string, { name: Terminal; location: { lat: number; lng: number } }>;
};

export type FerryPier = {
  id: string;
  lat: number;
  lng: number;
  name: Terminal;
  dests: Terminal[];
};

let tramPack: TramPack | null = null;
let ferryPiers: FerryPier[] | null = null;
let kaitoPack: KaitoPack | null = null;
const kaitoByRouteId = new Map<string, KaitoService>();

export async function loadTramPack(): Promise<TramPack> {
  if (tramPack) return tramPack;
  const res = await fetch("/data/tram.json");
  tramPack = res.ok ? ((await res.json()) as TramPack) : { routes: [], stops: {} };
  return tramPack;
}

export async function loadFerryPiers(): Promise<FerryPier[]> {
  if (ferryPiers) return ferryPiers;
  const res = await fetch("/data/ferry-piers.json");
  ferryPiers = res.ok ? ((await res.json()) as FerryPier[]) : [];
  return ferryPiers;
}

/** Stable token for `shapeFileName` — every tram corridor is otherwise named "Tram". */
export function tramShapeId(routeId: string): string {
  return routeId
    .replace(/^tram\+/i, "")
    .replace(/\s*\(\$2 for JoyYou[^)]*\)/gi, "")
    .replace(/\+/g, "-")
    .trim();
}

export function mergeTram(db: EtaDb, pack: TramPack): EtaDb {
  const routeList = { ...db.routeList };
  const stopList = { ...db.stopList };
  const serviceDayMap = { ...db.serviceDayMap };
  for (const [id, stop] of Object.entries(pack.stops)) {
    if (!stopList[id]) stopList[id] = stop;
  }
  for (const route of pack.routes) {
    if (routeList[route.id]) continue;
    // TD JSON: locStart/locEnd are corridor ends. routeSeq 2 travels dest → orig.
    const inbound = route.id.startsWith("tram+2+");
    const entry: RouteListEntry = {
      route: route.route,
      co: ["tram"],
      orig: inbound ? route.dest : route.orig,
      dest: inbound ? route.orig : route.dest,
      fares: null,
      faresHoliday: null,
      freq: null,
      jt: null,
      seq: 0,
      serviceType: "1",
      stops: { tram: route.stops },
      bound: { tram: inbound ? "I" : "O" },
      // All corridors are named "Tram"; this keeps /shapes filenames unique per bound.
      gtfsId: tramShapeId(route.id),
      nlbId: "",
    };
    routeList[route.id] = entry;
  }
  return { ...db, routeList, stopList, serviceDayMap };
}

export type KaitoDay = {
  raw: string;
  days: number[];
  holiday: boolean | null;
  excludeHoliday: boolean;
  onDemand: boolean;
};

export type KaitoScheduleRow =
  | {
      type: "headway";
      day: KaitoDay;
      from: string;
      serviceStart: string;
      serviceEnd: string;
      headwayMin: { min: number; max: number } | null;
      raw: string | string[];
    }
  | {
      type: "clocks";
      day: KaitoDay;
      from: string;
      times: string[];
      directionHint?: string | null;
      raw: string | string[];
    }
  | {
      type: "onDemand";
      day: KaitoDay;
      from: string;
      times?: string[];
      serviceStart?: string;
      serviceEnd?: string;
      raw: string | string[];
    }
  | { type: "note"; text: string };

export type KaitoStop = {
  id: string;
  name: Terminal;
  lat: number;
  lng: number;
};

export type KaitoGeoRoute = {
  id: string;
  orig: Terminal;
  dest: Terminal;
  stopIds: string[];
  routeSeq?: number;
};

export type KaitoService = {
  code: string;
  title: Terminal;
  timetableUrl: Terminal;
  geoRoutes: KaitoGeoRoute[];
  stops: KaitoStop[];
  schedule: KaitoScheduleRow[];
};

export type KaitoPack = { services: KaitoService[] };

function kaitoSeqKey(ids: string[]): string {
  return ids.join("\0");
}

function kaitoStopName(svc: KaitoService, stopId: string | undefined): Terminal | undefined {
  if (!stopId) return undefined;
  return svc.stops.find((stop) => stop.id === stopId)?.name;
}

function kaitoNamedEnd(svc: KaitoService, stopId: string | undefined): Terminal {
  return kaitoStopName(svc, stopId) ?? { en: stopId ?? "", zh: stopId ?? "" };
}

function kaitoBoundOf(geo: KaitoGeoRoute, reverseBound: "O" | "I" | undefined): "O" | "I" {
  if (reverseBound) return reverseBound === "O" ? "I" : "O";
  if (geo.routeSeq === 2) return "I";
  if (/\+2$/.test(geo.id)) return "I";
  return "O";
}

function indexKaito(pack: KaitoPack) {
  kaitoByRouteId.clear();
  for (const svc of pack.services) {
    for (const geo of svc.geoRoutes) {
      if ((geo.stopIds?.length ?? 0) < 2) continue;
      kaitoByRouteId.set(geo.id, svc);
    }
  }
}

export async function loadKaitoPack(): Promise<KaitoPack> {
  if (kaitoPack) return kaitoPack;
  const res = await fetch("/data/kaito.json");
  kaitoPack = res.ok ? ((await res.json()) as KaitoPack) : { services: [] };
  indexKaito(kaitoPack);
  return kaitoPack;
}

export function kaitoServiceOf(routeId: string): KaitoService | undefined {
  return kaitoByRouteId.get(routeId);
}

export function kaitoDestAt(routeId: string, stopId: string): Terminal | undefined {
  const svc = kaitoByRouteId.get(routeId);
  if (!svc) return undefined;
  const geo =
    svc.geoRoutes.find((row) => row.id === routeId) ??
    svc.geoRoutes.find((row) => row.stopIds[0] === stopId) ??
    svc.geoRoutes.find((row) => row.stopIds.includes(stopId) && row.stopIds[row.stopIds.length - 1] !== stopId);
  const last = geo?.stopIds[geo.stopIds.length - 1];
  return kaitoStopName(svc, last);
}

export function kaitoPiersOf(pack: KaitoPack): FerryPier[] {
  const seen = new Set<string>();
  const out: FerryPier[] = [];
  for (const svc of pack.services) {
    for (const stop of svc.stops) {
      if (seen.has(stop.id)) continue;
      seen.add(stop.id);
      out.push({
        id: stop.id,
        lat: stop.lat,
        lng: stop.lng,
        name: stop.name,
        dests: svc.stops.filter((item) => item.id !== stop.id).map((item) => item.name),
      });
    }
  }
  return out;
}

export function mergeKaito(db: EtaDb, pack: KaitoPack): EtaDb {
  indexKaito(pack);
  const routeList = { ...db.routeList };
  const stopList = { ...db.stopList };
  for (const svc of pack.services) {
    for (const stop of svc.stops) {
      if (!stopList[stop.id]) {
        stopList[stop.id] = { name: stop.name, location: { lat: stop.lat, lng: stop.lng } };
      }
    }
    const seenSeq = new Set<string>();
    const registered: Array<{ key: string; bound: "O" | "I" }> = [];
    for (const geo of svc.geoRoutes) {
      if (!geo?.id || (geo.stopIds?.length ?? 0) < 2) continue;
      const key = kaitoSeqKey(geo.stopIds);
      if (seenSeq.has(key)) continue;
      seenSeq.add(key);
      if (routeList[geo.id]) continue;
      const reverse = registered.find((row) => row.key === kaitoSeqKey([...geo.stopIds].reverse()));
      const bound = kaitoBoundOf(geo, reverse?.bound);
      const firstId = geo.stopIds[0];
      const lastId = geo.stopIds[geo.stopIds.length - 1];
      routeList[geo.id] = {
        route: svc.code,
        co: ["kaito"],
        orig: kaitoNamedEnd(svc, firstId),
        dest: kaitoNamedEnd(svc, lastId),
        fares: null,
        faresHoliday: null,
        freq: null,
        jt: null,
        seq: 0,
        serviceType: "1",
        stops: { kaito: [...geo.stopIds] },
        bound: { kaito: bound },
        gtfsId: geo.id,
        nlbId: "",
      };
      registered.push({ key, bound });
    }
  }
  return { ...db, routeList, stopList };
}

export function tramStopsOf(pack: TramPack) {
  return pack.routes.flatMap((route) =>
    route.stops.map((id) => {
      const stop = pack.stops[id];
      return {
        id,
        lat: stop?.location.lat ?? 0,
        lng: stop?.location.lng ?? 0,
        name: stop?.name ?? { en: id, zh: id },
        routeId: route.id,
        dest: route.dest,
      };
    }),
  );
}
