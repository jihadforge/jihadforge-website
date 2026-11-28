import { createHash } from "node:crypto";

export function assertProductionConfiguration(env: NodeJS.ProcessEnv) {
  const productionUrl = "https://mnzuqaysnusoervzzqoo.supabase.co";
  if (env.VERCEL === "1" && !env.VERCEL_ENV) {
    throw new Error("Vercel configuration requires the VERCEL_ENV system variable.");
  }
  if (env.VERCEL_ENV !== "production") {
    let origin: string | undefined;
    try {
      origin = new URL(env.NEXT_PUBLIC_SUPABASE_URL ?? "").origin;
    } catch {
      // Invalid or missing URLs are handled by the application configuration.
    }
    if (origin === productionUrl && (env.VERCEL === "1" || env.JIHADFORGE_STAGING === "1" ||
        /^(sk|rk)_test_/.test(env.STRIPE_SECRET_KEY ?? ""))) {
      throw new Error("Preview and test checkout configuration cannot use the production Supabase project.");
    }
    return;
  }

  if (env.JIHADFORGE_STAGING === "1" || env.JIHADFORGE_STAGING_EMAIL_DIR) {
    throw new Error("Production configuration cannot enable staging mode or its mail sink.");
  }
  if (!/^(sk|rk)_live_\S+$/.test(env.STRIPE_SECRET_KEY ?? "")) {
    throw new Error("Production configuration requires a live Stripe secret key.");
  }
  if (env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY &&
      !/^pk_live_\S+$/.test(env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY)) {
    throw new Error("Production configuration cannot use a test Stripe publishable key.");
  }
  if (env.NEXT_PUBLIC_SUPABASE_URL !== productionUrl) {
    throw new Error("Production configuration requires the verified production Supabase URL.");
  }

  for (const [name, fingerprintName] of [
    ["NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "SUPABASE_PRODUCTION_PUBLISHABLE_KEY_SHA256"],
    ["SUPABASE_SECRET_KEY", "SUPABASE_PRODUCTION_SECRET_KEY_SHA256"],
  ]) {
    const key = env[name];
    const fingerprint = env[fingerprintName];
    if (!key || !fingerprint || !/^[a-f0-9]{64}$/i.test(fingerprint) ||
        createHash("sha256").update(key, "utf8").digest("hex") !== fingerprint.toLowerCase()) {
      throw new Error(`Production configuration could not verify ${name} against its trusted fingerprint.`);
    }
  }
}
