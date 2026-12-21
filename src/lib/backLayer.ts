type LayerTag = "search" | "peek" | "detail" | "filter";

type CloseWatcherLike = {
  onclose: ((ev?: Event) => void) | null;
  destroy: () => void;
};

type Entry = {
  tag: LayerTag;
  onClose: () => void;
  watcher: CloseWatcherLike | null;
};

const stack: Entry[] = [];
const listeners = new Set<() => void>();
let ignorePop = 0;
let popBound = false;

function bump(): void {
  listeners.forEach((fn) => fn());
}

function hasCloseWatcher(): boolean {
  return typeof window !== "undefined" && "CloseWatcher" in window;
}

function makeWatcher(): CloseWatcherLike | null {
  if (!hasCloseWatcher()) return null;
  const Ctor = (window as unknown as { CloseWatcher: new () => CloseWatcherLike }).CloseWatcher;
  try {
    return new Ctor();
  } catch {
    return null;
  }
}

function bindPop(): void {
  if (popBound || typeof window === "undefined") return;
  popBound = true;
  window.addEventListener("popstate", () => {
    if (ignorePop > 0) {
      ignorePop -= 1;
      return;
    }
    const top = stack[stack.length - 1];
    if (!top || top.watcher) return;
    stack.pop();
    top.onClose();
    bump();
  });
}

function removeEntry(entry: Entry): boolean {
  const i = stack.lastIndexOf(entry);
  if (i < 0) return false;
  stack.splice(i, 1);
  return true;
}

/** Open a panel layer. Call from the user-activation handler that opens it. */
export function openLayer(onClose: () => void, tag: LayerTag): () => void {
  const watcher = makeWatcher();
  const entry: Entry = { tag, onClose, watcher };
  if (watcher) {
    watcher.onclose = () => {
      if (!removeEntry(entry)) return;
      onClose();
      bump();
    };
    stack.push(entry);
    bump();
    return () => {
      if (!removeEntry(entry)) return;
      watcher.onclose = null;
      watcher.destroy();
      onClose();
      bump();
    };
  }
  bindPop();
  const n = (typeof history.state?.iaLayer === "number" ? history.state.iaLayer : 0) + 1;
  history.pushState({ ...history.state, iaLayer: n }, "");
  stack.push(entry);
  bump();
  return () => {
    if (stack[stack.length - 1] !== entry) return;
    history.back();
  };
}

export function closeTopLayer(): boolean {
  const top = stack[stack.length - 1];
  if (!top) return false;
  if (top.watcher) {
    if (!removeEntry(top)) return false;
    top.watcher.onclose = null;
    top.watcher.destroy();
    top.onClose();
    bump();
    return true;
  }
  history.back();
  return true;
}

export function dismissAllLayers(): void {
  const entries = stack.splice(0, stack.length);
  const hist = entries.filter((e) => !e.watcher).length;
  for (const entry of [...entries].reverse()) {
    if (entry.watcher) {
      entry.watcher.onclose = null;
      entry.watcher.destroy();
    }
    entry.onClose();
  }
  bump();
  if (hist > 0) {
    ignorePop += hist;
    history.go(-hist);
  }
}

export function getTopLayer(): LayerTag | null {
  return stack[stack.length - 1]?.tag ?? null;
}

/** Drop a tagged layer without running onClose (state already matches). */
export function silentDismiss(tag: LayerTag): void {
  const i = stack.map((entry) => entry.tag).lastIndexOf(tag);
  if (i < 0) return;
  const entry = stack[i];
  if (!entry) return;
  const wasTop = i === stack.length - 1;
  stack.splice(i, 1);
  bump();
  if (entry.watcher) {
    entry.watcher.onclose = null;
    entry.watcher.destroy();
    return;
  }
  if (wasTop) {
    ignorePop += 1;
    history.back();
  }
}

export function hasLayer(tag: LayerTag): boolean {
  return stack.some((entry) => entry.tag === tag);
}

function isOverlay(tag: LayerTag): boolean {
  return tag === "search" || tag === "peek" || tag === "detail";
}

/**
 * Make the overlay stack exactly one search layer, keeping filter below.
 * Does not run previous overlay onClose (caller clears matching React state).
 * Reuses one leftover history entry when overlays already occupied history, so
 * this never history.go()s and pushState()s in the same turn.
 */
export function ensureSearchLayer(onClose: () => void): void {
  const overlays = stack.filter((entry) => isOverlay(entry.tag));
  const top = stack[stack.length - 1];
  if (overlays.length === 1 && overlays[0]?.tag === "search" && top?.tag === "search") {
    const current = overlays[0];
    current.onClose = onClose;
    if (current.watcher) {
      current.watcher.onclose = () => {
        if (!removeEntry(current)) return;
        onClose();
        bump();
      };
    }
    return;
  }

  const hist = overlays.filter((entry) => !entry.watcher).length;
  const keep = stack.filter((entry) => !isOverlay(entry.tag));
  for (const entry of overlays) {
    if (entry.watcher) {
      entry.watcher.onclose = null;
      entry.watcher.destroy();
    }
  }
  stack.splice(0, stack.length, ...keep);

  const watcher = makeWatcher();
  const entry: Entry = { tag: "search", onClose, watcher };
  if (watcher) {
    watcher.onclose = () => {
      if (!removeEntry(entry)) return;
      onClose();
      bump();
    };
    stack.push(entry);
    bump();
    return;
  }

  bindPop();
  if (hist === 0) {
    const n = (typeof history.state?.iaLayer === "number" ? history.state.iaLayer : 0) + 1;
    history.pushState({ ...history.state, iaLayer: n }, "");
  } else if (hist > 1) {
    // history.go fires one popstate, not one per dropped entry.
    ignorePop += 1;
    history.go(-(hist - 1));
  }
  stack.push(entry);
  bump();
}

export function subscribeLayers(onStoreChange: () => void): () => void {
  listeners.add(onStoreChange);
  return () => listeners.delete(onStoreChange);
}
