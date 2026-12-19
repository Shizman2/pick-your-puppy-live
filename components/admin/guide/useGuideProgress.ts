"use client";

import { useCallback, useEffect, useState } from "react";
import { parseProgress, progressKey, type Guide } from "../../../lib/opsGuide/guides";

/**
 * Checklist ticks for one guide, kept in this browser (localStorage).
 * Weekly guides use a key per show date, so a new showcase starts empty.
 * `loaded` is false until the stored ticks have been read (avoids showing
 * 0% for a moment and avoids a server/client mismatch).
 */
export function useGuideProgress(guide: Guide, showAt: string | null) {
  const key = progressKey(guide, showAt);
  const [done, setDone] = useState<Set<string>>(new Set());
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let raw: string | null = null;
    try {
      raw = window.localStorage.getItem(key);
    } catch {
      raw = null;
    }
    setDone(parseProgress(raw, guide));
    setLoaded(true);
    const onStorage = (e: StorageEvent) => {
      if (e.key === key) setDone(parseProgress(e.newValue, guide));
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [key, guide]);

  const save = useCallback(
    (next: Set<string>) => {
      setDone(next);
      try {
        if (next.size) window.localStorage.setItem(key, JSON.stringify([...next]));
        else window.localStorage.removeItem(key);
      } catch {
        // Storage full or blocked (private mode): ticks still work until the page is closed.
      }
    },
    [key]
  );

  const toggle = useCallback(
    (id: string) => {
      const next = new Set(done);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      save(next);
    },
    [done, save]
  );

  const clear = useCallback(() => save(new Set()), [save]);

  return { done, loaded, toggle, clear };
}
