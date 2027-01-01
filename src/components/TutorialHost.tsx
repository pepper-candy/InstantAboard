"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { LatLng } from "@/lib/geo";
import { isSameWatchPin } from "@/lib/nearest";
import { clearTutorialPinPad, scrollTutorialPinIntoView, tutorialPinClearlyVisible } from "@/lib/sheetScroll";
import { saveTutorialStatus, shouldShowTutorial } from "@/lib/storage";
import {
  pickTutorialSearchPin,
  STEP,
  TUTORIAL_ARM_DELETE_EVENT,
  TUTORIAL_SEARCH_PAUSE_MS,
  TUTORIAL_STEPS,
  TUTORIAL_TYPE_MS,
  TUTORIAL_TYPE_TAIL_MS,
  tutorialSearchQuery,
} from "@/lib/tutorial";
import type { EtaDb, Lang, Pin } from "@/lib/types";
import { TutorialOverlay } from "./TutorialOverlay";

function sleep(ms: number, gen: { n: number }, mine: number): Promise<void> {
  return new Promise((resolve, reject) => {
    window.setTimeout(() => {
      if (gen.n !== mine) reject(new Error("abort"));
      else resolve();
    }, ms);
  });
}

function click(selector: string): boolean {
  const el = document.querySelector(selector);
  if (!(el instanceof HTMLElement)) return false;
  el.click();
  return true;
}

const TUT_DEL_PRESS_MS = 140;
const TUT_DEL_SETTLE_MS = 280;

function pressDeleteButton(el: HTMLElement, type: "pointerdown" | "pointerup") {
  const box = el.getBoundingClientRect();
  const x = box.left + Math.max(1, box.width) / 2;
  const y = box.top + Math.max(1, box.height) / 2;
  el.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      composed: true,
      pointerId: 1,
      pointerType: "mouse",
      isPrimary: true,
      button: 0,
      buttons: type === "pointerdown" ? 1 : 0,
      clientX: x,
      clientY: y,
    }),
  );
}

async function confirmTutorialDelete(
  id: string,
  gen: { n: number },
  mine: number,
): Promise<boolean> {
  const cardSel = `[data-tut-pin="${CSS.escape(id)}"]`;
  const card = document.querySelector(cardSel);
  if (card instanceof HTMLElement) {
    card.dispatchEvent(new Event(TUTORIAL_ARM_DELETE_EVENT));
  }
  let btn: HTMLElement | null = null;
  const deadline = Date.now() + 700;
  while (Date.now() < deadline) {
    const node = document.querySelector(`${cardSel} .pin-del.is-ready .pin-del-x`);
    if (node instanceof HTMLElement) {
      btn = node;
      break;
    }
    await sleep(40, gen, mine);
  }
  if (!btn) {
    const node = document.querySelector(`${cardSel} .pin-del-x`);
    btn = node instanceof HTMLElement ? node : null;
  }
  if (!btn) return false;
  btn.classList.add("is-press");
  pressDeleteButton(btn, "pointerdown");
  await sleep(TUT_DEL_PRESS_MS, gen, mine);
  pressDeleteButton(btn, "pointerup");
  btn.classList.remove("is-press");
  btn.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
  await sleep(TUT_DEL_SETTLE_MS, gen, mine);
  return true;
}

function holeSelector(step: number, starredId: string | null, hasSaved: boolean): string | null {
  switch (step) {
    case STEP.lang:
      return null;
    case STEP.open:
      return hasSaved ? '[data-tut="saved-pin"]' : null;
    case STEP.board:
      return '[data-tut="board"]';
    case STEP.add:
      return '[data-tut="add"]';
    case STEP.search:
      return '[data-tut="search"]';
    case STEP.pick:
      return '[data-tut="search-hit"]';
    case STEP.locate:
      return '[data-tut="locate"]';
    case STEP.star:
      return '[data-tut="star"]';
    case STEP.home:
    case STEP.remove:
      return starredId ? `[data-tut-pin="${CSS.escape(starredId)}"]` : null;
    case STEP.done:
      return null;
    default:
      return null;
  }
}

export function TutorialHost({
  lang,
  splashDone,
  pinsReady,
  db,
  pins,
  origin,
  gps,
  setSearchQuery,
  setHoldPin,
  openSaved,
  openDraft,
  closeToHome,
  closeSearch,
  openSearch,
  locate,
  addPin,
  removePin,
  setFilter,
  setLang,
  raiseBoard,
  watchboardPending,
  replayToken = 0,
}: {
  lang: Lang;
  splashDone: boolean;
  pinsReady: boolean;
  db: EtaDb | null;
  pins: Pin[];
  origin: LatLng;
  gps: LatLng | null;
  setSearchQuery: (q: string) => void;
  setHoldPin: (id: string | null) => void;
  openSaved: (id: string) => void;
  openDraft: (pin: Pin) => void;
  closeToHome: () => void;
  closeSearch: () => void;
  openSearch: () => void;
  locate: () => void;
  addPin: (pin: Pin) => void;
  removePin: (id: string) => void;
  setFilter: (filter: "all") => void;
  setLang: (lang: Lang) => void;
  raiseBoard: () => void;
  watchboardPending: boolean;
  replayToken?: number;
}) {
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [searchLabel, setSearchLabel] = useState("");
  const [starredId, setStarredId] = useState<string | null>(null);
  const gen = useRef({ n: 0 });
  const backing = useRef(false);
  const searchPin = useRef<Pin | null>(null);
  const openedId = useRef<string | null>(null);
  const startIds = useRef<Set<string>>(new Set());
  const started = useRef(false);
  const pinsRef = useRef(pins);
  pinsRef.current = pins;
  const queryRef = useRef("");
  const closed = useRef(false);
  const raiseRef = useRef(raiseBoard);
  raiseRef.current = raiseBoard;

  const finish = useCallback(() => {
    gen.current.n += 1;
    closed.current = true;
    saveTutorialStatus("done");
    setHoldPin(null);
    setSearchQuery("");
    queryRef.current = "";
    setBusy(false);
    setStep(0);
    clearTutorialPinPad();
    closeToHome();
  }, [closeToHome, setHoldPin, setSearchQuery]);

  const firstRealId = () => pinsRef.current[0]?.id;
  const savedOpenId = () => openedId.current ?? firstRealId();

  const ensureSearchPin = useCallback(
    (database: EtaDb) => {
      if (searchPin.current) {
        queryRef.current = tutorialSearchQuery(database, searchPin.current);
        setSearchLabel(queryRef.current);
        return searchPin.current;
      }
      const pin = pickTutorialSearchPin(database, pinsRef.current, gps, origin);
      searchPin.current = pin;
      queryRef.current = tutorialSearchQuery(database, pin);
      setSearchLabel(queryRef.current);
      return pin;
    },
    [gps, origin],
  );

  useEffect(() => {
    if (
      closed.current ||
      !shouldShowTutorial() ||
      !splashDone ||
      !pinsReady ||
      watchboardPending ||
      !db ||
      step !== 0
    ) {
      return;
    }
    saveTutorialStatus("pending");
    startIds.current = new Set(pins.map((p) => p.id));
    started.current = true;
    setStarredId(null);
    setFilter("all");
    setStep(STEP.lang);
    raiseRef.current();
  }, [splashDone, pinsReady, watchboardPending, db, step, pins, setFilter]);

  useEffect(() => {
    if (replayToken < 1) return;
    closed.current = false;
    gen.current.n += 1;
    backing.current = false;
    setBusy(false);
    setHoldPin(null);
    setSearchQuery("");
    queryRef.current = "";
    searchPin.current = null;
    openedId.current = null;
    setSearchLabel("");
    started.current = true;
    startIds.current = new Set(pinsRef.current.map((p) => p.id));
    setStarredId(null);
    saveTutorialStatus("pending");
    setFilter("all");
    closeToHome();
    setStep(STEP.lang);
    raiseRef.current();
  }, [replayToken, closeToHome, setFilter, setHoldPin, setSearchQuery]);

  useEffect(() => {
    if (!started.current || step < STEP.star) return;
    setStarredId((cur) => {
      if (cur && pins.some((p) => p.id === cur)) {
        const pin = pins.find((p) => p.id === cur);
        if (pin) searchPin.current = pin;
        return cur;
      }
      const extra = pins.find((p) => !startIds.current.has(p.id));
      if (extra) {
        searchPin.current = extra;
        return extra.id;
      }
      if (cur && step >= STEP.remove) return cur;
      return null;
    });
  }, [pins, step]);

  const restore = useCallback(
    async (next: number) => {
      if (!db) return;
      const mine = ++gen.current.n;
      try {
        setHoldPin(null);
        if (next === STEP.lang || next === STEP.open || next === STEP.add || next === STEP.home) {
          setSearchQuery("");
          closeToHome();
          setFilter("all");
          await sleep(80, gen.current, mine);
          raiseBoard();
        } else if (next === STEP.board) {
          setSearchQuery("");
          closeSearch();
          setFilter("all");
          const id = savedOpenId();
          if (id) openSaved(id);
        } else if (next === STEP.search) {
          ensureSearchPin(db);
          openSearch();
          setSearchQuery(queryRef.current);
        } else if (next === STEP.pick) {
          ensureSearchPin(db);
          openSearch();
          setSearchQuery(queryRef.current);
        } else if (next === STEP.locate || next === STEP.star) {
          closeSearch();
          if (starredId) openSaved(starredId);
          else {
            const pin = searchPin.current ?? ensureSearchPin(db);
            if (pin) openDraft(pin);
          }
          if (next === STEP.locate) {
            await sleep(400, gen.current, mine);
            locate();
          }
        } else if (next === STEP.remove) {
          const pin = searchPin.current;
          const id = starredId ?? pin?.id ?? null;
          if (pin && id && !pinsRef.current.some((p) => p.id === id)) {
            const restored = { ...pin, id };
            searchPin.current = restored;
            setStarredId(id);
            addPin(restored);
          }
          setSearchQuery("");
          closeToHome();
          setFilter("all");
          await sleep(80, gen.current, mine);
          raiseBoard();
          await sleep(400, gen.current, mine);
          if (id) setHoldPin(id);
        }
      } catch {
        /* aborted */
      }
    },
    [
      addPin,
      closeSearch,
      closeToHome,
      db,
      ensureSearchPin,
      locate,
      openDraft,
      openSaved,
      openSearch,
      raiseBoard,
      setFilter,
      setHoldPin,
      setSearchQuery,
      starredId,
    ],
  );

  const enter = useCallback(
    async (next: number) => {
      if (!db) return;
      const mine = ++gen.current.n;
      try {
        if (next === STEP.open || next === STEP.add) {
          raiseBoard();
        } else if (next === STEP.search) {
          ensureSearchPin(db);
        } else if (next === STEP.locate) {
          await sleep(400, gen.current, mine);
          locate();
        } else if (next === STEP.home) {
          setSearchQuery("");
          closeToHome();
          setFilter("all");
          setHoldPin(null);
          await sleep(80, gen.current, mine);
          raiseBoard();
        } else if (next === STEP.remove) {
          setSearchQuery("");
          closeToHome();
          setFilter("all");
          await sleep(80, gen.current, mine);
          raiseBoard();
          await sleep(400, gen.current, mine);
          if (starredId) setHoldPin(starredId);
        }
      } catch {
        /* aborted */
      }
    },
    [closeToHome, db, ensureSearchPin, locate, raiseBoard, setFilter, setHoldPin, setSearchQuery, starredId],
  );

  useEffect(() => {
    if (step < 1) return;
    if (backing.current) {
      backing.current = false;
      return;
    }
    void enter(step);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

  useEffect(() => {
    const showPin =
      step === STEP.lang ||
      step === STEP.open ||
      step === STEP.add ||
      step === STEP.home ||
      step === STEP.remove ||
      step === STEP.done;
    document.body.classList.toggle("ia-tut-pin", showPin);
    if (showPin) raiseRef.current();
    return () => document.body.classList.remove("ia-tut-pin");
  }, [step]);

  useEffect(() => {
    if ((step !== STEP.home && step !== STEP.remove) || !starredId) return;
    let alive = true;
    const reveal = () => {
      if (!alive) return false;
      raiseRef.current();
      return scrollTutorialPinIntoView(starredId) || tutorialPinClearlyVisible(starredId);
    };
    if (reveal()) return;
    const timer = window.setInterval(() => {
      if (reveal()) window.clearInterval(timer);
    }, 50);
    const stop = window.setTimeout(() => window.clearInterval(timer), 3000);
    return () => {
      alive = false;
      window.clearInterval(timer);
      window.clearTimeout(stop);
    };
  }, [step, starredId, raiseBoard]);

  useEffect(() => {
    if (step === STEP.home || step === STEP.remove) return;
    clearTutorialPinPad();
  }, [step]);

  const onNext = async () => {
    if (busy || !db) return;
    if (step >= TUTORIAL_STEPS) {
      finish();
      return;
    }
    if (step === STEP.remove) {
      const mine = ++gen.current.n;
      setBusy(true);
      let aborted = false;
      try {
        const id = starredId;
        if (id && !startIds.current.has(id)) {
          await confirmTutorialDelete(id, gen.current, mine);
        }
      } catch {
        aborted = true;
      } finally {
        if (!aborted && gen.current.n === mine) {
          const id = starredId;
          if (id && !startIds.current.has(id) && pinsRef.current.some((pin) => pin.id === id)) {
            removePin(id);
          }
          setHoldPin(null);
          setStep((n) => n + 1);
          setBusy(false);
        } else if (gen.current.n === mine) {
          setBusy(false);
        }
      }
      return;
    }
    const mine = ++gen.current.n;
    setBusy(true);
    try {
      if (step === STEP.open) {
        const id = firstRealId();
        if (id) {
          openedId.current = id;
          openSaved(id);
        }
      } else if (step === STEP.board) {
        if (!click('[data-tut="board"]')) closeToHome();
      } else if (step === STEP.add) {
        if (!click('[data-tut="add"]')) openSearch();
      } else if (step === STEP.search) {
        const pin = ensureSearchPin(db);
        searchPin.current = pin;
        const query = tutorialSearchQuery(db, pin);
        queryRef.current = query;
        openSearch();
        await sleep(TUTORIAL_SEARCH_PAUSE_MS, gen.current, mine);
        setSearchQuery("");
        let typed = "";
        for (const ch of query) {
          typed += ch;
          queryRef.current = typed;
          setSearchQuery(typed);
          await sleep(TUTORIAL_TYPE_MS, gen.current, mine);
        }
        await sleep(TUTORIAL_TYPE_TAIL_MS, gen.current, mine);
      } else if (step === STEP.pick) {
        const pin = searchPin.current ?? ensureSearchPin(db);
        searchPin.current = pin;
        if (pin) openDraft(pin);
      } else if (step === STEP.star) {
        const pin = searchPin.current;
        const already = Boolean(pin && pinsRef.current.some((p) => isSameWatchPin(db, p, pin)));
        if (!already) {
          const before = new Set(pinsRef.current.map((p) => p.id));
          if (!click('.chip-star[aria-pressed="false"]') && pin) {
            const id = crypto.randomUUID();
            const starred = { ...pin, id };
            searchPin.current = starred;
            setStarredId(id);
            addPin(starred);
          } else {
            const deadline = Date.now() + 1200;
            while (Date.now() < deadline) {
              await sleep(50, gen.current, mine);
              const extra = pinsRef.current.find((p) => !before.has(p.id) && !startIds.current.has(p.id));
              if (extra) {
                searchPin.current = extra;
                setStarredId(extra.id);
                break;
              }
            }
          }
        } else if (pin) {
          const existing = pinsRef.current.find((p) => isSameWatchPin(db, p, pin));
          if (existing) {
            searchPin.current = existing;
            setStarredId(existing.id);
          }
        }
      }
      setStep((n) => n + 1);
    } catch {
      /* aborted */
    } finally {
      if (gen.current.n === mine) setBusy(false);
    }
  };

  const onPrev = () => {
    if (step <= 1) return;
    const prev = step - 1;
    gen.current.n += 1;
    backing.current = true;
    setBusy(true);
    void restore(prev).finally(() => {
      setBusy(false);
    });
    setStep(prev);
  };

  const onPickLang = (next: Lang) => {
    setLang(next);
    void onNext();
  };

  if (step < 1) return null;

  return (
    <TutorialOverlay
      lang={lang}
      step={step}
      selector={holeSelector(step, starredId, pins.length > 0)}
      searchQuery={searchLabel || tutorialSearchQuery(db, searchPin.current)}
      onPrev={onPrev}
      onNext={() => void onNext()}
      onPickLang={onPickLang}
    />
  );
}
