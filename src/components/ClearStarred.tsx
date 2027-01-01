"use client";

import { useEffect, useLayoutEffect, useState } from "react";
import { t } from "@/lib/i18n";
import type { Lang } from "@/lib/types";

export function BoardFootActions({
  lang,
  showClear,
  onClear,
  onReplay,
}: {
  lang: Lang;
  showClear: boolean;
  onClear: () => void;
  onReplay: () => void;
}) {
  const [armed, setArmed] = useState(false);
  const showConfirm = armed && showClear;

  useEffect(() => {
    if (!showClear) setArmed(false);
  }, [showClear]);

  useLayoutEffect(() => {
    if (!showConfirm) return;
    const onDown = (ev: PointerEvent | MouseEvent) => {
      const node = ev.target instanceof Element ? ev.target : null;
      if (node?.closest(".clear-starred-confirm, .board-foot-cancel")) return;
      setArmed(false);
    };
    window.addEventListener("pointerdown", onDown, true);
    return () => window.removeEventListener("pointerdown", onDown, true);
  }, [showConfirm]);

  return (
    <div className="board-foot-actions">
      {showClear ? (
        <button
          type="button"
          className={`board-foot-btn${showConfirm ? " is-armed clear-starred-confirm" : ""}`}
          aria-pressed={showConfirm}
          onClick={() => {
            if (!showConfirm) {
              setArmed(true);
              return;
            }
            setArmed(false);
            onClear();
          }}
        >
          {showConfirm
            ? t(lang, "Confirm?", "確定清除？")
            : t(lang, "Clear all starred", "清除所有收藏")}
        </button>
      ) : (
        <span />
      )}
      <button
        type="button"
        className={`board-foot-btn is-end${showConfirm ? " board-foot-cancel" : ""}`}
        onClick={() => {
          if (showConfirm) {
            setArmed(false);
            return;
          }
          onReplay();
        }}
      >
        {showConfirm ? t(lang, "Cancel", "取消") : t(lang, "Tutorial", "教學")}
      </button>
    </div>
  );
}
