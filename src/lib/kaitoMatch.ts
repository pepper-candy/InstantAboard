/**
 * Attach kaito timetable rows to a pier by place name.
 * Aliases and scoring rules: docs/kaito-pier-matching.md
 */
import type { KaitoScheduleRow, KaitoStop } from "./extras";
import type { Terminal } from "./types";

export type KaitoSailRow = Exclude<KaitoScheduleRow, { type: "note" }>;

export type KaitoMatchStop = {
  id: string;
  name: Terminal;
};

/**
 * Stop-scoped extra names. Only when timetable / boarding / title / geo
 * wording shows that the label is this same landing, not a nearby pier.
 */
export const KAITO_STOP_ALIASES: Record<string, string[]> = {
  // SKW 6 / SKW 9. TD boarding is 筲箕灣避風塘十號梯台; title and 開出 say 西灣河.
  "101351": ["西灣河", "Sai Wan Ho"],
  // TP 19. TD boarding is 沙田77區梯台; title, fare, and 開出 say 大水坑.
  "80000011": ["大水坑", "Tai Shui Hang"],
  // SKW 6 / SKW 7 public pier. Timetable 東龍島 / 東龍洲 spelling.
  "101352": ["東龍島", "Tung Lung Island"],
  // SKW 6 north pier. Same 東龍島 開出 column as the public pier; user asked
  // for those island departure times here too. A shared-alias tie attaches
  // to both landings and still loses to a higher-scoring name.
  "101327": ["東龍島", "Tung Lung Island"],
};

const WEEKDAY_ONLY =
  /^(星期[一二三四五六日天]|周[一二三四五六日]|週[一二三四五六日]|saturday|sunday|monday|tuesday|wednesday|thursday|friday)$/i;

export function foldPlace(value: string): string {
  return value
    .replace(/[（）()]/g, "")
    .replace(/開.*$/, "")
    .replace(/[@＠#～~].*$/, "")
    .replace(/^由/, "")
    .replace(/\s+/g, "")
    .trim();
}

function rawText(row: KaitoSailRow): string {
  return Array.isArray(row.raw) ? row.raw.join(" ") : (row.raw ?? "");
}

/** Footnotes, 抵達 columns, and 約 arrival clocks are not departures. */
export function isNonDepartureRow(row: KaitoSailRow): boolean {
  const from = (row.from ?? "").replace(/\s+/g, "");
  const raw = rawText(row);
  if (/^抵達|^到达/.test(from) || (/抵達|到达/.test(from) && !/開/.test(from))) return true;
  if (/臨時取消/.test(raw)) return true;
  const rawTrim = raw.trim();
  if (/^約/.test(rawTrim) && !/開/.test(rawTrim)) return true;
  return false;
}

export function kaitoPlaceTexts(row: KaitoSailRow): string[] {
  const raw = rawText(row);
  const texts: string[] = [];
  const push = (value: string | undefined) => {
    const v = (value ?? "").trim();
    if (v) texts.push(v);
  };
  push(row.from);
  const beforeOpen = raw.match(/(.+?)開/);
  if (beforeOpen?.[1]) push(beforeOpen[1]);
  const afterOpenParen = raw.match(/開出?\s*[（(]([^）)]+)/);
  if (afterOpenParen?.[1]) push(afterOpenParen[1]);
  return [...new Set(texts)];
}

function longEnough(token: string): boolean {
  if (/[\u4e00-\u9fff]/.test(token)) return token.length >= 2;
  return token.length >= 3;
}

function stopTokens(stop: KaitoMatchStop): string[] {
  const aliases = KAITO_STOP_ALIASES[stop.id] ?? [];
  const out: string[] = [];
  for (const raw of [stop.name.zh, stop.name.en, ...aliases]) {
    const folded = foldPlace(raw);
    if (folded) out.push(folded);
    const lower = folded.toLowerCase();
    if (lower && lower !== folded) out.push(lower);
  }
  return [...new Set(out)];
}

export function scorePlaceAgainstStop(place: string, stop: KaitoMatchStop): number {
  const folded = foldPlace(place);
  if (!folded || WEEKDAY_ONLY.test(folded) || WEEKDAY_ONLY.test(folded.toLowerCase())) return 0;
  if (/^抵達|^到达/.test(folded)) return 0;
  const p = folded.toLowerCase();
  if (!longEnough(p)) return 0;
  let best = 0;
  for (const token of stopTokens(stop)) {
    if (!longEnough(token)) continue;
    const t = token.toLowerCase();
    if (p === t) best = Math.max(best, 1000 + t.length);
    else if (p.includes(t)) best = Math.max(best, 500 + t.length);
    else if (t.includes(p)) best = Math.max(best, 400 + p.length);
  }
  return best;
}

export function scoreRowAgainstStop(row: KaitoSailRow, stop: KaitoMatchStop): number {
  if (isNonDepartureRow(row)) return 0;
  let best = 0;
  for (const place of kaitoPlaceTexts(row)) {
    best = Math.max(best, scorePlaceAgainstStop(place, stop));
  }
  return best;
}

function foldedAliasesOf(stopId: string): string[] {
  return (KAITO_STOP_ALIASES[stopId] ?? [])
    .map((raw) => foldPlace(raw).toLowerCase())
    .filter((token) => longEnough(token));
}

function sharedAliasTokens(aId: string, bId: string): string[] {
  const other = new Set(foldedAliasesOf(bId));
  return foldedAliasesOf(aId).filter((token) => other.has(token));
}

function placeHitsAlias(place: string, alias: string): boolean {
  const folded = foldPlace(place).toLowerCase();
  if (!folded || !longEnough(folded) || WEEKDAY_ONLY.test(folded) || WEEKDAY_ONLY.test(folded.toLowerCase())) {
    return false;
  }
  return folded === alias || folded.includes(alias) || alias.includes(folded);
}

/** True when this row’s place text is an alias both stops share (SKW 6 東龍島). */
function rowHitsSharedAlias(row: KaitoSailRow, a: KaitoMatchStop, b: KaitoMatchStop): boolean {
  const shared = sharedAliasTokens(a.id, b.id);
  if (!shared.length) return false;
  for (const place of kaitoPlaceTexts(row)) {
    for (const alias of shared) {
      if (placeHitsAlias(place, alias)) return true;
    }
  }
  return false;
}

export function kaitoRowHitsStop(
  row: KaitoSailRow,
  stop: KaitoMatchStop | undefined,
  serviceStops: KaitoMatchStop[],
): boolean {
  if (!stop) return true;
  const mine = scoreRowAgainstStop(row, stop);
  if (mine <= 0) return false;
  const peers = serviceStops.length ? serviceStops : [stop];
  for (const other of peers) {
    if (other.id === stop.id) continue;
    const theirs = scoreRowAgainstStop(row, other);
    if (theirs > mine) return false;
    // Equal scores still refuse, unless both stops share this row’s alias.
    if (theirs === mine && !rowHitsSharedAlias(row, stop, other)) return false;
  }
  return true;
}

export function kaitoMatchStopsOf(stops: KaitoStop[]): KaitoMatchStop[] {
  return stops.map((stop) => ({ id: stop.id, name: stop.name }));
}
