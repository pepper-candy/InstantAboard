import { isSameWatchPin, nearestStop } from "./nearest";
import { t } from "./i18n";
import { companyMode } from "./mode";
import { nearbyPlaces } from "./stopIndex";
import type { Company, EtaDb, Lang, Pin } from "./types";
import { HANG_HAU, type LatLng } from "./geo";

export const TUTORIAL_DUMMY_ID = "ia.tut.dummy";
export const TUTORIAL_STEPS = 8;
export const TUTORIAL_SEARCH = "792M";
export const TUTORIAL_TYPE_MS = 250;
export const TUTORIAL_TYPE_TAIL_MS = 1000;
export const TUTORIAL_SEARCH_PAUSE_MS = 900;

export const STEP = {
  lang: 1,
  open: 2,
  search: 3,
  pick: 4,
  star: 5,
  home: 6,
  dummy: 7,
  locate: 8,
} as const;

export type TutorialCopy = {
  title: string;
  body: string;
  next: string;
  prev: string;
};

const COPY: Array<{ title: [string, string]; body: [string, string] }> = [
  {
    title: ["Choose your language", "選擇語言"],
    body: ["Tap EN or 繁 at the bottom to switch.", "輕觸下方的 EN 或 繁 來切換。"],
  },
  {
    title: ["Open a saved card", "打開收藏"],
    body: ["Tap a starred card to see the route and its stops.", "輕觸收藏卡片，查看路線與沿途車站。"],
  },
  {
    title: ["Search a route", "搜尋路線"],
    body: ["Type a route number — here we look up {q}.", "輸入路線編號。這裏會搜尋 {q}。"],
  },
  {
    title: ["Pick a result", "選擇結果"],
    body: ["Tap a search result to open that route.", "輕觸搜尋結果，開啟該路線。"],
  },
  {
    title: ["Star the route", "收藏路線"],
    body: ["The star on the route page saves it to your board.", "路線頁上的星星會把它加到時間板。"],
  },
  {
    title: ["Back on the board", "回到時間板"],
    body: ["The new starred card now sits on the front page.", "新收藏已出現在首頁時間板上。"],
  },
  {
    title: ["Hold to delete", "長按刪除"],
    body: [
      "Press and hold a card, then DELETE. This practice card is not one of your real pins.",
      "長按卡片，再按「刪除」。這張練習卡不是你的真實收藏。",
    ],
  },
  {
    title: ["Locate the closest stop", "定位最近車站"],
    body: ["Locate jumps the map and selects the stop nearest to you.", "輕觸定位，地圖會跳到最接近你的車站。"],
  },
];

export function tutorialCopy(lang: Lang, step: number, searchQuery = TUTORIAL_SEARCH): TutorialCopy {
  const row = COPY[Math.max(0, Math.min(COPY.length, step) - 1)] ?? COPY[0];
  const q = searchQuery.trim() || TUTORIAL_SEARCH;
  return {
    title: t(lang, row.title[0], row.title[1]),
    body: t(lang, row.body[0], row.body[1]).replaceAll("{q}", q),
    next: t(lang, step >= TUTORIAL_STEPS ? "Done" : "Next", step >= TUTORIAL_STEPS ? "完成" : "下一步"),
    prev: t(lang, "Previous", "上一步"),
  };
}

function preferCtb792M(route: { route: string; co: Company[] }): boolean {
  return route.route.toUpperCase() === TUTORIAL_SEARCH && route.co.includes("ctb");
}

function pinFromRoute(
  db: EtaDb,
  routeId: string,
  route: (typeof db.routeList)[string],
  company: Company,
  at: LatLng,
): Pin | null {
  const near = nearestStop(db, route, company, at);
  if (!near) return null;
  return {
    id: crypto.randomUUID(),
    routeId,
    company,
    stopId: near.stopId,
    stopSeq: near.stopSeq,
    auto: true,
  };
}

function backup792M(db: EtaDb, pins: Pin[], at: LatLng): Pin | null {
  const ranked = Object.entries(db.routeList)
    .filter(([, route]) => preferCtb792M(route) || route.route.toUpperCase() === TUTORIAL_SEARCH)
    .sort((a, b) => Number(preferCtb792M(b[1])) - Number(preferCtb792M(a[1])));
  for (const [routeId, route] of ranked) {
    const company = route.co.includes("ctb") ? "ctb" : route.co[0];
    if (!company) continue;
    const pin = pinFromRoute(db, routeId, route, company, at);
    if (!pin) continue;
    if (pins.some((p) => isSameWatchPin(db, p, pin))) continue;
    return pin;
  }
  for (const [routeId, route] of ranked) {
    const company = route.co.includes("ctb") ? "ctb" : route.co[0];
    if (!company) continue;
    const pin = pinFromRoute(db, routeId, route, company, at);
    if (pin) return pin;
  }
  return null;
}

/** Nearby bus/minibus when real GPS exists; 792M if not. Never uses Hang Hau as “here”. */
export function pickTutorialSearchPin(db: EtaDb, pins: Pin[], gps: LatLng | null): Pin | null {
  const fallbackAt = gps ?? HANG_HAU;
  if (!gps) return backup792M(db, pins, fallbackAt);

  const unsaved: Pin[] = [];
  const saved: Pin[] = [];
  const seen = new Set<string>();
  for (const place of nearbyPlaces(db, gps, "all", [], [], [])) {
    if (place.mode !== "bus" && place.mode !== "minibus") continue;
    for (const leg of place.routes) {
      const mode = companyMode(leg.company);
      if (mode !== "bus" && mode !== "minibus") continue;
      if (seen.has(leg.routeId)) continue;
      const route = db.routeList[leg.routeId];
      if (!route) continue;
      const pin = pinFromRoute(db, leg.routeId, route, leg.company, gps);
      if (!pin) continue;
      seen.add(leg.routeId);
      if (pins.some((p) => isSameWatchPin(db, p, pin))) saved.push(pin);
      else unsaved.push(pin);
    }
  }
  const pool = unsaved.length ? unsaved : saved;
  if (pool.length) return pool[Math.floor(Math.random() * pool.length)] ?? null;
  return backup792M(db, pins, gps);
}

export function tutorialSearchQuery(db: EtaDb | null, pin: Pin | null): string {
  if (!pin || !db) return TUTORIAL_SEARCH;
  return db.routeList[pin.routeId]?.route.trim() || TUTORIAL_SEARCH;
}

const DUMMY_PREFER: Array<{ route: string; company: Company }> = [
  { route: "1", company: "kmb" },
  { route: "104", company: "kmb" },
  { route: "6", company: "kmb" },
  { route: "11", company: "kmb" },
];

/** In-memory practice pin. Never written to ia.v1.pins. */
export function buildTutorialDummyPin(db: EtaDb, pins: Pin[], origin: LatLng): Pin | null {
  const blocked = new Set(pins.map((p) => `${p.routeId}:${p.stopId}`));
  const tryMake = (routeId: string, route: (typeof db.routeList)[string], company: Company): Pin | null => {
    const near = nearestStop(db, route, company, origin);
    if (!near) return null;
    const key = `${routeId}:${near.stopId}`;
    if (blocked.has(key)) return null;
    if (pins.some((p) => isSameWatchPin(db, p, { ...p, routeId, company, stopId: near.stopId, stopSeq: near.stopSeq }))) {
      return null;
    }
    return {
      id: TUTORIAL_DUMMY_ID,
      routeId,
      company,
      stopId: near.stopId,
      stopSeq: near.stopSeq,
      auto: false,
    };
  };
  for (const spec of DUMMY_PREFER) {
    const hit = Object.entries(db.routeList).find(
      ([, route]) => route.route.toUpperCase() === spec.route && route.co.includes(spec.company),
    );
    if (!hit) continue;
    const pin = tryMake(hit[0], hit[1], spec.company);
    if (pin) return pin;
  }
  for (const [routeId, route] of Object.entries(db.routeList)) {
    const company = route.co.find((co) => co === "kmb" || co === "ctb" || co === "gmb");
    if (!company) continue;
    if (preferCtb792M(route) || route.route.toUpperCase() === "91M") continue;
    const pin = tryMake(routeId, route, company);
    if (pin) return pin;
  }
  return null;
}

export function isTutorialDummy(id: string): boolean {
  return id === TUTORIAL_DUMMY_ID || id.startsWith("ia.tut.");
}
