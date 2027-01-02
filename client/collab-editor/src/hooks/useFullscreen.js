import { useCallback, useEffect, useState } from "react";

const leave = () => {
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
};

/**
 * The browser's full screen. While `wanted` is false (or once the page is left) the screen is given back.
 */
export function useFullscreen(wanted) {
  const [active, setActive] = useState(() => Boolean(document.fullscreenElement));

  useEffect(() => {
    const sync = () => setActive(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);

  useEffect(() => (wanted ? leave : undefined), [wanted]);

  const toggle = useCallback(() => {
    if (document.fullscreenElement) leave();
    // A browser may refuse (inside a frame, say). Focus mode still works, so there is nothing to report.
    else document.documentElement.requestFullscreen().catch(() => {});
  }, []);

  return { active, supported: Boolean(document.fullscreenEnabled), toggle };
}
