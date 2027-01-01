"use client";

import { useEffect, useState } from "react";
import { fetchIncidents, mockIncidents, type Incident } from "@/lib/incidents";
import { useReconnectTick } from "./useOffline";

const POLL_MS = 60_000;

function mockCountFromUrl(): number | null {
  if (typeof window === "undefined") return null;
  const raw = new URLSearchParams(window.location.search).get("ia-mock-incidents");
  if (raw == null || raw === "") return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1) return null;
  return Math.min(40, Math.floor(n));
}

export function useIncidents(): Incident[] {
  const [items, setItems] = useState<Incident[]>([]);
  const reconnectTick = useReconnectTick();

  useEffect(() => {
    let alive = true;
    const load = async () => {
      if (document.hidden) return;
      const mock = mockCountFromUrl();
      if (mock != null) {
        if (alive) setItems(mockIncidents(mock));
        return;
      }
      const next = await fetchIncidents();
      if (alive) setItems(next);
    };
    void load();
    const timer = window.setInterval(() => {
      void load();
    }, POLL_MS);
    const onVis = () => {
      if (!document.hidden) void load();
    };
    const onUrl = () => {
      void load();
    };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("popstate", onUrl);
    return () => {
      alive = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("popstate", onUrl);
    };
  }, [reconnectTick]);

  return items;
}
