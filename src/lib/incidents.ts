import { hktParts } from "./time";
import type { Lang } from "./types";

export type IncidentSource = "td" | "mtr";

export type Incident = {
  id: string;
  source: IncidentSource;
  heading: { en: string; zh: string };
  body: { en: string; zh: string };
  /** Title location. Prefer LOCATION_* over DIRECTION_*. */
  location?: { en: string; zh: string };
  at: string | null;
};

const TD_URL = "https://www.td.gov.hk/en/special_news/trafficnews.xml";
const MTR_PROBES: Array<[string, string]> = [
  ["TWL", "ADM"],
  ["KTL", "DIH"],
  ["EAL", "HUH"],
  ["TKL", "TIK"],
];
const LIVE_FETCH_TIMEOUT_MS = 10_000;

function tag(el: Element, name: string): string {
  return (el.getElementsByTagName(name)[0]?.textContent ?? "").trim();
}

function parseTdXml(xml: string): Incident[] {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  if (doc.querySelector("parsererror")) return [];
  return [...doc.querySelectorAll("message")].flatMap((node) => {
    const id = tag(node, "ID") || tag(node, "INCIDENT_NUMBER");
    const headingEn = tag(node, "INCIDENT_HEADING_EN") || tag(node, "INCIDENT_DETAIL_EN");
    const headingZh = tag(node, "INCIDENT_HEADING_CN") || tag(node, "INCIDENT_DETAIL_CN");
    const locationEn = tag(node, "LOCATION_EN");
    const locationZh = tag(node, "LOCATION_CN");
    const directionEn = tag(node, "DIRECTION_EN");
    const directionZh = tag(node, "DIRECTION_CN");
    const locEn = [locationEn, directionEn].filter(Boolean).join(" · ");
    const locZh = [locationZh, directionZh].filter(Boolean).join(" · ");
    const bodyEn = [tag(node, "CONTENT_EN"), locEn].filter(Boolean).join("\n");
    const bodyZh = [tag(node, "CONTENT_CN"), locZh].filter(Boolean).join("\n");
    if (!id || (!bodyEn && !bodyZh && !headingEn && !headingZh)) return [];
    const titleLocEn = locationEn || locationZh || directionEn || directionZh;
    const titleLocZh = locationZh || locationEn || directionZh || directionEn;
    return [
      {
        id: `td:${id}`,
        source: "td" as const,
        heading: { en: headingEn || "Special traffic news", zh: headingZh || "特別交通消息" },
        body: { en: bodyEn || headingEn, zh: bodyZh || headingZh },
        ...(titleLocEn || titleLocZh ? { location: { en: titleLocEn, zh: titleLocZh } } : {}),
        at: tag(node, "ANNOUNCEMENT_DATE") || null,
      },
    ];
  });
}

function mtrMessageUseful(message: string): boolean {
  const text = message.trim();
  if (!text) return false;
  return !/^(successful|success|ok|n)$/i.test(text);
}

async function liveText(url: string): Promise<string> {
  const res = await fetch(url, { signal: AbortSignal.timeout(LIVE_FETCH_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`${url} ${res.status}`);
  return await res.text();
}

export async function fetchTrafficNews(): Promise<Incident[]> {
  const xml = await liveText(TD_URL);
  return parseTdXml(xml);
}

async function fetchMtrProbe(line: string, sta: string): Promise<Incident | null> {
  const url = `https://rt.data.gov.hk/v1/transport/mtr/getSchedule.php?line=${encodeURIComponent(line)}&sta=${encodeURIComponent(sta)}`;
  const json = JSON.parse(await liveText(url)) as { isdelay?: string; message?: string; status?: number };
  const delay = String(json.isdelay ?? "").toUpperCase() === "Y";
  const message = (json.message ?? "").trim();
  if (!delay && !mtrMessageUseful(message)) return null;
  const text = mtrMessageUseful(message) ? message : "";
  return {
    id: `mtr:${line}:${delay ? "delay" : "msg"}:${text.slice(0, 48) || "delay"}`,
    source: "mtr",
    heading: {
      en: delay ? "MTR delay" : "MTR special arrangement",
      zh: delay ? "港鐵延誤" : "港鐵特別安排",
    },
    body: {
      en: text || "Delay reported on the MTR network.",
      zh: text || "港鐵網絡現有延誤。",
    },
    at: null,
  };
}

export async function fetchMtrAlerts(): Promise<Incident[]> {
  const rows = await Promise.all(MTR_PROBES.map(([line, sta]) => fetchMtrProbe(line, sta).catch(() => null)));
  const seen = new Set<string>();
  const out: Incident[] = [];
  for (const row of rows) {
    if (!row) continue;
    const key = `${row.heading.en}|${row.body.en}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(row);
  }
  return out;
}

export async function fetchIncidents(): Promise<Incident[]> {
  const [td, mtr] = await Promise.all([
    fetchTrafficNews().catch(() => [] as Incident[]),
    fetchMtrAlerts().catch(() => [] as Incident[]),
  ]);
  return [...mtr, ...td];
}

export function incidentHeading(lang: Lang, item: Incident): string {
  return lang === "zh" ? item.heading.zh || item.heading.en : item.heading.en || item.heading.zh;
}

export function incidentTitle(lang: Lang, item: Incident): string {
  const heading = incidentHeading(lang, item);
  const location = item.location
    ? lang === "zh"
      ? item.location.zh || item.location.en
      : item.location.en || item.location.zh
    : "";
  return location ? `${heading} - ${location}` : heading;
}

export function incidentBody(lang: Lang, item: Incident): string {
  return lang === "zh" ? item.body.zh || item.body.en : item.body.en || item.body.zh;
}

export function incidentSourceLabel(lang: Lang, source: IncidentSource): string {
  if (source === "mtr") return lang === "zh" ? "港鐵" : "MTR";
  return lang === "zh" ? "運輸署特別交通消息" : "TD Special Traffic News";
}

const MONTH_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function parseIncidentAt(raw: string): Date | null {
  const s = raw.trim();
  if (!s) return null;
  const direct = Date.parse(s);
  if (!Number.isNaN(direct)) return new Date(direct);
  const iso = Date.parse(s.replace(" ", "T"));
  if (!Number.isNaN(iso)) return new Date(iso);
  const dmy = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  const day = dmy?.[1];
  const month = dmy?.[2];
  const year = dmy?.[3];
  if (day && month && year) {
    const hh = (dmy[4] ?? "00").padStart(2, "0");
    const mm = (dmy[5] ?? "00").padStart(2, "0");
    const ss = (dmy[6] ?? "00").padStart(2, "0");
    const stamp = Date.parse(`${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}T${hh}:${mm}:${ss}+08:00`);
    if (!Number.isNaN(stamp)) return new Date(stamp);
  }
  return null;
}

function incidentAtMs(at: string | null): number | null {
  if (!at) return null;
  const date = parseIncidentAt(at);
  return date ? date.getTime() : null;
}

/** Newest posted notice. Dated items beat undated; undated keep original order. */
export function latestIncident(items: Incident[]): Incident | undefined {
  if (items.length === 0) return undefined;
  let best: Incident | undefined;
  let bestMs = -Infinity;
  for (const item of items) {
    const ms = incidentAtMs(item.at);
    if (ms == null) continue;
    if (!best || ms > bestMs) {
      best = item;
      bestMs = ms;
    }
  }
  return best ?? items[0];
}

/** Posted time from TD `ANNOUNCEMENT_DATE`. Returns null when `at` is missing or unparseable. */
export function incidentPosted(lang: Lang, at: string | null): string | null {
  if (!at) return null;
  const date = parseIncidentAt(at);
  if (!date) return null;
  const p = hktParts(date);
  const clock = `${String(p.hour).padStart(2, "0")}:${String(p.minute).padStart(2, "0")}`;
  if (lang === "zh") return `${p.month}月${p.day}日 ${clock}`;
  return `${p.day} ${MONTH_EN[p.month - 1] ?? ""} ${clock}`.replace(/\s+/g, " ").trim();
}

/** Browser-only mock list via `?ia-mock-incidents=N`. Does not write live feed data. */
export function mockIncidents(count: number): Incident[] {
  const n = Math.max(0, Math.min(40, Math.floor(count)));
  const out: Incident[] = [];
  for (let i = 1; i <= n; i++) {
    const mtr = i % 7 === 0;
    const hour = 7 + Math.floor((i - 1) / 4);
    const minute = ((i - 1) * 11) % 60;
    const at = mtr ? null : `2027-01-01T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00+08:00`;
    out.push({
      id: `mock:${i}`,
      source: mtr ? "mtr" : "td",
      heading: {
        en: mtr ? `MTR special arrangement ${i}` : `Traffic notice ${i}`,
        zh: mtr ? `港鐵特別安排 ${i}` : `交通通告 ${i}`,
      },
      body: {
        en: mtr
          ? "Delay reported on the MTR network."
          : `Mock special traffic news ${i}. This line is for layout testing only.`,
        zh: mtr ? "港鐵網絡現有延誤。" : `模擬特別交通消息 ${i}。此行只用作版面測試。`,
      },
      at,
    });
  }
  return out;
}
