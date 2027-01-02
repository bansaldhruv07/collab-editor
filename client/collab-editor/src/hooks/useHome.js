import { useCallback, useEffect, useState } from "react";
import documentService from "../services/documentService";

/** The dashboard's counts, short lists and activity. `data` stays on screen while a reload is under way. */
export default function useHome(enabled) {
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async ({ forceRefresh = false } = {}) => {
    try {
      setData(await documentService.getHome({ forceRefresh }));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    if (enabled) load();
  }, [enabled, load]);

  return { data, failed, reload: useCallback(() => load({ forceRefresh: true }), [load]) };
}
