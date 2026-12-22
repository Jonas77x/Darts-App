export type ThemePref = "auto" | "light" | "dark";
const THEME_KEY = "darts.theme.v1";
const EVENT = "darts-theme";

export function loadThemePref(): ThemePref {
  if (typeof localStorage === "undefined") return "auto";
  const v = localStorage.getItem(THEME_KEY);
  return v === "light" || v === "dark" ? v : "auto";
}

export function saveThemePref(p: ThemePref) {
  localStorage.setItem(THEME_KEY, p);
  window.dispatchEvent(new Event(EVENT));
}

export function onThemePref(cb: () => void): () => void {
  window.addEventListener(EVENT, cb);
  return () => window.removeEventListener(EVENT, cb);
}
