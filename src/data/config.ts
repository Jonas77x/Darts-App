/**
 * Online mode (accounts, live scores on every phone) needs a Supabase project.
 * URL and publishable key are public by design: the database rules
 * (supabase/migrations) protect the data, so they may sit in the code.
 * Empty = the app runs in local mode on one device.
 */
const PROJECT_URL = "https://jjadgmjbeemosztddwkw.supabase.co";
const PUBLISHABLE_KEY = "sb_publishable_1HoX8O4G8FOpIm24g0RAEQ_YvOt63Xh";

export const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || PROJECT_URL;
export const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || PUBLISHABLE_KEY;
/** Public key for push notifications (Web Push / VAPID). */
export const VAPID_PUBLIC_KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? "";

export const ONLINE = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);
