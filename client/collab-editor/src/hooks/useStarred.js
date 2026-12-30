import { useCallback, useEffect, useState } from "react";

const read = (key) => {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) || "[]");
    return new Set(Array.isArray(parsed) ? parsed.filter((id) => typeof id === "string") : []);
  } catch {
    return new Set();
  }
};

/**
 * Starred documents, remembered per person in this browser (localStorage). It is a convenience, not shared data: another
 * device does not see it. Every use of the hook in the page stays in step through a custom event.
 */
export default function useStarred(userId) {
  const key = `converge.starred.${userId ?? "anonymous"}`;
  const [starred, setStarred] = useState(() => read(key));

  useEffect(() => {
    setStarred(read(key));
    const sync = () => setStarred(read(key));
    window.addEventListener("converge:starred", sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("converge:starred", sync);
      window.removeEventListener("storage", sync);
    };
  }, [key]);

  const toggle = useCallback(
    (id) => {
      const next = read(key);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      try {
        localStorage.setItem(key, JSON.stringify([...next]));
      } catch {
        // Storage full or blocked: the star just does not stick.
      }
      window.dispatchEvent(new Event("converge:starred"));
    },
    [key],
  );

  return { starred, isStarred: (id) => starred.has(id), toggle };
}
