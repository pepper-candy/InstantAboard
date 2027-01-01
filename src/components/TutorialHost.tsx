"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { LatLng } from "@/lib/geo";
import { captureFirstVisit, saveTutorialStatus } from "@/lib/storage";
import {
  buildTutorialDummyPin,
  TUTORIAL_DUMMY_ID,
  TUTORIAL_SEARCH,
  TUTORIAL_STEPS,
  tutorialSearchPin,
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
  dummyPin,
  setDummyPin,
  setSearchQuery,
  setDemoHold,
  openSaved,
  openDraft,
  closeToHome,
  openSearch,
  locate,
  addPin,
  setFilter,
}: {
  lang: Lang;
  splashDone: boolean;
  pinsReady: boolean;
  db: EtaDb | null;
  pins: Pin[];
  origin: LatLng;
  dummyPin: Pin | null;
  setDummyPin: (pin: Pin | null) => void;
  setSearchQuery: (q: string) => void;
  setDemoHold: (on: boolean) => void;
  openSaved: (id: string) => void;
  openDraft: (pin: Pin) => void;
  closeToHome: () => void;
  openSearch: () => void;
  locate: () => void;
  addPin: (pin: Pin) => void;
  setFilter: (filter: "all") => void;
}) {
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const gen = useRef({ n: 0 });
  const searchPin = useRef<Pin | null>(null);
  const startIds = useRef<Set<string>>(new Set());
  const pinsRef = useRef(pins);
  pinsRef.current = pins;
  const dummyRef = useRef(dummyPin);
  dummyRef.current = dummyPin;
  const queryRef = useRef("");
  const closed = useRef(false);

  const finish = useCallback(
    (status: "done" | "skipped") => {
      gen.current.n += 1;
      closed.current = true;
      saveTutorialStatus(status);
      setDummyPin(null);
      setDemoHold(false);
      setSearchQuery("");
      queryRef.current = "";
      setBusy(false);
      setStep(0);
      closeToHome();
    },
    [closeToHome, setDemoHold, setDummyPin, setSearchQuery],
  );

  useEffect(() => {
    if (closed.current || !captureFirstVisit() || !splashDone || !pinsReady || !db || step !== 0) return;
    startIds.current = new Set(pins.map((p) => p.id));
    setFilter("all");
    setStep(1);
  }, [splashDone, pinsReady, db, step, pins, setFilter]);

  const starredId = pins.find((p) => !startIds.current.has(p.id) && p.id !== TUTORIAL_DUMMY_ID)?.id ?? null;

  const enter = useCallback(
    async (next: number) => {
      if (!db) return;
      const mine = ++gen.current.n;
      try {
        if (next === 5) {
          setSearchQuery("");
          queryRef.current = "";
          closeToHome();
          setFilter("all");
        } else if (next === 6) {
          const dummy = dummyRef.current ?? buildTutorialDummyPin(db, pinsRef.current, origin);
          if (dummy) setDummyPin(dummy);
          setDemoHold(false);
          await sleep(400, gen.current, mine);
          setDemoHold(true);
        } else if (next === 7) {
          setDummyPin(null);
          setDemoHold(false);
          const id = starredId ?? pinsRef.current.find((p) => p.id !== TUTORIAL_DUMMY_ID)?.id;
          if (id) openSaved(id);
          else if (searchPin.current) openDraft(searchPin.current);
          await sleep(400, gen.current, mine);
          locate();
        }
      } catch {
        /* skipped */
      }
    },
    [closeToHome, db, locate, openDraft, openSaved, origin, setDemoHold, setDummyPin, setFilter, setSearchQuery, starredId],
  );

  useEffect(() => {
    if (step < 1) return;
    void enter(step);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

  const onNext = async () => {
    if (busy || !db) return;
    if (step >= TUTORIAL_STEPS) {
      finish("done");
      return;
    }
    const mine = ++gen.current.n;
    setBusy(true);
    try {
      if (step === 1) {
        const id = pinsRef.current.find((p) => p.id !== TUTORIAL_DUMMY_ID)?.id;
        if (id) openSaved(id);
      } else if (step === 2) {
        openSearch();
        await sleep(900, gen.current, mine);
        queryRef.current = "";
        setSearchQuery("");
        for (const ch of TUTORIAL_SEARCH) {
          queryRef.current += ch;
          setSearchQuery(queryRef.current);
          await sleep(70, gen.current, mine);
        }
      } else if (step === 3) {
        const pin = tutorialSearchPin(db, pinsRef.current, origin);
        searchPin.current = pin;
        if (pin) openDraft(pin);
      } else if (step === 4) {
        const pin = searchPin.current;
        if (!click('.chip-star[aria-pressed="false"]') && pin) {
          addPin({ ...pin, id: crypto.randomUUID() });
        }
      } else if (step === 6) {
        if (!click('[data-tut="dummy-pin"] .pin-del-x')) {
          setDummyPin(null);
          setDemoHold(false);
        }
      }
      setStep((n) => n + 1);
    } catch {
      /* skipped */
    } finally {
      if (gen.current.n === mine) setBusy(false);
    }
  };

  if (step < 1) return null;

  const selector =
    step === 1
      ? '[data-tut="saved-pin"]'
      : step === 2
        ? ".route-eta-card"
        : step === 3
          ? '[data-tut="search-hit"]'
          : step === 4
            ? '[data-tut="star"]'
            : step === 5
              ? starredId
                ? `[data-tut-pin="${CSS.escape(starredId)}"]`
                : '[data-tut="saved-pin"]'
              : step === 6
                ? '[data-tut="dummy-pin"]'
                : '[data-tut="locate"]';

  return (
    <TutorialOverlay lang={lang} step={step} selector={selector} onSkip={() => finish("skipped")} onNext={() => void onNext()} />
  );
}
