import type { Lang } from "./types";

export type IncidentSource = "td" | "mtr";

export type Incident = {
  id: string;
  source: IncidentSource;
  heading: { en: string; zh: string };
  body: { en: string; zh: string };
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
    const locEn = [tag(node, "LOCATION_EN"), tag(node, "DIRECTION_EN")].filter(Boolean).join(" · ");
    const locZh = [tag(node, "LOCATION_CN"), tag(node, "DIRECTION_CN")].filter(Boolean).join(" · ");
    const bodyEn = [tag(node, "CONTENT_EN"), locEn].filter(Boolean).join("\n");
    const bodyZh = [tag(node, "CONTENT_CN"), locZh].filter(Boolean).join("\n");
    if (!id || (!bodyEn && !bodyZh && !headingEn && !headingZh)) return [];
    return [
      {
        id: `td:${id}`,
        source: "td" as const,
        heading: { en: headingEn || "Special traffic news", zh: headingZh || "特別交通消息" },
        body: { en: bodyEn || headingEn, zh: bodyZh || headingZh },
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

export function incidentTitle(lang: Lang, item: Incident): string {
  return lang === "zh" ? item.heading.zh || item.heading.en : item.heading.en || item.heading.zh;
}

export function incidentBody(lang: Lang, item: Incident): string {
  return lang === "zh" ? item.body.zh || item.body.en : item.body.en || item.body.zh;
}

export function incidentSourceLabel(lang: Lang, source: IncidentSource): string {
  if (source === "mtr") return lang === "zh" ? "港鐵" : "MTR";
  return lang === "zh" ? "運輸署特別交通消息" : "TD Special Traffic News";
}
