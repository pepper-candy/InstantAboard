"use client";

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useIncidents } from "@/hooks/useIncidents";
import { t } from "@/lib/i18n";
import {
  incidentBody,
  incidentPosted,
  incidentSourceLabel,
  incidentTitle,
  type Incident,
} from "@/lib/incidents";
import { loadIncidentReadIds, saveIncidentReadIds } from "@/lib/storage";
import type { Lang } from "@/lib/types";
import { IconAlert } from "./Icons";

const FADE_MS = 280;
const LONG_LIST = 4;

export function IncidentToast({ lang }: { lang: Lang }) {
  const items = useIncidents();
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(false);
  const [hiding, setHiding] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [readIds, setReadIds] = useState<string[]>([]);

  useEffect(() => {
    setMounted(true);
    setReadIds(loadIncidentReadIds());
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

  const unread = useMemo(() => {
    const seen = new Set(readIds);
    return items.filter((item) => !seen.has(item.id));
  }, [items, readIds]);
  const iconOnly = items.length > 0 && unread.length === 0;
  const first = unread[0] ?? items[0];
  const extra = Math.max(0, unread.length - 1);
  const label = first
    ? extra
      ? `${incidentTitle(lang, first)} · +${extra}`
      : incidentTitle(lang, first)
    : t(lang, "Traffic news", "交通消息");

  const markRead = () => {
    const next = [...new Set([...readIds, ...items.map((item) => item.id)])];
    setReadIds(next);
    saveIncidentReadIds(next);
    setOpen(false);
  };

  if (!shown && !open) return null;

  return (
    <>
      {shown ? (
        <button
          type="button"
          className={`offline-toast is-action${hiding ? " is-out" : ""}${iconOnly ? " is-icon" : ""}`}
          onClick={() => setOpen(true)}
          aria-label={
            iconOnly
              ? t(lang, "Special traffic news", "特別交通消息")
              : `${label}. ${t(lang, "Special traffic news", "特別交通消息")}`
          }
        >
          <IconAlert className="offline-toast-icon" />
          <span className="incident-toast-copy" aria-hidden={iconOnly}>
            <span>{label}</span>
            <span className="incident-toast-src">
              {t(lang, "Special traffic news", "特別交通消息")}
            </span>
          </span>
        </button>
      ) : null}
      {mounted && open
        ? createPortal(
            <IncidentPanel lang={lang} items={items} onClose={() => setOpen(false)} onRead={markRead} />,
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
  onRead,
}: {
  lang: Lang;
  items: Incident[];
  onClose: () => void;
  onRead: () => void;
}) {
  const many = items.length >= LONG_LIST;
  const count =
    items.length > 1
      ? t(lang, `${items.length} notices`, `${items.length} 則通告`)
      : null;
  return (
    <div
      className="watch-update"
      role="dialog"
      aria-modal="true"
      aria-labelledby="incident-panel-title"
      onClick={onClose}
    >
      <div
        className={`watch-update-card${many ? " is-long" : ""}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="watch-update-head">
          <h2 id="incident-panel-title">{t(lang, "What's happening", "最新交通消息")}</h2>
          {count ? <p className="incident-count">{count}</p> : null}
        </div>
        <div className={`watch-update-list${many ? " is-long" : ""}`}>
          {items.length === 0 ? (
            <p className="muted">{t(lang, "No current notices.", "暫時沒有通告。")}</p>
          ) : (
            items.map((item) => {
              const posted = incidentPosted(lang, item.at);
              return (
                <article key={item.id} className="incident-item">
                  <p className="incident-item-meta">
                    <span className="incident-item-kicker">{incidentSourceLabel(lang, item.source)}</span>
                    {posted ? <span className="incident-item-time">{posted}</span> : null}
                  </p>
                  <h3>{incidentTitle(lang, item)}</h3>
                  <p className="incident-item-body">{incidentBody(lang, item)}</p>
                </article>
              );
            })
          )}
        </div>
        <p className="incident-credit">
          {t(
            lang,
            "Sources: Transport Department Special Traffic News; MTR (DATA.GOV.HK).",
            "來源：運輸署特別交通消息；港鐵（DATA.GOV.HK）。",
          )}
        </p>
        <button type="button" className="update-map-toast-btn" onClick={onRead}>
          {t(lang, "Mark as read", "標記為已讀")}
        </button>
      </div>
    </div>
  );
}
