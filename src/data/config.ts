/**
 * Online mode (accounts, live scores on every phone) needs a Supabase project.
 * URL and anon key are public by design (the database rules protect the data).
 * Empty = the app runs in local mode on one device.
 */
export const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
export const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
/** Public key for push notifications (Web Push / VAPID). */
export const VAPID_PUBLIC_KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? "";

export const ONLINE = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);
