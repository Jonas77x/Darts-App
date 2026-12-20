/** A random id for this phone (kept in localStorage), e.g. to know which phone counts a game. */
const KEY = "darts.device.v1";

let cached: string | null = null;

export function deviceId(): string {
  if (cached) return cached;
  if (typeof window === "undefined") return "server";
  let id = localStorage.getItem(KEY);
  if (!id) {
    id = Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
    localStorage.setItem(KEY, id);
  }
  cached = id;
  return id;
}
