"use client";

import { useEffect, useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import { tutorialCopy, TUTORIAL_STEPS } from "@/lib/tutorial";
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
  onNext,
  onSkip,
}: {
  lang: Lang;
  step: number;
  selector: string | null;
  onNext: () => void;
  onSkip: () => void;
}) {
  const copy = tutorialCopy(lang, step);
  const [hole, setHole] = useState<Hole | null>(null);
  const [mounted, setMounted] = useState(false);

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

  const node = (
    <div className="tut" role="dialog" aria-modal="true" aria-labelledby="tut-title">
      <div className="tut-veil" aria-hidden>
        {hole ? (
          <span
            className="tut-hole"
            style={{ left: hole.x, top: hole.y, width: hole.w, height: hole.h }}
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
          <h2 id="tut-title">{copy.title}</h2>
          <p>{copy.body}</p>
        </div>
        <div className="tut-actions">
          <button type="button" className="tut-skip" onClick={onSkip}>
            {copy.skip}
          </button>
          <button type="button" className="tut-next" onClick={onNext}>
            {copy.next}
          </button>
        </div>
      </div>
    </div>
  );

  if (!mounted) return null;
  return createPortal(node, document.body);
}
