/**
 * Write one track shape per MTR direction, light-rail route, and HK Tramways
 * corridor into public/shapes.
 *
 * HDX "Railways of Hong Kong" (hotosm_hkg_railways) is an OSM export filtered to
 * railway=rail, so it has the East Rail and Tuen Ma lines and not the underground
 * lines (OSM tags those railway=subway), the light rail, or the island tram.
 * This uses the same OpenStreetMap ways, including subway, light_rail, and tram,
 * and never a road router.
 *
 * Bus shape files already in the output folder are left in place. build-shapes.ts
 * calls this after it clears public/shapes, so a full prebuild still regenerates them.
 */
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { mergeTram, type TramPack } from "../src/lib/extras";
import { haversine, type LatLng } from "../src/lib/geo";
import { shapeFileName } from "../src/lib/shapeFile";
import type { Company, EtaDb, RouteListEntry } from "../src/lib/types";

const ROOT = process.cwd();
const CACHE = path.join(ROOT, "scripts", ".cache");
const OUT = path.join(ROOT, "public", "shapes");
const HKBUS = "https://data.hkbus.app/routeFareList.min.json";
const OVERPASS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
];
const WAYS_CACHE = path.join(CACHE, "hk-rail-ways.json");
const WAYS_SNAPSHOT = path.join(ROOT, "scripts", "data", "hk-rail-ways.json");
const TRAM_WAYS_CACHE = path.join(CACHE, "hk-tram-ways.json");
const TRAM_WAYS_SNAPSHOT = path.join(ROOT, "scripts", "data", "hk-tram-ways.json");
const TRAM_PACK = path.join(ROOT, "public", "data", "tram.json");
const RAIL_QUERY = `[out:json][timeout:90];(way["railway"="subway"](22.14,113.82,22.56,114.45);way["railway"="light_rail"](22.14,113.82,22.56,114.45);way["railway"="rail"](22.14,113.82,22.56,114.45););out geom;`;
const TRAM_QUERY = `[out:json][timeout:90];(way["railway"="tram"](22.25,114.12,22.30,114.24););out geom;`;
const SNAP_M = 220;
const SNAP_TRAM_M = 450;
const SNAP_LR_M = 90;
const BRIDGE_M = 45;
const BRIDGE_LR_M = 35;
const STITCH_TRAM_M = 55;
const UNNAMED_M = 40;
const SIMPLIFY_M = 8;
const LR_LATERAL_W = 2.5;
const LR_DETOUR = 2.8;
const LR_SNAP_CANDIDATES = 8;
/** Reject LR path edges longer than this (forces denser mesh / other snap). */
const LR_MAX_STEP_M = 160;
/** On long stop gaps, reject near-chord shortcuts (purple V). */
const LR_MIN_DET_RATIO = 1.12;
const LR_CHORD_GUARD_M = 280;
/** Subdivide long OSM/bridge edges when building the LR graph. */
const LR_EDGE_SPLIT_M = 80;
/** Lighter simplify so TSW loops keep vertices. */
const LR_SIMPLIFY_M = 3;

const LINE_NAME: Record<string, (name: string) => boolean> = {
  SIL: (name) => name.includes("south island"),
  ISL: (name) => name.includes("island line") && !name.includes("south island"),
  TKL: (name) => name.includes("tseung kwan o"),
  KTL: (name) => name.includes("kwun tong"),
  TWL: (name) => name.includes("tsuen wan"),
  TCL: (name) => name.includes("tung chung"),
  AEL: (name) => name.includes("airport express"),
  DRL: (name) => name.includes("disneyland"),
  EAL: (name) => name.includes("east rail"),
  TML: (name) => name.includes("tuen ma"),
};

type Way = { name: string; railway: string; pts: LatLng[] };

type Graph = {
  nodes: LatLng[];
  adj: Array<Array<{ to: number; len: number }>>;
};

export async function buildRailShapes(outDir: string): Promise<void> {
  await mkdir(CACHE, { recursive: true });
  await mkdir(outDir, { recursive: true });
  const db = await loadDb();
  const ways = await loadWays();
  if (ways.length < 20) {
    console.warn(`rail shapes skipped: no OSM ways (${ways.length})`);
    return;
  }
  const unnamed = ways.filter((way) => !way.name && (way.railway === "subway" || way.railway === "light_rail"));
  const graphs = new Map<string, Graph>();
  let files = 0;
  let tramFiles = 0;
  let gaps = 0;
  let hvSample = "";

  for (const route of Object.values(db.routeList)) {
    for (const company of route.co) {
      if (company !== "mtr" && company !== "lightRail" && company !== "tram") continue;
      const stops = stopCoords(db, route, company);
      if (stops.length < 2) continue;
      const key = company === "lightRail" ? "lightRail" : company === "tram" ? "tram" : route.route;
      let graph = graphs.get(key);
      if (!graph) {
        const track =
          key === "lightRail"
            ? lightRailWays(ways, unnamed)
            : key === "tram"
              ? tramWays(ways)
              : lineWays(ways, route.route, unnamed);
        graph =
          key === "lightRail"
            ? graphFrom(track, 0, BRIDGE_LR_M, LR_EDGE_SPLIT_M)
            : graphFrom(track, key === "tram" ? STITCH_TRAM_M : 0);
        graphs.set(key, graph);
      }
      if (company === "tram" && graph.nodes.length < 20) continue;
      const lrDebug =
        company === "lightRail" && (route.route === "705" || route.route === "706")
          ? `LR ${route.route}`
          : "";
      const { line, straight } =
        company === "lightRail"
          ? traceLightRail(graph, stops, lrDebug)
          : trace(graph, stops, company === "tram" ? SNAP_TRAM_M : SNAP_M);
      gaps += straight;
      const name = shapeFileName({
        company,
        route: route.route,
        bound: route.bound[company],
        serviceType: route.serviceType,
        gtfsId: route.gtfsId,
        nlbId: route.nlbId,
      });
      const body = JSON.stringify(line.map((point) => [round(point.lat), round(point.lng)]));
      await writeFile(path.join(outDir, name), body);
      files++;
      if (company === "tram") {
        tramFiles++;
        const label = `${route.orig.en} ${route.dest.en}`;
        if (!hvSample && /happy valley/i.test(label)) hvSample = name;
      }
    }
  }

  console.log(
    `rail shapes: ${files} files (${tramFiles} tram), straight gaps ${gaps}, osm ways ${ways.length}`,
  );
  if (files < 40) throw new Error(`too few rail shapes (${files})`);
  if (tramFiles === 0 && Object.values(db.routeList).some((route) => route.co.includes("tram"))) {
    console.warn("tram shapes skipped: no OSM tram ways");
  }
  await report(path.join(outDir, "mtr-TKL-DT-1-0.json"), "TKL Po Lam");
  await report(path.join(outDir, "lightRail-705-O-1-0.json"), "LR 705");
  await report(path.join(outDir, "lightRail-706-O-1-0.json"), "LR 706");
  if (hvSample) await report(path.join(outDir, hvSample), "tram Happy Valley");
}

function tramWays(ways: Way[]): Way[] {
  return ways.filter((way) => way.railway === "tram");
}

function lineWays(ways: Way[], code: string, unnamed: Way[]): Way[] {
  const match = LINE_NAME[code];
  const named = match ? ways.filter((way) => match(way.name)) : [];
  if (!named.length) return [];
  return [...named, ...attachUnnamed(named, unnamed)];
}

function lightRailWays(ways: Way[], unnamed: Way[]): Way[] {
  const named = ways.filter((way) => way.name.includes("light rail") || way.name.includes("輕鐵"));
  return [...named, ...attachUnnamed(named, unnamed.filter((way) => way.railway === "light_rail"))];
}

function attachUnnamed(named: Way[], unnamed: Way[]): Way[] {
  const points = named.flatMap((way) => way.pts);
  const grid = gridOf(points);
  const extra: Way[] = [];
  for (const way of unnamed) {
    const ends = [way.pts[0], way.pts[way.pts.length - 1]];
    if (ends.some((point) => point && within(points, grid, point, UNNAMED_M))) extra.push(way);
  }
  return extra;
}

function graphFrom(ways: Way[], stitchM = 0, bridgeM = BRIDGE_M, splitM = 0): Graph {
  const index = new Map<string, number>();
  const nodes: LatLng[] = [];
  const adj: Graph["adj"] = [];
  const idOf = (point: LatLng) => {
    const key = `${point.lat.toFixed(5)},${point.lng.toFixed(5)}`;
    const existing = index.get(key);
    if (existing != null) return existing;
    const id = nodes.length;
    index.set(key, id);
    nodes.push(point);
    adj.push([]);
    return id;
  };
  const link = (a: number, b: number) => {
    if (a === b) return;
    const len = haversine(nodes[a], nodes[b]);
    if (len <= 0) return;
    if (splitM > 0 && len > splitM) {
      const steps = Math.ceil(len / splitM);
      let prev = a;
      for (let s = 1; s < steps; s++) {
        const t = s / steps;
        const mid = idOf({
          lat: nodes[a].lat + (nodes[b].lat - nodes[a].lat) * t,
          lng: nodes[a].lng + (nodes[b].lng - nodes[a].lng) * t,
        });
        const seg = haversine(nodes[prev], nodes[mid]);
        adj[prev].push({ to: mid, len: seg });
        adj[mid].push({ to: prev, len: seg });
        prev = mid;
      }
      const last = haversine(nodes[prev], nodes[b]);
      adj[prev].push({ to: b, len: last });
      adj[b].push({ to: prev, len: last });
      return;
    }
    adj[a].push({ to: b, len });
    adj[b].push({ to: a, len });
  };
  const ends: number[] = [];
  for (const way of ways) {
    let prev = -1;
    for (const point of way.pts) {
      const id = idOf(point);
      if (prev >= 0) link(prev, id);
      else ends.push(id);
      prev = id;
    }
    if (prev >= 0) ends.push(prev);
  }
  const endGrid: Cell = new Map();
  for (const id of ends) {
    const key = cellKey(nodes[id]);
    const list = endGrid.get(key);
    if (list) list.push(id);
    else endGrid.set(key, [id]);
  }
  const seen = new Set<string>();
  for (const id of ends) {
    for (const other of nearbyIds(endGrid, nodes[id], bridgeM)) {
      if (other === id || haversine(nodes[id], nodes[other]) > bridgeM) continue;
      const pair = id < other ? `${id}:${other}` : `${other}:${id}`;
      if (seen.has(pair)) continue;
      seen.add(pair);
      link(id, other);
    }
  }
  if (stitchM > 0) {
    const grid = gridOf(nodes);
    for (let id = 0; id < nodes.length; id++) {
      for (const other of nearbyIds(grid, nodes[id], stitchM)) {
        if (other <= id || haversine(nodes[id], nodes[other]) > stitchM) continue;
        const pair = `${id}:${other}`;
        if (seen.has(pair)) continue;
        seen.add(pair);
        link(id, other);
      }
    }
  }
  return { nodes, adj };
}

function trace(graph: Graph, stops: LatLng[], snapM = SNAP_M): { line: LatLng[]; straight: number } {
  if (graph.nodes.length < 2) return { line: stops, straight: stops.length - 1 };
  const grid = gridOf(graph.nodes);
  const line: LatLng[] = [];
  let straight = 0;
  for (let i = 0; i < stops.length - 1; i++) {
    const from = nearest(graph, grid, stops[i], snapM);
    const to = nearest(graph, grid, stops[i + 1], snapM);
    const through = from == null || to == null ? null : shortest(graph, from, to);
    const leg = through ?? [stops[i], stops[i + 1]];
    if (!through) straight++;
    if (line.length && leg.length) leg.shift();
    line.push(...leg);
  }
  return { line: pruneSpurs(simplify(dedupe(line), SIMPLIFY_M)), straight };
}

/** Corridor-faithful LR tracing: tight snap, multi-candidate retries, bearing-weighted path. */
function traceLightRail(
  graph: Graph,
  stops: LatLng[],
  debugLabel = "",
): { line: LatLng[]; straight: number } {
  if (graph.nodes.length < 2) return { line: stops, straight: stops.length - 1 };
  const grid = gridOf(graph.nodes);
  const line: LatLng[] = [];
  let straight = 0;
  let viaCorridor = 0;
  let viaShortest = 0;
  let maxLegM = 0;
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i];
    const b = stops[i + 1];
    const fromIds = nearestMany(graph, grid, a, SNAP_LR_M, LR_SNAP_CANDIDATES);
    const toIds = nearestMany(graph, grid, b, SNAP_LR_M, LR_SNAP_CANDIDATES);
    let through: LatLng[] | null = null;
    let how: "corridor" | "shortest" | "chord" = "chord";
    for (const from of fromIds) {
      for (const to of toIds) {
        through = corridorPath(graph, from, to, a, b);
        if (through) {
          how = "corridor";
          break;
        }
      }
      if (through) break;
    }
    // Corridor reject is common on TSW loops; stay on the LR mesh before any stop–stop chord.
    if (!through) {
      through = firstShortest(graph, fromIds, toIds, a, b);
      if (through) how = "shortest";
    }
    // Tight snap can miss platforms; widen once for mesh shortest only (never for corridor).
    if (!through) {
      const wideFrom = nearestMany(graph, grid, a, SNAP_M, LR_SNAP_CANDIDATES);
      const wideTo = nearestMany(graph, grid, b, SNAP_M, LR_SNAP_CANDIDATES);
      through = firstShortest(graph, wideFrom, wideTo, a, b);
      if (through) how = "shortest";
    }
    // Last resort: any mesh path even if near-chord (still better than a pure stop-stop line if densified).
    if (!through) {
      const wideFrom = nearestMany(graph, grid, a, SNAP_M, LR_SNAP_CANDIDATES * 2);
      const wideTo = nearestMany(graph, grid, b, SNAP_M, LR_SNAP_CANDIDATES * 2);
      let loose: LatLng[] | null = null;
      let looseScore = Infinity;
      for (const from of wideFrom) {
        for (const to of wideTo) {
          const path = shortest(graph, from, to);
          if (!path || path.length < 2) continue;
          const { pathLen, maxStep } = pathStats(path);
          if (maxStep > LR_MAX_STEP_M * 2) continue;
          const score = pathLen + maxStep;
          if (score < looseScore) {
            looseScore = score;
            loose = path;
          }
        }
      }
      if (loose) {
        through = loose;
        how = "shortest";
      }
    }
    const leg = through ?? densifySegment(a, b, LR_EDGE_SPLIT_M);
    if (how === "corridor") viaCorridor++;
    else if (how === "shortest") viaShortest++;
    else straight++;
    let legM = 0;
    for (let j = 1; j < leg.length; j++) legM += haversine(leg[j - 1], leg[j]);
    if (leg.length < 2) legM = haversine(a, b);
    if (legM > maxLegM) maxLegM = legM;
    if (line.length && leg.length) leg.shift();
    line.push(...leg);
  }
  if (debugLabel) {
    console.log(
      `${debugLabel}: legs corridor=${viaCorridor} shortest=${viaShortest} chord=${straight}, maxLeg=${Math.round(maxLegM)}m`,
    );
  }
  const simplified = simplify(dedupe(line), LR_SIMPLIFY_M);
  return { line: densifyLine(simplified, LR_MAX_STEP_M), straight };
}

function densifyLine(points: LatLng[], maxStepM: number): LatLng[] {
  if (points.length < 2) return points;
  const out: LatLng[] = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const prev = out[out.length - 1];
    const next = points[i];
    const chunk = densifySegment(prev, next, maxStepM);
    out.push(...chunk.slice(1));
  }
  return dedupe(out);
}

function densifySegment(a: LatLng, b: LatLng, stepM: number): LatLng[] {
  const len = haversine(a, b);
  if (len <= stepM) return [a, b];
  const steps = Math.ceil(len / stepM);
  const out: LatLng[] = [a];
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    out.push({ lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t });
  }
  out.push(b);
  return out;
}

function nearest(graph: Graph, grid: Cell, point: LatLng, snapM = SNAP_M): number | null {
  const ids = nearestMany(graph, grid, point, snapM, 1);
  return ids[0] ?? null;
}

function nearestMany(
  graph: Graph,
  grid: Cell,
  point: LatLng,
  snapM: number,
  limit: number,
): number[] {
  const scored: Array<{ id: number; d: number; leaf: boolean }> = [];
  for (const id of nearbyIds(grid, point, snapM)) {
    const dist = haversine(graph.nodes[id], point);
    if (dist <= snapM) {
      // Degree-1 tips are station approach / siding spurs; prefer the running line.
      scored.push({ id, d: dist, leaf: graph.adj[id].length <= 1 });
    }
  }
  scored.sort((a, b) => {
    if (a.leaf !== b.leaf) return a.leaf ? 1 : -1;
    return a.d - b.d;
  });
  const out: number[] = [];
  const seen = new Set<number>();
  for (const item of scored) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item.id);
    if (out.length >= limit) break;
  }
  return out;
}

function shortest(graph: Graph, start: number, goal: number): LatLng[] | null {
  return dijkstra(graph, start, goal, (_from, _to, len) => len);
}

function pathStats(path: LatLng[]): { pathLen: number; maxStep: number } {
  let pathLen = 0;
  let maxStep = 0;
  for (let i = 1; i < path.length; i++) {
    const step = haversine(path[i - 1], path[i]);
    pathLen += step;
    if (step > maxStep) maxStep = step;
  }
  return { pathLen, maxStep };
}

function lrPathOk(path: LatLng[] | null, stopA: LatLng, stopB: LatLng): path is LatLng[] {
  if (!path || path.length < 2) return false;
  const chord = Math.max(haversine(stopA, stopB), 1);
  const { pathLen, maxStep } = pathStats(path);
  if (maxStep > LR_MAX_STEP_M) return false;
  if (pathLen > LR_DETOUR * chord) return false;
  if (chord >= LR_CHORD_GUARD_M && pathLen < chord * LR_MIN_DET_RATIO) return false;
  return true;
}

function firstShortest(
  graph: Graph,
  fromIds: number[],
  toIds: number[],
  stopA?: LatLng,
  stopB?: LatLng,
): LatLng[] | null {
  let best: LatLng[] | null = null;
  let bestScore = Infinity;
  for (const from of fromIds) {
    for (const to of toIds) {
      const path = shortest(graph, from, to);
      if (!path) continue;
      if (stopA && stopB && !lrPathOk(path, stopA, stopB)) continue;
      const { pathLen, maxStep } = pathStats(path);
      const score = pathLen + maxStep * 2;
      if (score < bestScore) {
        bestScore = score;
        best = path;
      }
    }
  }
  return best;
}

/**
 * Prefer paths that stay near the stop–stop corridor over pure mesh shortest paths.
 * Rejects legs that detour too far or cut laterally across the stop pair.
 */
function corridorPath(
  graph: Graph,
  start: number,
  goal: number,
  stopA: LatLng,
  stopB: LatLng,
): LatLng[] | null {
  const chord = Math.max(haversine(stopA, stopB), 1);
  const halfWidth = Math.max(80, chord * 0.15);
  const corridorLimit = Math.max(120, chord * 0.35);
  const path = dijkstra(graph, start, goal, (from, to, len) => {
    const mid = {
      lat: (graph.nodes[from].lat + graph.nodes[to].lat) / 2,
      lng: (graph.nodes[from].lng + graph.nodes[to].lng) / 2,
    };
    const d = offSegment(stopA, stopB, mid);
    const ratio = d / halfWidth;
    return len * (1 + LR_LATERAL_W * ratio * ratio);
  });
  if (!path) return null;
  let pathLen = 0;
  let maxStep = 0;
  for (let i = 1; i < path.length; i++) {
    const step = haversine(path[i - 1], path[i]);
    pathLen += step;
    if (step > maxStep) maxStep = step;
  }
  if (pathLen > LR_DETOUR * chord) return null;
  // Long stop gaps: a near-chord path is the purple V — reject and let shortest/other snaps try.
  if (chord >= LR_CHORD_GUARD_M && pathLen < chord * LR_MIN_DET_RATIO) return null;
  if (maxStep > LR_MAX_STEP_M) return null;
  for (const point of path) {
    if (offSegment(stopA, stopB, point) > corridorLimit) return null;
  }
  return path;
}

function dijkstra(
  graph: Graph,
  start: number,
  goal: number,
  edgeCost: (from: number, to: number, len: number) => number,
): LatLng[] | null {
  if (start === goal) return [graph.nodes[start]];
  const dist = new Map<number, number>([[start, 0]]);
  const prev = new Map<number, number>();
  const heap: Array<{ d: number; n: number }> = [{ d: 0, n: start }];
  const push = (item: { d: number; n: number }) => {
    heap.push(item);
    let i = heap.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (heap[parent].d <= heap[i].d) break;
      const swap = heap[parent];
      heap[parent] = heap[i];
      heap[i] = swap;
      i = parent;
    }
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop();
    if (!last || heap.length === 0) return top;
    heap[0] = last;
    let i = 0;
    for (;;) {
      const left = i * 2 + 1;
      const right = left + 1;
      let smallest = i;
      if (left < heap.length && heap[left].d < heap[smallest].d) smallest = left;
      if (right < heap.length && heap[right].d < heap[smallest].d) smallest = right;
      if (smallest === i) break;
      const swap = heap[smallest];
      heap[smallest] = heap[i];
      heap[i] = swap;
      i = smallest;
    }
    return top;
  };
  while (heap.length) {
    const item = pop();
    if (!item || item.d !== dist.get(item.n)) continue;
    if (item.n === goal) break;
    for (const edge of graph.adj[item.n]) {
      const next = item.d + edgeCost(item.n, edge.to, edge.len);
      const known = dist.get(edge.to);
      if (known != null && next >= known) continue;
      dist.set(edge.to, next);
      prev.set(edge.to, item.n);
      push({ d: next, n: edge.to });
    }
  }
  if (!prev.has(goal)) return null;
  const ids = [goal];
  let cursor = goal;
  while (cursor !== start) {
    const before = prev.get(cursor);
    if (before == null) return null;
    ids.push(before);
    cursor = before;
  }
  ids.reverse();
  return ids.map((id) => graph.nodes[id]);
}

function stopCoords(db: EtaDb, route: RouteListEntry, company: Company): LatLng[] {
  const ids = route.stops[company] ?? [];
  const points: LatLng[] = [];
  for (const id of ids) {
    const stop = db.stopList[id];
    if (!stop) continue;
    const point = stop.location;
    const prev = points[points.length - 1];
    if (prev && haversine(prev, point) < 30) continue;
    points.push(point);
  }
  return points;
}

type Cell = Map<string, number[]>;

function gridOf(points: LatLng[]): Cell {
  const grid: Cell = new Map();
  points.forEach((point, id) => {
    const key = cellKey(point);
    const list = grid.get(key);
    if (list) list.push(id);
    else grid.set(key, [id]);
  });
  return grid;
}

function within(points: LatLng[], grid: Cell, point: LatLng, spanM: number): boolean {
  return nearbyIds(grid, point, spanM).some((id) => haversine(points[id], point) <= spanM);
}

function nearbyIds(grid: Cell, point: LatLng, spanM: number): number[] {
  const reach = Math.max(1, Math.ceil(spanM / 80));
  const lat = Math.round(point.lat / 0.0008);
  const lng = Math.round(point.lng / 0.0008);
  const ids: number[] = [];
  for (let dy = -reach; dy <= reach; dy++) {
    for (let dx = -reach; dx <= reach; dx++) {
      const list = grid.get(`${lat + dy}:${lng + dx}`);
      if (list) ids.push(...list);
    }
  }
  return ids;
}

function cellKey(point: LatLng): string {
  return `${Math.round(point.lat / 0.0008)}:${Math.round(point.lng / 0.0008)}`;
}

/**
 * Drop out-and-back tips where the polyline ducks into a station approach / siding
 * and returns (e.g. Lam Tin on Kwun Tong). Keeps termini and true junctions.
 */
function pruneSpurs(points: LatLng[]): LatLng[] {
  if (points.length < 3) return points;
  let pts = points.slice();
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 1; i < pts.length - 1; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      const c = pts[i + 1];
      const ab = haversine(a, b);
      const bc = haversine(b, c);
      const ac = haversine(a, c);
      // Tip: ab+bc is a real excursion, but a→c is much shorter (mostly backtracked).
      if (ab + bc > 40 && ac < Math.min(ab, bc) * 0.45) {
        pts.splice(i, 1);
        changed = true;
        break;
      }
    }
  }
  return dedupe(pts);
}

function simplify(points: LatLng[], tolM: number): LatLng[] {
  if (points.length < 3) return points;
  const keep = new Array<boolean>(points.length).fill(false);
  keep[0] = true;
  keep[points.length - 1] = true;
  const stack: Array<[number, number]> = [[0, points.length - 1]];
  while (stack.length) {
    const pair = stack.pop();
    if (!pair) break;
    const [from, to] = pair;
    let best = -1;
    let bestD = tolM;
    for (let i = from + 1; i < to; i++) {
      const dist = offSegment(points[from], points[to], points[i]);
      if (dist > bestD) {
        bestD = dist;
        best = i;
      }
    }
    if (best >= 0) {
      keep[best] = true;
      stack.push([from, best], [best, to]);
    }
  }
  return points.filter((_, index) => keep[index]);
}

function offSegment(a: LatLng, b: LatLng, point: LatLng): number {
  const lat0 = (((a.lat + b.lat) / 2) * Math.PI) / 180;
  const x = (lng: number) => lng * Math.cos(lat0) * 111_320;
  const y = (lat: number) => lat * 110_540;
  const ax = x(a.lng);
  const ay = y(a.lat);
  const bx = x(b.lng);
  const by = y(b.lat);
  const px = x(point.lng);
  const py = y(point.lat);
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
  return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
}

function dedupe(points: LatLng[]): LatLng[] {
  const out: LatLng[] = [];
  for (const point of points) {
    const prev = out[out.length - 1];
    if (prev && prev.lat === point.lat && prev.lng === point.lng) continue;
    out.push(point);
  }
  return out;
}

function round(n: number): number {
  return Math.round(n * 1e5) / 1e5;
}

async function report(file: string, label: string): Promise<void> {
  try {
    const line = JSON.parse(await readFile(file, "utf8")) as number[][];
    let maxStep = 0;
    for (let i = 1; i < line.length; i++) {
      const step = haversine(
        { lat: line[i - 1][0], lng: line[i - 1][1] },
        { lat: line[i][0], lng: line[i][1] },
      );
      if (step > maxStep) maxStep = step;
    }
    console.log(`${label}: ${line.length} points, maxStep=${Math.round(maxStep)}m`);
  } catch {
    console.warn(`${label}: missing ${path.basename(file)}`);
  }
}

async function loadDb(): Promise<EtaDb> {
  const file = path.join(CACHE, "routeFareList.min.json");
  const text = await cachedText(file, HKBUS);
  const db = JSON.parse(text) as EtaDb;
  try {
    const pack = JSON.parse(await readFile(TRAM_PACK, "utf8")) as TramPack;
    return mergeTram(db, pack);
  } catch {
    console.warn("tram pack missing; tram shapes skipped");
    return db;
  }
}

async function readWaysFile(file: string): Promise<Way[] | null> {
  try {
    if ((await stat(file)).size > 1000) {
      return JSON.parse(await readFile(file, "utf8")) as Way[];
    }
  } catch {
    /* missing */
  }
  return null;
}

async function loadWays(): Promise<Way[]> {
  const rail = await loadNamedWays(WAYS_CACHE, WAYS_SNAPSHOT, RAIL_QUERY);
  const tram = await loadNamedWays(TRAM_WAYS_CACHE, TRAM_WAYS_SNAPSHOT, TRAM_QUERY);
  return [...rail, ...tram];
}

async function loadNamedWays(cache: string, snapshot: string | null, query: string): Promise<Way[]> {
  const cached = (await readWaysFile(cache)) ?? (snapshot ? await readWaysFile(snapshot) : null);
  if (cached) return cached;
  if (process.env.VERCEL) {
    console.warn(`rail shapes skipped on Vercel: no OSM ways snapshot (${path.basename(cache)})`);
    return [];
  }
  const body = await fetchOverpass(query);
  if (!body) return [];
  const ways = waysFromOverpass(body);
  await mkdir(path.dirname(cache), { recursive: true });
  await writeFile(cache, JSON.stringify(ways));
  return ways;
}

function waysFromOverpass(body: {
  elements?: Array<{ tags?: Record<string, string>; geometry?: Array<{ lat: number; lon: number }> }>;
}): Way[] {
  const ways: Way[] = [];
  for (const element of body.elements ?? []) {
    const tags = element.tags ?? {};
    const railway = tags.railway ?? "";
    if (tags.disused === "yes" || tags.abandoned === "yes") continue;
    const raw = `${tags["name:en"] ?? ""} ${tags.name ?? ""}`.trim();
    const name = raw.toLowerCase();
    if (/shenzhen|深圳|people mover|high\s*speed|highspeed|guangzhou|peak\s*tram|纜車/.test(name)) continue;
    const pts = (element.geometry ?? [])
      .map((point) => ({ lat: point.lat, lng: point.lon }))
      .filter((point) => point.lat < 22.555);
    if (pts.length < 2) continue;
    ways.push({ name, railway, pts });
  }
  return ways;
}

async function fetchOverpass(query: string): Promise<{
  elements?: Array<{ tags?: Record<string, string>; geometry?: Array<{ lat: number; lon: number }> }>;
} | null> {
  const headers = {
    Accept: "application/json",
    "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
    "User-Agent": "InstantAboard/1.0 (rail shapes; https://github.com)",
  };
  const form = `data=${encodeURIComponent(query)}`;
  let last = "overpass failed";
  for (const url of OVERPASS) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers,
        body: form,
        signal: AbortSignal.timeout(45_000),
      });
      if (!res.ok) {
        last = `${url} ${res.status}`;
        console.warn(`overpass ${last}`);
        continue;
      }
      return (await res.json()) as {
        elements?: Array<{ tags?: Record<string, string>; geometry?: Array<{ lat: number; lon: number }> }>;
      };
    } catch (err) {
      last = err instanceof Error ? err.message : String(err);
      console.warn(`overpass ${url}: ${last}`);
    }
  }
  console.warn(`overpass skipped: ${last}`);
  return null;
}

async function cachedText(file: string, url: string): Promise<string> {
  try {
    if ((await stat(file)).size > 50) return await readFile(file, "utf8");
  } catch {
    /* download */
  }
  const res = await fetch(url, { signal: AbortSignal.timeout(180_000) });
  if (!res.ok) throw new Error(`${url} ${res.status}`);
  const text = await res.text();
  await writeFile(file, text);
  return text;
}

const isMain = process.argv[1]?.replace(/\\/g, "/").includes("build-rail-shapes");
if (isMain) {
  void buildRailShapes(OUT).catch((err: unknown) => {
    console.error(err);
    process.exitCode = 1;
  });
}
