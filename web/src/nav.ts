// A tiny client-side navigation for the one page outside the game (/explore). The game's screens are derived from
// state, not from the URL, so no router is needed.
import { useEffect, useState } from "react";

const EVENT = "sdr:navigate";

/** Go to a path in this app without reloading (Back works). */
export function navigate(to: string): void {
  if (to === window.location.pathname + window.location.search) return;
  window.history.pushState(null, "", to);
  window.dispatchEvent(new Event(EVENT));
}

/** The current pathname, kept in step with navigate() and the Back/Forward buttons. */
export function usePath(): string {
  const [path, setPath] = useState(() => window.location.pathname);
  useEffect(() => {
    const update = () => setPath(window.location.pathname);
    window.addEventListener("popstate", update);
    window.addEventListener(EVENT, update);
    return () => {
      window.removeEventListener("popstate", update);
      window.removeEventListener(EVENT, update);
    };
  }, []);
  return path;
}

export const isExplorePath = (path: string) => /^\/explore\/?$/.test(path);
