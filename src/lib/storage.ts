import type { Lang, Pin, Settings, Theme } from "./types";

const PINS_KEY = "ia.v1.pins";
const SETTINGS_KEY = "ia.v1.settings";
const SEED_REV_KEY = "ia.v1.seedRev";
const TUTORIAL_KEY = "ia.v1.tutorial";
const INCIDENT_READ_KEY = "ia.v1.incidentRead";

/** Bump when returning users should be offered the refreshed default watchboard once. */
export const WATCHBOARD_SEED_REV = 2;

const defaultSettings = (): Settings => ({
  lang: "zh",
  theme: "dark",
  filter: "all",
  seeded: false,
});

function canUse(): boolean {
  return typeof window !== "undefined" && typeof localStorage !== "undefined";
}

export function loadPins(): Pin[] | null {
  if (!canUse()) return null;
  try {
    const raw = localStorage.getItem(PINS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Pin[];
    if (!Array.isArray(parsed)) return null;
    return parsed.filter((p) => p && typeof p.id === "string" && typeof p.routeId === "string");
  } catch {
    return null;
  }
}

export function savePins(pins: Pin[]): void {
  if (!canUse()) return;
  localStorage.setItem(PINS_KEY, JSON.stringify(pins));
}

export function loadSeedRev(): number {
  if (!canUse()) return 0;
  try {
    const raw = localStorage.getItem(SEED_REV_KEY);
    const n = raw == null ? 0 : Number(raw);
    return Number.isFinite(n) ? n : 0;
  } catch {
    return 0;
  }
}

export function saveSeedRev(rev: number): void {
  if (!canUse()) return;
  localStorage.setItem(SEED_REV_KEY, String(rev));
}

/**
 * True when a seed-revision bump should pause pin saves and show the update dialog.
 *
 * A brand-new visitor has no pins key, no stored seed revision (treated as 0), and
 * has never been marked seeded. Those users get default seeds quietly.
 * Anyone with a saved pin list (including an empty `[]`), a prior seed revision,
 * or settings.seeded still gets the notice so existing pins are not overwritten
 * until they confirm.
 */
export function shouldOfferWatchboardUpdate(stored: Pin[] | null, rev: number, seeded: boolean): boolean {
  if (rev >= WATCHBOARD_SEED_REV) return false;
  return stored != null || rev > 0 || seeded;
}

export function loadSettings(): Settings {
  const base = defaultSettings();
  if (!canUse()) return base;
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) {
      return { ...base, lang: "zh", theme: "dark" };
    }
    const parsed = JSON.parse(raw) as Partial<Settings>;
    return {
      lang: parsed.lang === "en" ? "en" : "zh",
      theme: parsed.theme === "dark" ? "dark" : "light",
      // A fresh open always starts on All.
      filter: "all",
      seeded: Boolean(parsed.seeded),
    };
  } catch {
    return base;
  }
}

export function saveSettings(settings: Settings): void {
  if (!canUse()) return;
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

export function applyTheme(theme: Theme): void {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.theme = theme;
  const color = theme === "light" ? "#efe8dc" : "#12110f";
  let meta = document.querySelector('meta[name="theme-color"]');
  if (!meta) {
    meta = document.createElement("meta");
    meta.setAttribute("name", "theme-color");
    document.head.appendChild(meta);
  }
  meta.setAttribute("content", color);
}

export function applyLang(lang: Lang): void {
  if (typeof document === "undefined") return;
  document.documentElement.lang = lang;
  document.documentElement.dataset.lang = lang;
}

export type TutorialStatus = "done" | "skipped" | "pending";

/** Snapshot before seed/tutorial writes. First client call wins for this page load. */
let firstVisitSnap: boolean | null = null;

export function captureFirstVisit(): boolean {
  if (typeof window === "undefined") return false;
  if (firstVisitSnap != null) return firstVisitSnap;
  if (!canUse()) {
    firstVisitSnap = false;
    return false;
  }
  firstVisitSnap =
    loadPins() == null && !loadSettings().seeded && loadTutorialStatus() == null;
  if (firstVisitSnap) saveTutorialStatus("pending");
  return firstVisitSnap;
}

export function loadTutorialStatus(): TutorialStatus | null {
  if (!canUse()) return null;
  try {
    const raw = localStorage.getItem(TUTORIAL_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { status?: unknown };
    if (parsed.status === "done" || parsed.status === "skipped" || parsed.status === "pending") return parsed.status;
    return null;
  } catch {
    return null;
  }
}

export function saveTutorialStatus(status: TutorialStatus): void {
  if (!canUse()) return;
  localStorage.setItem(TUTORIAL_KEY, JSON.stringify({ status }));
}

/** Show until the user presses Done. Skip / pending / mid-run reload all resume from step 1. */
export function shouldShowTutorial(): boolean {
  const status = loadTutorialStatus();
  if (status === "done") return false;
  if (status === "pending" || status === "skipped") return true;
  return captureFirstVisit();
}

export function loadIncidentReadIds(): string[] {
  if (!canUse()) return [];
  try {
    const raw = localStorage.getItem(INCIDENT_READ_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as { ids?: unknown };
    if (!Array.isArray(parsed.ids)) return [];
    return parsed.ids.filter((id): id is string => typeof id === "string" && id.length > 0);
  } catch {
    return [];
  }
}

export function saveIncidentReadIds(ids: string[]): void {
  if (!canUse()) return;
  const unique = [...new Set(ids.filter(Boolean))];
  localStorage.setItem(INCIDENT_READ_KEY, JSON.stringify({ ids: unique }));
}
