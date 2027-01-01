"use client";

import { useEffect, useState } from "react";
import { t } from "@/lib/i18n";
import type { Lang } from "@/lib/types";

const ARM_MS = 4000;

export function ClearStarred({ lang, onClear }: { lang: Lang; onClear: () => void }) {
  const [armed, setArmed] = useState(false);

  useEffect(() => {
    if (!armed) return;
    const id = window.setTimeout(() => setArmed(false), ARM_MS);
    return () => window.clearTimeout(id);
  }, [armed]);

  return (
    <div className="clear-starred">
      <button
        type="button"
        className={`clear-starred-btn${armed ? " is-armed" : ""}`}
        aria-pressed={armed}
        onClick={() => {
          if (!armed) {
            setArmed(true);
            return;
          }
          setArmed(false);
          onClear();
        }}
      >
        {armed
          ? t(lang, "Tap again to clear", "再按一次以清除")
          : t(lang, "Clear all starred", "清除所有收藏")}
      </button>
    </div>
  );
}
