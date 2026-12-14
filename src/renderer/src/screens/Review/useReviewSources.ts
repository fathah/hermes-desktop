import { useCallback, useEffect, useRef, useState } from "react";
import {
  ownerKey,
  refreshSource,
  sameTarget,
  type Watch,
  type Source,
} from "./reviewModel";

const POLL_MS = 60_000;
type Refresh = (connect?: boolean) => void;

// Each owner has one in-flight read and a separate timer. Editing the watch
// list must not cancel, reconnect or reset backoff on an unrelated machine.
function monitor(
  watch: Watch,
  publish: (source: Source) => void,
): { refresh: Refresh; stop: () => void } {
  let disposed = false;
  let timer: number | undefined;
  let failures = 0;
  let snapshot: Source = { watch, busy: false, checkedAt: 0 };
  const refresh: Refresh = async (connect = false) => {
    if (disposed || snapshot.busy) return;
    window.clearTimeout(timer);
    snapshot = { ...snapshot, busy: true };
    publish(snapshot);
    try {
      if (connect) {
        const current = await window.hermesAPI.getReviewTarget(
          watch.connectionId,
          watch.profile,
        );
        if (disposed) return;
        if (!sameTarget(current, snapshot.target))
          throw new Error("Target changed");
        // A failed connection attempt still permits a passive read, which
        // can retain stale evidence only if the same authority remains.
        await window.hermesAPI
          .startDashboard(watch.profile, watch.connectionId, current.revision)
          .catch(() => undefined);
        if (disposed) return;
      }
      snapshot = await refreshSource(watch, snapshot);
      failures =
        snapshot.runs?.stale || snapshot.tasks?.stale ? failures + 1 : 0;
    } catch {
      // If the authority check itself fails, even prior labels may belong
      // to a different account. Discard them rather than attributing them.
      snapshot = { watch, busy: false, checkedAt: Date.now() };
      failures++;
    }
    if (disposed) return;
    publish(snapshot);
    timer = window.setTimeout(
      () => refresh(),
      POLL_MS * 2 ** Math.min(failures, 3),
    );
  };
  return {
    refresh,
    stop: () => {
      disposed = true;
      window.clearTimeout(timer);
    },
  };
}

function watchKey(watch: Watch): string {
  return JSON.stringify([ownerKey(watch), watch.board]);
}

export function useReviewSources(watches: Watch[]): {
  sources: Source[];
  refresh: (watch?: Watch, connect?: boolean) => void;
} {
  const active = useRef(new Map<string, ReturnType<typeof monitor>>());
  const [snapshots, setSnapshots] = useState<Record<string, Source>>({});
  useEffect(() => {
    const current = active.current;
    return () => {
      for (const entry of current.values()) entry.stop();
      current.clear();
    };
  }, []);
  useEffect(() => {
    const ids = new Set(watches.map(watchKey));
    for (const [id, entry] of active.current) {
      if (ids.has(id)) continue;
      entry.stop();
      active.current.delete(id);
      setSnapshots((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
    }
    for (const watch of watches) {
      const id = watchKey(watch);
      if (active.current.has(id)) continue;
      const entry = monitor(watch, (source) =>
        setSnapshots((prev) => ({ ...prev, [id]: source })),
      );
      active.current.set(id, entry);
      entry.refresh();
    }
  }, [watches]);
  const refresh = useCallback((watch?: Watch, connect = false) => {
    if (watch) active.current.get(watchKey(watch))?.refresh(connect);
    else for (const entry of active.current.values()) entry.refresh();
  }, []);
  return {
    sources: watches.map(
      (watch) =>
        snapshots[watchKey(watch)] ??
        ({ watch, busy: true, checkedAt: 0 } as Source),
    ),
    refresh,
  };
}
