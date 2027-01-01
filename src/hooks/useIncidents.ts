"use client";

import { useEffect, useState } from "react";
import { fetchIncidents, type Incident } from "@/lib/incidents";
import { useReconnectTick } from "./useOffline";

const POLL_MS = 60_000;

export function useIncidents(): Incident[] {
  const [items, setItems] = useState<Incident[]>([]);
  const reconnectTick = useReconnectTick();

  useEffect(() => {
    let alive = true;
    const load = async () => {
      if (document.hidden) return;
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
    document.addEventListener("visibilitychange", onVis);
    return () => {
      alive = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [reconnectTick]);

  return items;
}
