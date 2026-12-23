import { ONLINE } from "./config";

/** Written by AppProvider: what this phone remembers about its account. */
const MEMBER_KEY = "darts.member.v1";

/**
 * Is an admin signed in on this phone? For screens that work without signing
 * in (the camera station): it only decides what is shown, never what is
 * allowed. Without the online mode everybody is.
 */
export function adminHere(): boolean {
  if (!ONLINE) return true;
  try {
    return (JSON.parse(localStorage.getItem(MEMBER_KEY) ?? "null") as { admin?: boolean } | null)?.admin === true;
  } catch {
    return false;
  }
}
