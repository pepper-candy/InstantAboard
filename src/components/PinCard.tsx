"use client";

import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { mtrLineName, onRouteColor, routeColor } from "@/lib/colors";
import { navClipTop } from "@/lib/sheetScroll";
import { formatDistance } from "@/lib/geo";
import { nameOf, t, towardLabel } from "@/lib/i18n";
import { isTutorialDummy, TUTORIAL_ARM_DELETE_EVENT } from "@/lib/tutorial";
import { tramHoursAtStop } from "@/lib/tramHours";
import type { Arrival, Lang, Pin, RouteListEntry, StopListEntry, Terminal } from "@/lib/types";
import { EtaStrip } from "./EtaStrip";
import { IconBin, IconGrip, IconLocate, IconTram, IconX, LrtLogo, MtrLogo } from "./Icons";

const SETTLE_MS = 180;
const EDGE = 56;
const HOLD_MS = 1500;
const HOLD_DELAY_MS = 500;
const HOLD_MOVE = 10;
const DEL_HOLD_MS = 500;
const DEL_FADE_MS = 320;

type Props = {
  pin: Pin;
  route: RouteListEntry;
  stop: StopListEntry | undefined;
  arrivals: Arrival[] | undefined;
  lang: Lang;
  index: number;
  onDelete: () => void;
  onReorder: (from: number, to: number) => void;
  count: number;
  busy?: boolean;
  onOpen: () => void;
  lineColors?: string[];
  distance?: number;
  zone?: "in" | "out";
  /** Starred stop is currently the closest on this route and direction. */
  atClosest?: boolean;
  /** Direction dest at this pin; circular legs may differ from `route.dest`. */
  dest?: Terminal;
  /** Tutorial: play the long-press delete animation without a real pointer. */
  demoHold?: boolean;
};

type Gesture = {
  pointerId: number;
  grabY: number;
  lastY: number;
  from: number;
  to: number;
  auto: number;
  raf: number;
};

function prefersReducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function swipeItems(root: HTMLElement) {
  const parent = root.parentElement;
  if (!parent) return [] as HTMLElement[];
  const zone = root.dataset.pinZone;
  return [...parent.querySelectorAll<HTMLElement>(":scope > .swipe")].filter(
    (el) => !zone || el.dataset.pinZone === zone,
  );
}

function flipSiblings(root: HTMLElement, mutate: () => void) {
  const others = swipeItems(root).filter((el) => el !== root);
  if (prefersReducedMotion() || others.length === 0) {
    mutate();
    return;
  }
  const first = others.map((el) => el.getBoundingClientRect().top);
  mutate();
  others.forEach((el, i) => {
    const dy = first[i] - el.getBoundingClientRect().top;
    if (Math.abs(dy) < 0.5) return;
    el.style.transition = "none";
    el.style.transform = `translateY(${dy}px)`;
    void el.offsetWidth;
    el.style.transition = `transform ${SETTLE_MS}ms ease`;
    el.style.transform = "";
    const done = (ev: TransitionEvent) => {
      if (ev.target !== el || ev.propertyName !== "transform") return;
      el.removeEventListener("transitionend", done);
      el.style.transition = "";
    };
    el.addEventListener("transitionend", done);
  });
}

function insertLine(parent: HTMLElement) {
  let line = parent.querySelector<HTMLElement>(":scope > .swipe-insert");
  if (!line) {
    line = document.createElement("div");
    line.className = "swipe-insert";
    line.setAttribute("aria-hidden", "true");
    parent.appendChild(line);
  }
  return line;
}

function pinToAfterMove(from: number, insertAt: number, remaining: HTMLElement[]) {
  if (remaining.length === 0) return from;
  if (insertAt >= remaining.length) {
    const last = Number(remaining[remaining.length - 1].dataset.pinIndex);
    return from < last ? last : last + 1;
  }
  const target = Number(remaining[insertAt].dataset.pinIndex);
  return from < target ? target - 1 : target;
}

function mtrSingleLane(arrivals: Arrival[] | undefined): boolean {
  const dirs = new Set((arrivals ?? []).map((row) => row.dir).filter((dir): dir is string => Boolean(dir)));
  return dirs.size <= 1;
}

export function PinCard({ pin, route, stop, arrivals, lang, index, onDelete, onReorder, count, busy, onOpen, lineColors, distance, zone, atClosest, dest, demoHold = false }: Props) {
  const color = routeColor(pin.company, route.route);
  const ink = onRouteColor(pin.company, route.route);
  const compact = pin.company === "tram" || (pin.company === "mtr" && mtrSingleLane(arrivals));
  const rootRef = useRef<HTMLDivElement>(null);
  const frontRef = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const pendingDrop = useRef<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const [lifted, setLifted] = useState(false);
  const [hole, setHole] = useState(false);
  const [hold, setHold] = useState<{ x: number; y: number; p: number } | null>(null);
  const [armed, setArmed] = useState(false);
  const [delReady, setDelReady] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [gone, setGone] = useState(false);
  const delTimers = useRef({ ready: 0, leave: 0 });
  const holdRef = useRef<{
    pointerId: number;
    x: number;
    y: number;
    t0: number;
    raf: number;
    ox: number;
    oy: number;
  } | null>(null);
  const armedRef = useRef(false);
  const leavingRef = useRef(false);
  const goneRef = useRef(false);
  const suppressOpenRef = useRef(false);
  armedRef.current = armed;
  leavingRef.current = leaving;

  const placeFront = (top: number) => {
    const el = frontRef.current;
    if (!el) return;
    el.style.top = `${top}px`;
  };

  const hideLine = () => {
    const line = rootRef.current?.parentElement?.querySelector(":scope > .swipe-insert");
    line?.remove();
  };

  const paintInsert = (clientY: number) => {
    const root = rootRef.current;
    const parent = root?.parentElement;
    const g = gesture.current;
    if (!root || !parent || !g) return;
    const remaining = swipeItems(root).filter((el) => el !== root);
    let insertAt = remaining.length;
    for (let i = 0; i < remaining.length; i++) {
      const box = remaining[i].getBoundingClientRect();
      if (clientY < box.top + box.height / 2) {
        insertAt = i;
        break;
      }
    }
    g.to = pinToAfterMove(g.from, insertAt, remaining);
    const line = insertLine(parent);
    const origin = parent.getBoundingClientRect().top;
    if (remaining.length === 0) {
      line.style.top = `${Math.max(0, clientY - origin)}px`;
      return;
    }
    if (insertAt <= 0) {
      line.style.top = `${remaining[0].getBoundingClientRect().top - origin - 6}px`;
      return;
    }
    if (insertAt >= remaining.length) {
      const last = remaining[remaining.length - 1].getBoundingClientRect();
      line.style.top = `${last.bottom - origin + 6}px`;
      return;
    }
    line.style.top = `${remaining[insertAt].getBoundingClientRect().top - origin - 6}px`;
  };

  const tickAuto = () => {
    const g = gesture.current;
    const root = rootRef.current;
    if (!g || !root) return;
    const scroller = root.closest(".sheet-body");
    if (scroller instanceof HTMLElement && g.auto) scroller.scrollTop += g.auto;
    const front = frontRef.current;
    if (front) {
      const next = g.lastY - g.grabY;
      const max = window.innerHeight - front.offsetHeight - 8;
      placeFront(Math.max(8, Math.min(max, next)));
    }
    paintInsert(g.lastY);
    g.raf = g.auto ? requestAnimationFrame(tickAuto) : 0;
  };

  const edgeScroll = (clientY: number) => {
    const g = gesture.current;
    const root = rootRef.current;
    if (!g || !root) return;
    const scroller = root.closest(".sheet-body");
    if (!(scroller instanceof HTMLElement)) {
      g.auto = 0;
      return;
    }
    const sc = scroller.getBoundingClientRect();
    const chips = scroller.querySelector(".chips");
    const top = Math.max(sc.top, chips instanceof HTMLElement ? chips.getBoundingClientRect().bottom : sc.top);
    const bottom = Math.min(sc.bottom, navClipTop() ?? sc.bottom);
    let auto = 0;
    if (clientY < top + EDGE) auto = -Math.max(4, (top + EDGE - clientY) / 6);
    else if (clientY > bottom - EDGE) auto = Math.max(4, (clientY - (bottom - EDGE)) / 6);
    g.auto = auto;
    if (auto && !g.raf) g.raf = requestAnimationFrame(tickAuto);
  };

  const beginLift = (clientY: number) => {
    setLifted(true);
    const root = rootRef.current;
    const front = frontRef.current;
    if (!root || !front) return;
    const rect = front.getBoundingClientRect();
    front.style.position = "fixed";
    front.style.left = `${rect.left}px`;
    front.style.width = `${rect.width}px`;
    front.style.top = `${rect.top}px`;
    front.style.zIndex = "20";
    front.style.borderRadius = "var(--radius)";
    front.style.overflow = "hidden";
    front.style.boxShadow = "var(--shadow)";
    front.style.transition = "none";
    front.style.transform = "none";
    setHole(true);
    flipSiblings(root, () => {
      root.classList.add("is-slot-collapsed");
    });
    paintInsert(clientY);
  };

  const clearLift = () => {
    const root = rootRef.current;
    const front = frontRef.current;
    hideLine();
    if (root) {
      root.classList.remove("is-slot-collapsed");
      root.style.zIndex = "";
    }
    setHole(false);
    if (front) {
      front.style.position = "";
      front.style.left = "";
      front.style.width = "";
      front.style.top = "";
      front.style.zIndex = "";
      front.style.borderRadius = "";
      front.style.overflow = "";
      front.style.boxShadow = "";
      front.style.transition = "";
      front.style.transform = "";
    }
    setLifted(false);
  };

  useLayoutEffect(() => {
    if (pendingDrop.current == null || index !== pendingDrop.current) return;
    pendingDrop.current = null;
    const root = rootRef.current;
    if (root) flipSiblings(root, clearLift);
    else clearLift();
  }, [index]);

  const clearHold = () => {
    const h = holdRef.current;
    if (h?.raf) cancelAnimationFrame(h.raf);
    holdRef.current = null;
    setHold(null);
  };

  const clearDelTimers = () => {
    if (delTimers.current.ready) window.clearTimeout(delTimers.current.ready);
    if (delTimers.current.leave) window.clearTimeout(delTimers.current.leave);
    delTimers.current = { ready: 0, leave: 0 };
  };

  useEffect(() => () => clearDelTimers(), []);

  useEffect(() => {
    if (!demoHold || armedRef.current) return;
    const box = frontRef.current?.getBoundingClientRect();
    const x = (box?.width ?? 80) / 2;
    const y = (box?.height ?? 40) / 2;
    const t0 = performance.now();
    const tick = (now: number) => {
      const h = holdRef.current;
      if (!h) return;
      const elapsed = now - h.t0;
      if (elapsed < HOLD_DELAY_MS) {
        h.raf = requestAnimationFrame(tick);
        return;
      }
      const p = Math.min(1, (elapsed - HOLD_DELAY_MS) / (HOLD_MS - HOLD_DELAY_MS));
      setHold({ x: h.x, y: h.y, p });
      if (elapsed >= HOLD_MS) {
        armDelete();
        return;
      }
      h.raf = requestAnimationFrame(tick);
    };
    holdRef.current = { pointerId: -1, x, y, t0, raf: requestAnimationFrame(tick), ox: 0, oy: 0 };
    return () => clearHold();
    // armDelete is stable enough for this demo; re-run only when the tutorial asks.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [demoHold]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const armNow = () => {
      if (goneRef.current) return;
      clearHold();
      clearDelTimers();
      suppressOpenRef.current = true;
      leavingRef.current = false;
      setLeaving(false);
      setArmed(true);
      setDelReady(true);
    };
    root.addEventListener(TUTORIAL_ARM_DELETE_EVENT, armNow);
    return () => root.removeEventListener(TUTORIAL_ARM_DELETE_EVENT, armNow);
  }, []);

  const armDelete = () => {
    clearHold();
    clearDelTimers();
    suppressOpenRef.current = true;
    setLeaving(false);
    setArmed(true);
    const instant = prefersReducedMotion();
    setDelReady(instant);
    if (!instant) {
      delTimers.current.ready = window.setTimeout(() => setDelReady(true), DEL_HOLD_MS);
    }
    try {
      navigator.vibrate?.(20);
    } catch {
      /* no haptic */
    }
  };

  const cancelArmed = () => {
    if (!armedRef.current || leavingRef.current) return;
    clearHold();
    clearDelTimers();
    suppressOpenRef.current = false;
    leavingRef.current = true;
    setLeaving(true);
    delTimers.current.leave = window.setTimeout(() => {
      setArmed(false);
      setDelReady(false);
      setLeaving(false);
    }, DEL_FADE_MS);
  };

  const removeSelf = () => {
    if (goneRef.current) return;
    goneRef.current = true;
    const root = rootRef.current;
    if (!root || prefersReducedMotion()) {
      onDelete();
      return;
    }
    setGone(true);
    const h = root.offsetHeight;
    root.style.height = `${h}px`;
    root.style.marginBottom = getComputedStyle(root).marginBottom;
    root.style.overflow = "hidden";
    void root.offsetWidth;
    root.style.transition = `height ${SETTLE_MS}ms ease, margin ${SETTLE_MS}ms ease, opacity ${SETTLE_MS}ms ease`;
    root.style.height = "0px";
    root.style.marginBottom = "0px";
    root.style.opacity = "0";
    window.setTimeout(() => onDelete(), SETTLE_MS);
  };

  useLayoutEffect(() => {
    if (!armed) return;
    const onDown = (ev: PointerEvent | MouseEvent) => {
      const node = ev.target instanceof Element ? ev.target : null;
      if (node?.closest(".tut, .pin-del-x, .pin-del-cancel")) return;
      if (node && rootRef.current?.contains(node)) return;
      cancelArmed();
    };
    window.addEventListener("pointerdown", onDown, true);
    return () => window.removeEventListener("pointerdown", onDown, true);
  }, [armed]);

  const onCardDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if ((e.target as Element | null)?.closest("[data-handle]")) return;
    if (armedRef.current) return;
    const box = frontRef.current?.getBoundingClientRect();
    if (!box) return;
    const x = e.clientX - box.left;
    const y = e.clientY - box.top;
    const t0 = performance.now();
    const tick = (now: number) => {
      const h = holdRef.current;
      if (!h) return;
      const elapsed = now - h.t0;
      if (elapsed < HOLD_DELAY_MS) {
        h.raf = requestAnimationFrame(tick);
        return;
      }
      const p = Math.min(1, (elapsed - HOLD_DELAY_MS) / (HOLD_MS - HOLD_DELAY_MS));
      setHold({ x: h.x, y: h.y, p });
      if (elapsed >= HOLD_MS) {
        armDelete();
        return;
      }
      h.raf = requestAnimationFrame(tick);
    };
    holdRef.current = { pointerId: e.pointerId, x, y, t0, raf: requestAnimationFrame(tick), ox: e.clientX, oy: e.clientY };
  };

  const onCardMove = (e: PointerEvent<HTMLDivElement>) => {
    const h = holdRef.current;
    if (!h || h.pointerId !== e.pointerId) return;
    if (Math.hypot(e.clientX - h.ox, e.clientY - h.oy) > HOLD_MOVE) clearHold();
  };

  const onCardUp = (e: PointerEvent<HTMLDivElement>) => {
    const h = holdRef.current;
    if (h && h.pointerId === e.pointerId) clearHold();
  };

  const onHandleDown = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    clearHold();
    const front = frontRef.current;
    const grabY = front ? e.clientY - front.getBoundingClientRect().top : 0;
    gesture.current = { pointerId: e.pointerId, grabY, lastY: e.clientY, from: index, to: index, auto: 0, raf: 0 };
    setDragging(true);
    beginLift(e.clientY);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* Synthetic events cannot capture the pointer. */
    }
  };

  const onHandleMove = (e: PointerEvent<HTMLButtonElement>) => {
    const g = gesture.current;
    if (!g || g.pointerId !== e.pointerId) return;
    e.preventDefault();
    e.stopPropagation();
    g.lastY = e.clientY;
    const front = frontRef.current;
    if (front) {
      const next = e.clientY - g.grabY;
      const max = window.innerHeight - front.offsetHeight - 8;
      placeFront(Math.max(8, Math.min(max, next)));
    }
    paintInsert(e.clientY);
    edgeScroll(e.clientY);
  };

  const finishDrag = () => {
    const g = gesture.current;
    if (!g) return;
    if (g.raf) cancelAnimationFrame(g.raf);
    gesture.current = null;
    setDragging(false);
    const to = Math.max(0, Math.min(count - 1, g.to));
    if (to === g.from) {
      const root = rootRef.current;
      if (root) flipSiblings(root, clearLift);
      else clearLift();
      return;
    }
    pendingDrop.current = to;
    onReorder(g.from, to);
  };

  const onHandleUp = (e: PointerEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    finishDrag();
  };

  return (
    <div
      ref={rootRef}
      data-pin-index={index}
      data-pin-zone={zone}
      data-tut={isTutorialDummy(pin.id) ? "dummy-pin" : "saved-pin"}
      data-tut-pin={pin.id}
      className={`swipe${dragging ? " is-drag" : ""}${lifted ? " is-lift" : ""}${hole ? " is-slot-collapsed" : ""}${gone ? " is-gone" : ""}`}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div
        ref={frontRef}
        className="swipe-front"
        onPointerDown={onCardDown}
        onPointerMove={onCardMove}
        onPointerUp={onCardUp}
        onPointerCancel={onCardUp}
      >
        <article className={`card${compact ? " card-compact" : ""}${armed ? " is-del" : ""}`}>
          {hold && !armed ? (
            <span
              className="pin-ripple"
              aria-hidden
              style={{
                left: hold.x,
                top: hold.y,
                transform: `translate(-50%, -50%) scale(${Math.max(0.08, hold.p)})`,
              }}
            />
          ) : null}
          {armed ? (
            <div
              className={`pin-del${delReady ? " is-ready" : ""}${leaving ? " is-out" : ""}`}
              onClick={(e) => {
                e.stopPropagation();
                cancelArmed();
              }}
            >
              <button
                type="button"
                className="pin-del-cancel"
                aria-label={t(lang, "Cancel", "取消")}
                onClick={(e) => {
                  e.stopPropagation();
                  cancelArmed();
                }}
              >
                <IconX className="pin-del-cancel-x" />
                <span>{t(lang, "CANCEL", "取消")}</span>
              </button>
              <button
                type="button"
                className="pin-del-x"
                aria-label={t(lang, "Delete", "刪除")}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  e.currentTarget.classList.add("is-press");
                }}
                onPointerUp={(e) => {
                  e.stopPropagation();
                  e.currentTarget.classList.remove("is-press");
                  if (leavingRef.current) return;
                  removeSelf();
                }}
                onPointerCancel={(e) => {
                  e.currentTarget.classList.remove("is-press");
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  if (leavingRef.current) return;
                  removeSelf();
                }}
              >
                <IconBin className="icon-bin pin-del-bin" />
                <span>{t(lang, "DELETE", "刪除")}</span>
              </button>
            </div>
          ) : null}
          <div className="card-link">
            <div className="card-head">
            <button
              type="button"
              className="card-top"
              onClick={() => {
                if (armedRef.current || holdRef.current) return;
                onOpen();
              }}
            >
              {pin.company === "mtr" ? (
                <MtrLogo className="mode-logo" lines={lineColors?.length ? lineColors : [color]} />
              ) : pin.company === "lightRail" ? (
                <LrtLogo className="mode-logo" lines={lineColors?.length ? lineColors : [color]} />
              ) : pin.company === "tram" ? (
                <IconTram className="kind-tram" />
              ) : (
                <span className="route-badge" style={{ background: color, color: ink }}>
                  {route.route}
                </span>
              )}
              <div className="card-meta">
                <div className="dest">{towardLabel(lang, dest ?? route.dest)}</div>
                <div className="stop">
                  {atClosest ? <IconLocate className="icon-loc" /> : null}
                  {pin.company === "mtr"
                    ? `${nameOf(lang, stop?.name)} (${mtrLineName(lang, route.route)})`
                    : pin.company === "lightRail"
                      ? `${nameOf(lang, stop?.name)} (${route.route})`
                      : nameOf(lang, stop?.name)}
                </div>
              </div>
              {distance != null && Number.isFinite(distance) ? (
                <span className="taxi-d">{formatDistance(distance, lang)}</span>
              ) : null}
            </button>
            </div>
            {pin.company === "tram" ? (
            <div className="card-eta">
              {distance == null ? (
                <button type="button" className="grip" data-handle aria-label="Reorder" onPointerDown={onHandleDown} onPointerMove={onHandleMove} onPointerUp={onHandleUp} onPointerCancel={onHandleUp}>
                  <IconGrip className="icon-md" />
                </button>
              ) : null}
              <TramCardHours route={route} stopSeq={pin.stopSeq} lang={lang} />
            </div>
            ) : (
            <div className="card-eta">
              {distance == null ? (
                <button type="button" className="grip" data-handle aria-label="Reorder" onPointerDown={onHandleDown} onPointerMove={onHandleMove} onPointerUp={onHandleUp} onPointerCancel={onHandleUp}>
                  <IconGrip className="icon-md" />
                </button>
              ) : null}
              <EtaStrip
                arrivals={arrivals}
                lang={lang}
                busy={busy}
                company={pin.company}
                openOnClick={() => {
                  if (armedRef.current || holdRef.current || suppressOpenRef.current) {
                    suppressOpenRef.current = false;
                    return;
                  }
                  onOpen();
                }}
              />
            </div>
            )}
          </div>
        </article>
      </div>
    </div>
  );
}

function TramCardHours({ route, stopSeq, lang }: { route: RouteListEntry; stopSeq: number; lang: Lang }) {
  const hours = tramHoursAtStop(route, stopSeq);
  if (!hours) {
    return <p className="tram-card-hours muted">{t(lang, "Service hours", "服務時間")}</p>;
  }
  return (
    <p className="tram-card-hours">
      {hours.first} – {hours.last}
    </p>
  );
}
