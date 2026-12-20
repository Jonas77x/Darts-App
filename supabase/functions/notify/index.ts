// Sends a push notification ("Match vorbei ...") to the host of a tournament.
// Called by the phone that finished the match. Needs the secrets
// VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT (the GitHub workflow
// "Benachrichtigungen einrichten" creates them and deploys this function).
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// New projects get the keys as JSON lists; older ones as single values.
function key(list: string, legacy: string): string {
  try {
    const keys = JSON.parse(Deno.env.get(list) ?? "{}") as Record<string, string>;
    if (keys.default) return keys.default;
  } catch {
    // fall back below
  }
  return Deno.env.get(legacy)!;
}

const json = (data: unknown) => new Response(JSON.stringify(data), { headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const auth = req.headers.get("Authorization") ?? "";
    const url = Deno.env.get("SUPABASE_URL")!;
    // Act as the caller: row level security makes sure only members get through.
    const caller = createClient(url, key("SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_ANON_KEY"), { global: { headers: { Authorization: auth } } });
    const { data: isMember } = await caller.rpc("is_member");
    if (!isMember) return new Response("forbidden", { status: 403, headers: cors });

    const input = await req.json();
    // The app asks for the public key before it subscribes (the key lives only here).
    if (input.action === "key") return json({ publicKey: Deno.env.get("VAPID_PUBLIC_KEY") ?? "" });
    const { tournamentId, title, body, tag } = input;
    // The host is the account that created the tournament (data.createdBy holds the player, not the account).
    const { data: doc } = await caller.from("docs").select("created_by").eq("coll", "tournaments").eq("id", tournamentId).maybeSingle();
    const host = (doc as { created_by?: string | null } | null)?.created_by;
    if (!host) return json({ sent: 0 });

    const admin = createClient(url, key("SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY"));
    const { data: subs } = await admin.from("push_subscriptions").select("endpoint, subscription").eq("user_id", host);

    webpush.setVapidDetails(Deno.env.get("VAPID_SUBJECT")!, Deno.env.get("VAPID_PUBLIC_KEY")!, Deno.env.get("VAPID_PRIVATE_KEY")!);
    let sent = 0;
    for (const s of subs ?? []) {
      try {
        await webpush.sendNotification(s.subscription, JSON.stringify({ title, body, tag, url: `/?t=${tournamentId}` }), { TTL: 600, urgency: "high" });
        sent++;
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) await admin.from("push_subscriptions").delete().eq("endpoint", s.endpoint);
      }
    }
    return json({ sent });
  } catch (e) {
    return new Response(String(e), { status: 500, headers: cors });
  }
});
