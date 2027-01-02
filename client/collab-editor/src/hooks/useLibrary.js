import { useCallback, useEffect, useRef, useState } from "react";
import documentService from "../services/documentService";
import retryWithBackoff from "../utils/retry";

const PAGE_SIZE = 60;

const failure = (error) => {
  if (!navigator.onLine) return "You are offline. Your documents will load when you reconnect.";
  if (error.response?.status === 429) return "Too many requests. Wait a few minutes and try again.";
  if (error.response?.status === 404) return "That folder does not exist any more.";
  return "Failed to load documents. Please refresh the page.";
};

/** One page of documents, filtered and sorted by the server. A slower, older answer never replaces a newer one. */
export default function useLibrary({ view, folder, sort, search, page }) {
  const key = JSON.stringify([view, folder, sort, search, page]);
  const [state, setState] = useState({ key: null, documents: [], pagination: null, error: "" });
  const latest = useRef(0);

  const load = useCallback(
    async ({ forceRefresh = false } = {}) => {
      const ticket = ++latest.current;
      try {
        const data = await retryWithBackoff(
          () =>
            documentService.getDocuments({
              view,
              folder: folder || undefined,
              sort,
              search: search || undefined,
              page,
              limit: PAGE_SIZE,
              forceRefresh,
            }),
          {
            maxAttempts: 3,
            retryOn: (e) => !e.response?.status || e.response.status >= 500,
          },
        );
        if (ticket !== latest.current) return;
        setState({ key, documents: data.documents, pagination: data.pagination, error: "" });
      } catch (error) {
        if (ticket !== latest.current) return;
        setState((s) => ({
          key,
          documents: s.key === key ? s.documents : [],
          pagination: s.key === key ? s.pagination : null,
          error: failure(error),
        }));
      }
    },
    [key, view, folder, sort, search, page],
  );

  useEffect(() => {
    load();
  }, [load]);

  const setDocuments = useCallback(
    (change) => setState((s) => ({ ...s, documents: change(s.documents) })),
    [],
  );
  // Until this request has answered, what is held belongs to a different list.
  const loading = state.key !== key;

  return {
    documents: loading ? [] : state.documents,
    pagination: loading ? null : state.pagination,
    error: loading ? "" : state.error,
    loading,
    reload: useCallback(() => load({ forceRefresh: true }), [load]),
    setDocuments,
  };
}
