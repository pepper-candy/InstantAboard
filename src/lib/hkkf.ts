import { noteNetworkFailure, noteNetworkOk } from "./online";
import type { RouteListEntry } from "./types";

export type HkkfDirection = "inbound" | "outbound";

export type HkkfEtaRow = {
  route_id?: number | string;
  direction?: string;
  date?: string;
  session_time?: string;
  ETA?: string;
  eta?: string;
};

type HkkfSpec = { routeId: number; direction: HkkfDirection };

const LIVE_TTL_MS = 12_000;
const LIVE_FETCH_TIMEOUT_MS = 10_000;
const cache = new Map<string, { at: number; rows: HkkfEtaRow[] }>();

function fold(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/pier|public|dock|terminus|ferry|渡輪|碼頭|公衆|公眾/gi, "")
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, "");
}

function hits(name: { en?: string; zh?: string }, needles: string[]): boolean {
  const hay = fold(`${name.en ?? ""} ${name.zh ?? ""}`);
  return needles.some((needle) => hay.includes(fold(needle)));
}

/** Official HKKF open-data route ids (KF1–KF4 in the hkbus index). */
const NAMED: Array<{ id: number; a: string[]; b: string[] }> = [
  { id: 1, a: ["central", "中環"], b: ["sok kwu", "索罟"] },
  { id: 2, a: ["central", "中環"], b: ["yung shue", "榕樹"] },
  { id: 3, a: ["central", "中環"], b: ["peng chau", "坪洲"] },
  { id: 4, a: ["peng chau", "坪洲"], b: ["hei ling", "喜靈"] },
];

export function hkkfSpecOf(route: RouteListEntry): HkkfSpec | null {
  const code = /^KF(\d+)$/i.exec(route.route.trim());
  const fromCode = code ? Number(code[1]) : NaN;
  const bound = (route.bound.hkkf ?? "O").slice(0, 1).toUpperCase();
  const direction: HkkfDirection = bound === "I" ? "inbound" : "outbound";
  if (fromCode >= 1 && fromCode <= 4) return { routeId: fromCode, direction };

  for (const row of NAMED) {
    const origA = hits(route.orig, row.a) && hits(route.dest, row.b);
    const origB = hits(route.orig, row.b) && hits(route.dest, row.a);
    if (origA) return { routeId: row.id, direction: "outbound" };
    if (origB) return { routeId: row.id, direction: "inbound" };
  }
  return null;
}

export async function loadHkkfEta(routeId: number, direction: HkkfDirection): Promise<HkkfEtaRow[]> {
  const key = `${routeId}:${direction}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < LIVE_TTL_MS) return hit.rows;
  const url = `https://www.hkkfeta.com/opendata/eta/${routeId}/${direction}`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(LIVE_FETCH_TIMEOUT_MS) });
    noteNetworkOk();
    if (!res.ok) throw new Error(`hkkf ${res.status}`);
    const json = (await res.json()) as { data?: HkkfEtaRow[] };
    const rows = json.data ?? [];
    cache.set(key, { at: Date.now(), rows });
    return rows;
  } catch (err) {
    noteNetworkFailure(err);
    throw err;
  }
}
