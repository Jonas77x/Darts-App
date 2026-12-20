/**
 * Web push for the tournament host: register the service worker, ask for
 * permission and store the subscription so the "notify" function can reach
 * this device. On iPhone this only works when the app was added to the home
 * screen (iOS 16.4 or newer).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { VAPID_PUBLIC_KEY } from "@/data/config";

const base = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

export type PushState = "unsupported" | "needs-homescreen" | "denied" | "off" | "on";

export function isStandalone(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

function isIos(): boolean {
  return /iPhone|iPad|iPod/.test(navigator.userAgent);
}

export async function pushState(): Promise<PushState> {
  if (typeof window === "undefined") return "unsupported";
  if (isIos() && !isStandalone()) return "needs-homescreen";
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return "unsupported";
  if (Notification.permission === "denied") return "denied";
  const reg = await navigator.serviceWorker.getRegistration(`${base}/`);
  const sub = await reg?.pushManager.getSubscription();
  return sub ? "on" : "off";
}

function keyBytes(b64: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/** The public push key: from the build, or else from the notify function (set up by the GitHub workflow). */
async function publicKey(sb: SupabaseClient): Promise<string> {
  if (VAPID_PUBLIC_KEY) return VAPID_PUBLIC_KEY;
  const { data } = await sb.functions.invoke<{ publicKey?: string }>("notify", { body: { action: "key" } }).catch(() => ({ data: null }));
  return data?.publicKey ?? "";
}

export async function enablePush(sb: SupabaseClient, userId: string): Promise<void> {
  const key = await publicKey(sb);
  if (!key) throw new Error("Benachrichtigungen sind noch nicht eingerichtet (Schlüssel fehlt).");
  const perm = await Notification.requestPermission();
  if (perm !== "granted") throw new Error("Benachrichtigungen wurden nicht erlaubt.");
  const reg = await navigator.serviceWorker.register(`${base}/sw.js`, { scope: `${base}/` });
  await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) }));
  const json = sub.toJSON();
  const { error } = await sb.from("push_subscriptions").upsert({ endpoint: json.endpoint, user_id: userId, subscription: json });
  if (error) throw new Error(error.message);
}

export async function disablePush(sb: SupabaseClient): Promise<void> {
  const reg = await navigator.serviceWorker.getRegistration(`${base}/`);
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  await sb.from("push_subscriptions").delete().eq("endpoint", sub.endpoint);
  await sub.unsubscribe();
}
