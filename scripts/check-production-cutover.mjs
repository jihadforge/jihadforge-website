import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { createClient } from "@supabase/supabase-js";
import Stripe from "stripe";

const env = parseEnv(readFileSync(".env.local", "utf8"));
assert.ok(env.NEXT_PUBLIC_SUPABASE_URL === "https://mnzuqaysnusoervzzqoo.supabase.co",
  "Expected the verified production Supabase project.");
assert.ok(/^(sk|rk)_live_/.test(env.STRIPE_SECRET_KEY ?? ""),
  "Expected a live Stripe key.");
const supabase = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SECRET_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const stripe = new Stripe(env.STRIPE_SECRET_KEY);

const { count: pending, error } = await supabase.from("inventory_reservations")
  .select("id", { head: true, count: "exact" }).eq("status", "pending");
if (error || pending === null) throw new Error("Production pending reservation lookup failed.");

let open = 0;
let unresolved = 0;
for await (const session of stripe.checkout.sessions.list({ limit: 100, expand: ["data.payment_intent"] })) {
  assert.equal(session.livemode, true);
  const belongsToStore = session.metadata?.store === "JihadForge" ||
    /^https:\/\/(www\.)?jihadforge\.com(?:\/|$)/i.test(session.success_url ?? "");
  if (!belongsToStore) continue;
  if (session.status === "open") open++;

  const intent = session.payment_intent;
  if (session.status === "complete" && session.payment_status === "unpaid" ||
      intent && typeof intent === "object" &&
      ["processing", "requires_capture", "requires_action", "requires_confirmation"].includes(intent.status)) {
    unresolved++;
    continue;
  }
  if (session.status === "complete" && ["paid", "no_payment_required"].includes(session.payment_status)) {
    const { data, error } = await supabase.from("orders").select("inventory_deducted")
      .eq("stripe_session_id", session.id).maybeSingle();
    if (error) throw new Error("Production order reconciliation lookup failed.");
    if (!data?.inventory_deducted) unresolved++;
  }
}

console.log(`Pending reservations: ${pending}. Open store Checkout sessions: ${open}. Unresolved payments: ${unresolved}.`);
if (pending !== 0 || open !== 0 || unresolved !== 0) {
  throw new Error("Stop cutover and reconcile the reported production activity.");
}
