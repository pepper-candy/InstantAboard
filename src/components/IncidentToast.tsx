"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useIncidents } from "@/hooks/useIncidents";
import { t } from "@/lib/i18n";
import {
  incidentBody,
  incidentSourceLabel,
  incidentTitle,
  type Incident,
} from "@/lib/incidents";
import type { Lang } from "@/lib/types";
import { IconAlert } from "./Icons";

const FADE_MS = 280;

export function IncidentToast({ lang }: { lang: Lang }) {
  const items = useIncidents();
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(false);
  const [hiding, setHiding] = useState(false);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (items.length) {
      setShown(true);
      setHiding(false);
      return;
    }
    setOpen(false);
    if (!shown) return;
    setHiding(true);
    const id = window.setTimeout(() => {
      setShown(false);
      setHiding(false);
    }, FADE_MS);
    return () => window.clearTimeout(id);
  }, [items.length, shown]);

  if (!shown && !open) return null;
  const first = items[0];
  const extra = Math.max(0, items.length - 1);
  const label = first
    ? extra
      ? `${incidentTitle(lang, first)} · +${extra}`
      : incidentTitle(lang, first)
    : t(lang, "Traffic news", "交通消息");

  return (
    <>
      {shown ? (
        <button
          type="button"
          className={`offline-toast is-action${hiding ? " is-out" : ""}`}
          onClick={() => setOpen(true)}
        >
          <IconAlert className="offline-toast-icon" />
          <span className="incident-toast-copy">
            <span>{label}</span>
            <span className="incident-toast-src">
              {t(lang, "Special traffic news", "特別交通消息")}
            </span>
          </span>
        </button>
      ) : null}
      {mounted && open
        ? createPortal(
            <IncidentPanel lang={lang} items={items} onClose={() => setOpen(false)} />,
            document.body,
          )
        : null}
    </>
  );
}

function IncidentPanel({
  lang,
  items,
  onClose,
}: {
  lang: Lang;
  items: Incident[];
  onClose: () => void;
}) {
  return (
    <div
      className="watch-update"
      role="dialog"
      aria-modal="true"
      aria-labelledby="incident-panel-title"
      onClick={onClose}
    >
      <div className="watch-update-card" onClick={(e) => e.stopPropagation()}>
        <h2 id="incident-panel-title">{t(lang, "What's happening", "最新交通消息")}</h2>
        <div className="watch-update-list">
          {items.length === 0 ? (
            <p className="muted">{t(lang, "No current notices.", "暫時沒有通告。")}</p>
          ) : (
            items.map((item) => (
              <article key={item.id} className="incident-item">
                <p className="incident-item-kicker">{incidentSourceLabel(lang, item.source)}</p>
                <h3>{incidentTitle(lang, item)}</h3>
                <p>{incidentBody(lang, item)}</p>
              </article>
            ))
          )}
        </div>
        <p className="incident-credit">
          {t(
            lang,
            "Sources: Transport Department Special Traffic News; MTR (DATA.GOV.HK).",
            "來源：運輸署特別交通消息；港鐵（DATA.GOV.HK）。",
          )}
        </p>
        <button type="button" className="update-map-toast-btn" onClick={onClose}>
          {t(lang, "Understood", "明白")}
        </button>
      </div>
    </div>
  );
}
