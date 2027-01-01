"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { LatLng } from "@/lib/geo";
import { clearTutorialPinPad, scrollTutorialPinIntoView } from "@/lib/sheetScroll";
import { saveTutorialStatus, shouldShowTutorial } from "@/lib/storage";
import {
  buildTutorialDummyPin,
  pickTutorialSearchPin,
  STEP,
  TUTORIAL_DUMMY_ID,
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

export function TutorialHost({
  lang,
  splashDone,
  pinsReady,
  db,
  pins,
  origin,
  gps,
  dummyPin,
  setDummyPin,
  setSearchQuery,
  setDemoHold,
  openSaved,
  openDraft,
  closeToHome,
  closeSearch,
  openSearch,
  locate,
  addPin,
  setFilter,
  setLang,
}: {
  lang: Lang;
  splashDone: boolean;
  pinsReady: boolean;
  db: EtaDb | null;
  pins: Pin[];
  origin: LatLng;
  gps: LatLng | null;
  dummyPin: Pin | null;
  setDummyPin: (pin: Pin | null) => void;
  setSearchQuery: (q: string) => void;
  setDemoHold: (on: boolean) => void;
  openSaved: (id: string) => void;
  openDraft: (pin: Pin) => void;
  closeToHome: () => void;
  closeSearch: () => void;
  openSearch: () => void;
  locate: () => void;
  addPin: (pin: Pin) => void;
  setFilter: (filter: "all") => void;
  setLang: (lang: Lang) => void;
}) {
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [searchLabel, setSearchLabel] = useState("");
  const gen = useRef({ n: 0 });
  const backing = useRef(false);
  const searchPin = useRef<Pin | null>(null);
  const openedId = useRef<string | null>(null);
  const startIds = useRef<Set<string>>(new Set());
  const pinsRef = useRef(pins);
  pinsRef.current = pins;
  const dummyRef = useRef(dummyPin);
  dummyRef.current = dummyPin;
  const queryRef = useRef("");
  const closed = useRef(false);

  const finish = useCallback(() => {
    gen.current.n += 1;
    closed.current = true;
    saveTutorialStatus("done");
    setDummyPin(null);
    setDemoHold(false);
    setSearchQuery("");
    queryRef.current = "";
    setBusy(false);
    setStep(0);
    clearTutorialPinPad();
    closeToHome();
  }, [closeToHome, setDemoHold, setDummyPin, setSearchQuery]);

  const firstRealId = () => pinsRef.current.find((p) => p.id !== TUTORIAL_DUMMY_ID)?.id;
  const savedOpenId = () => openedId.current ?? firstRealId();

  const ensureSearchPin = useCallback(
    (database: EtaDb) => {
      if (searchPin.current) {
        queryRef.current = tutorialSearchQuery(database, searchPin.current);
        setSearchLabel(queryRef.current);
        return searchPin.current;
      }
      const pin = pickTutorialSearchPin(database, pinsRef.current, gps);
      searchPin.current = pin;
      queryRef.current = tutorialSearchQuery(database, pin);
      setSearchLabel(queryRef.current);
      return pin;
    },
    [gps],
  );

  useEffect(() => {
    if (closed.current || !shouldShowTutorial() || !splashDone || !pinsReady || !db || step !== 0) return;
    saveTutorialStatus("pending");
    startIds.current = new Set(pins.map((p) => p.id));
    setFilter("all");
    setStep(STEP.lang);
  }, [splashDone, pinsReady, db, step, pins, setFilter]);

  const starredId = pins.find((p) => !startIds.current.has(p.id) && p.id !== TUTORIAL_DUMMY_ID)?.id ?? null;

  const restore = useCallback(
    async (next: number) => {
      if (!db) return;
      const mine = ++gen.current.n;
      try {
        if (next === STEP.lang || next === STEP.open) {
          setDummyPin(null);
          setDemoHold(false);
          setSearchQuery("");
          closeToHome();
          setFilter("all");
        } else if (next === STEP.search) {
          setDummyPin(null);
          setDemoHold(false);
          setSearchQuery("");
          closeSearch();
          setFilter("all");
          const id = savedOpenId();
          if (id) openSaved(id);
        } else if (next === STEP.pick) {
          setDummyPin(null);
          setDemoHold(false);
          ensureSearchPin(db);
          openSearch();
          setSearchQuery(queryRef.current);
        } else if (next === STEP.star) {
          setDummyPin(null);
          setDemoHold(false);
          closeSearch();
          if (starredId) openSaved(starredId);
          else {
            const pin = searchPin.current ?? ensureSearchPin(db);
            if (pin) openDraft(pin);
          }
        } else if (next === STEP.home) {
          setDummyPin(null);
          setDemoHold(false);
          setSearchQuery("");
          closeToHome();
          setFilter("all");
        } else if (next === STEP.dummy) {
          setSearchQuery("");
          closeToHome();
          setFilter("all");
          const dummy = dummyRef.current ?? buildTutorialDummyPin(db, pinsRef.current, origin);
          if (dummy) setDummyPin(dummy);
          setDemoHold(false);
          await sleep(400, gen.current, mine);
          setDemoHold(true);
        } else if (next === STEP.locate) {
          setDummyPin(null);
          setDemoHold(false);
          const id = starredId ?? firstRealId();
          if (id) openSaved(id);
          else if (searchPin.current) openDraft(searchPin.current);
          await sleep(400, gen.current, mine);
          locate();
        }
      } catch {
        /* aborted */
      }
    },
    [
      closeSearch,
      closeToHome,
      db,
      ensureSearchPin,
      locate,
      openDraft,
      openSaved,
      openSearch,
      origin,
      setDemoHold,
      setDummyPin,
      setFilter,
      setSearchQuery,
      starredId,
    ],
  );

  const enter = useCallback(
    async (next: number) => {
      if (!db) return;
      const mine = ++gen.current.n;
      try {
        if (next === STEP.search) {
          ensureSearchPin(db);
        } else if (next === STEP.home) {
          setSearchQuery("");
          closeToHome();
          setFilter("all");
        } else if (next === STEP.dummy) {
          const dummy = dummyRef.current ?? buildTutorialDummyPin(db, pinsRef.current, origin);
          if (dummy) setDummyPin(dummy);
          setDemoHold(false);
          await sleep(400, gen.current, mine);
          setDemoHold(true);
        } else if (next === STEP.locate) {
          setDummyPin(null);
          setDemoHold(false);
          const id = starredId ?? firstRealId();
          if (id) openSaved(id);
          else if (searchPin.current) openDraft(searchPin.current);
          await sleep(400, gen.current, mine);
          locate();
        }
      } catch {
        /* aborted */
      }
    },
    [closeToHome, db, ensureSearchPin, locate, openDraft, openSaved, origin, setDemoHold, setDummyPin, setFilter, setSearchQuery, starredId],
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
    if (step !== STEP.home || !starredId) return;
    let alive = true;
    const reveal = () => {
      if (!alive) return false;
      return scrollTutorialPinIntoView(starredId);
    };
    if (reveal()) return;
    const timer = window.setInterval(() => {
      if (reveal()) window.clearInterval(timer);
    }, 50);
    const stop = window.setTimeout(() => window.clearInterval(timer), 2000);
    return () => {
      alive = false;
      window.clearInterval(timer);
      window.clearTimeout(stop);
    };
  }, [step, starredId]);

  useEffect(() => {
    if (step === STEP.home) return;
    clearTutorialPinPad();
  }, [step]);

  const onNext = async () => {
    if (busy || !db) return;
    if (step >= TUTORIAL_STEPS) {
      finish();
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
        if (!click('.chip-star[aria-pressed="false"]') && pin) {
          addPin({ ...pin, id: crypto.randomUUID() });
        }
      } else if (step === STEP.dummy) {
        if (!click('[data-tut="dummy-pin"] .pin-del-x')) {
          setDummyPin(null);
          setDemoHold(false);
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

  const selector =
    step === STEP.lang
      ? null
      : step === STEP.open
        ? '[data-tut="saved-pin"]'
        : step === STEP.search
          ? ".route-eta-card"
          : step === STEP.pick
            ? '[data-tut="search-hit"]'
            : step === STEP.star
              ? '[data-tut="star"]'
              : step === STEP.home
                ? starredId
                  ? `[data-tut-pin="${CSS.escape(starredId)}"]`
                  : '[data-tut="saved-pin"]'
                : step === STEP.dummy
                  ? '[data-tut="dummy-pin"]'
                  : '[data-tut="locate"]';

  return (
    <TutorialOverlay
      lang={lang}
      step={step}
      selector={selector}
      searchQuery={searchLabel || tutorialSearchQuery(db, searchPin.current)}
      onPrev={onPrev}
      onNext={() => void onNext()}
      onPickLang={onPickLang}
    />
  );
}
