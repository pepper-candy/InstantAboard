"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useIncidents } from "@/hooks/useIncidents";
import { t } from "@/lib/i18n";
import {
  incidentBody,
  incidentHeading,
  incidentPosted,
  incidentSourceLabel,
  incidentTitle,
  latestIncident,
  type Incident,
} from "@/lib/incidents";
import { loadIncidentReadIds, saveIncidentReadIds } from "@/lib/storage";
import type { Lang } from "@/lib/types";
import { IconAlert } from "./Icons";

const FADE_MS = 280;
const LONG_LIST = 4;
const MAP_INSET = 12;

type ToastFit = "street" | "heading" | "icon";

export function IncidentToast({ lang, visible = true }: { lang: Lang; visible?: boolean }) {
  const items = useIncidents();
  const btnRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(false);
  const [hiding, setHiding] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [readIds, setReadIds] = useState<string[]>([]);
  const [fit, setFit] = useState<ToastFit>("heading");
  const [toastMaxWidth, setToastMaxWidth] = useState<number | undefined>(undefined);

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
  const allRead = items.length > 0 && unread.length === 0;
  const first = latestIncident(unread) ?? latestIncident(items);
  const extra = Math.max(0, unread.length - 1);
  const headingLabel = first
    ? toastCopy(incidentHeading(lang, first), extra)
    : t(lang, "Traffic news", "交通消息");
  const streetLabel = first
    ? toastCopy(incidentTitle(lang, first), extra)
    : headingLabel;
  const iconOnly = allRead || fit === "icon";
  const label = fit === "street" ? streetLabel : headingLabel;

  useLayoutEffect(() => {
    const btn = btnRef.current;
    if (!btn || allRead || !visible || !shown) {
      setFit("heading");
      setToastMaxWidth(undefined);
      return;
    }

    const update = () => {
      const avail = availableToastWidth(btn);
      setToastMaxWidth(avail ?? undefined);
      setFit(pickToastFit(btn, streetLabel, headingLabel, avail));
    };

    update();
    const tools = btn.closest(".map-tools");
    const map = tools?.parentElement;
    const ro = new ResizeObserver(update);
    const watch = (el: Element | null | undefined) => {
      if (el instanceof HTMLElement) ro.observe(el);
    };
    watch(map);
    watch(tools);
    let mo: MutationObserver | null = null;
    if (tools instanceof HTMLElement) {
      for (const child of tools.children) {
        if (child !== btn) watch(child);
      }
      mo = new MutationObserver(() => {
        for (const child of tools.children) {
          if (child !== btn) watch(child);
        }
        update();
      });
      mo.observe(tools, { childList: true });
    }
    window.addEventListener("resize", update);
    return () => {
      ro.disconnect();
      mo?.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [headingLabel, streetLabel, allRead, shown, visible]);

  const markRead = () => {
    const next = [...new Set([...readIds, ...items.map((item) => item.id)])];
    setReadIds(next);
    saveIncidentReadIds(next);
    setOpen(false);
  };

  if (!shown && !open) return null;

  return (
    <>
      {shown && visible ? (
        <button
          ref={btnRef}
          type="button"
          className={`incident-btn${hiding ? " is-out" : ""}${iconOnly ? " is-icon" : ""}`}
          style={iconOnly || toastMaxWidth == null ? undefined : { maxWidth: toastMaxWidth }}
          onClick={() => setOpen(true)}
          aria-label={
            allRead
              ? t(lang, "Special traffic news", "特別交通消息")
              : `${streetLabel}. ${t(lang, "Special traffic news", "特別交通消息")}`
          }
        >
          <IconAlert className="icon-md" />
          <span className="incident-btn-copy" aria-hidden={iconOnly}>
            {label}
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
          <div className="watch-update-head-row">
            <h2 id="incident-panel-title">{t(lang, "What's happening", "最新交通消息")}</h2>
            <button type="button" className="update-map-toast-btn" onClick={onRead}>
              {t(lang, "Mark as read", "標記為已讀")}
            </button>
          </div>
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
      </div>
    </div>
  );
}

function toastCopy(base: string, extra: number): string {
  return extra ? `${base} +${extra}` : base;
}

function pickToastFit(
  btn: HTMLButtonElement,
  streetLabel: string,
  headingLabel: string,
  avail: number | null,
): ToastFit {
  if (avail == null) return "heading";
  const streetW = measureToastLabel(btn, streetLabel);
  if (streetW <= avail) return "street";
  const headingW =
    streetLabel === headingLabel ? streetW : measureToastLabel(btn, headingLabel);
  if (headingW <= avail) return "heading";
  // Last stop: keep the 48px circle even if it still does not fit.
  return "icon";
}

function availableToastWidth(btn: HTMLElement): number | null {
  const tools = btn.closest(".map-tools");
  if (!(tools instanceof HTMLElement)) return null;
  const map = tools.parentElement;
  if (!(map instanceof HTMLElement)) return null;
  const gap = Number.parseFloat(getComputedStyle(tools).gap) || 8;
  const right = Number.parseFloat(getComputedStyle(tools).right) || MAP_INSET;
  let reserved = 0;
  let n = 0;
  for (const child of tools.children) {
    if (child === btn) continue;
    reserved += (child as HTMLElement).getBoundingClientRect().width;
    n += 1;
  }
  reserved += gap * n;
  const width = Math.floor(map.getBoundingClientRect().width - MAP_INSET - right - reserved);
  return Number.isFinite(width) ? Math.max(0, width) : null;
}

function measureToastLabel(btn: HTMLButtonElement, label: string): number {
  const clone = btn.cloneNode(true) as HTMLButtonElement;
  clone.removeAttribute("style");
  clone.style.position = "fixed";
  clone.style.left = "-9999px";
  clone.style.top = "0";
  clone.style.width = "auto";
  clone.style.maxWidth = "none";
  clone.style.visibility = "hidden";
  clone.style.pointerEvents = "none";
  clone.classList.remove("is-icon", "is-out");
  const copy = clone.querySelector(".incident-btn-copy");
  if (copy instanceof HTMLElement) {
    copy.style.maxWidth = "none";
    copy.style.overflow = "visible";
    copy.textContent = label;
  }
  document.body.appendChild(clone);
  const width = clone.getBoundingClientRect().width;
  clone.remove();
  return width;
}
