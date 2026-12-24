/**
 * The app has moved to a new web address. The build for the old address is the
 * same app, but with NEXT_PUBLIC_MOVED_TO set: it uploads what is still on the
 * phone and then only shows the way to the new address (src/ui/Moved.tsx).
 * Empty = this is the app's real address.
 */
export const MOVED_TO = process.env.NEXT_PUBLIC_MOVED_TO ?? "";

/** The same page at the new address, so old links (invitations, tournaments) still lead somewhere. */
export function newAddress(to: string, base: string, at: { pathname: string; search: string }): string {
  const path = base && at.pathname.startsWith(base) ? at.pathname.slice(base.length) : at.pathname;
  return `${to}${path.startsWith("/") ? path : `/${path}`}${at.search}`;
}
