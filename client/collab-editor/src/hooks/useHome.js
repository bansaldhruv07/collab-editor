import { useCallback, useEffect, useRef, useState } from "react";
import documentService from "../services/documentService";

/** The dashboard's counts, short lists and activity. `data` stays on screen while a reload is under way. */
export default function useHome(enabled) {
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);
  const latest = useRef(0);

  // A slower, older answer never replaces a newer one.
  const load = useCallback(async ({ forceRefresh = false } = {}) => {
    const ticket = ++latest.current;
    try {
      const answer = await documentService.getHome({ forceRefresh });
      if (ticket !== latest.current) return;
      setData(answer);
      setFailed(false);
    } catch {
      if (ticket === latest.current) setFailed(true);
    }
  }, []);

  useEffect(() => {
    if (enabled) load();
  }, [enabled, load]);

  return { data, failed, reload: useCallback(() => load({ forceRefresh: true }), [load]) };
}
