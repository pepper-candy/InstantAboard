"use client";

import { useEffect, useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import { STEP, TUTORIAL_STEPS, tutorialCopy } from "@/lib/tutorial";
import type { Lang } from "@/lib/types";

type Hole = { x: number; y: number; w: number; h: number };

function firstVisible(selector: string): HTMLElement | null {
  for (const node of document.querySelectorAll(selector)) {
    if (!(node instanceof HTMLElement)) continue;
    const box = node.getBoundingClientRect();
    if (box.width < 8 || box.height < 8) continue;
    const style = window.getComputedStyle(node);
    if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") continue;
    return node;
  }
  return null;
}

export function TutorialOverlay({
  lang,
  step,
  selector,
  searchQuery,
  onNext,
  onPrev,
}: {
  lang: Lang;
  step: number;
  selector: string | null;
  searchQuery: string;
  onNext: () => void;
  onPrev: () => void;
}) {
  const copy = tutorialCopy(lang, step, searchQuery);
  const [hole, setHole] = useState<Hole | null>(null);
  const [mounted, setMounted] = useState(false);
  const langStep = step === STEP.lang;
  const passThrough = langStep;

  useEffect(() => {
    setMounted(true);
  }, []);

  useLayoutEffect(() => {
    const measure = () => {
      if (!selector) {
        setHole(null);
        return;
      }
      const el = firstVisible(selector);
      if (!el) {
        setHole(null);
        return;
      }
      const box = el.getBoundingClientRect();
      setHole({
        x: box.left - 6,
        y: box.top - 6,
        w: box.width + 12,
        h: box.height + 12,
      });
    };
    measure();
    const id = window.setInterval(measure, 120);
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [selector, step]);

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  const hitTarget = () => {
    if (!selector) return;
    const el = firstVisible(selector);
    el?.click();
  };

  const node = (
    <div className="tut" role="dialog" aria-modal="true" aria-labelledby="tut-title">
      <div className="tut-veil" aria-hidden>
        {hole ? (
          <span
            className={`tut-hole${passThrough ? " is-hit" : ""}`}
            style={{ left: hole.x, top: hole.y, width: hole.w, height: hole.h }}
            onClick={passThrough ? hitTarget : undefined}
          />
        ) : null}
      </div>
      <div className="tut-card">
        <div className="tut-mascot" aria-hidden>
          <span className="tut-emoji">🍬</span>
        </div>
        <div className="tut-copy">
          <p className="tut-progress">
            {step}/{TUTORIAL_STEPS}
          </p>
          {langStep ? (
            <>
              <h2 id="tut-title" className="tut-bi">
                <span>Choose your language</span>
                <span>選擇語言</span>
              </h2>
              <p className="tut-bi">
                <span>Tap EN or 繁 at the bottom to switch.</span>
                <span>輕觸下方的 EN 或 繁 來切換。</span>
              </p>
            </>
          ) : (
            <>
              <h2 id="tut-title">{copy.title}</h2>
              <p>{copy.body}</p>
            </>
          )}
        </div>
        <div className="tut-actions">
          <button
            type="button"
            className="tut-prev"
            onClick={onPrev}
            disabled={step <= 1}
          >
            {langStep ? "Previous · 上一步" : copy.prev}
          </button>
          <button type="button" className="tut-next" onClick={onNext}>
            {langStep ? "Next · 下一步" : copy.next}
          </button>
        </div>
      </div>
    </div>
  );

  if (!mounted) return null;
  return createPortal(node, document.body);
}
