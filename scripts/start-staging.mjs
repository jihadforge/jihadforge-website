import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEnv } from "node:util";

const configPath = process.argv[2];
if (!configPath) throw new Error("Pass the path to a private staging config file.");
const staging = parseEnv(readFileSync(configPath, "utf8"));
const current = parseEnv(readFileSync(".env.local", "utf8"));
const production = new URL(current.NEXT_PUBLIC_SUPABASE_URL);
const target = new URL(staging.NEXT_PUBLIC_SUPABASE_URL);
const ref = staging.STAGING_SUPABASE_PROJECT_REF;
if (!/^[a-z0-9]{20}$/.test(ref ?? "") ||
    target.origin !== "https://" + ref + ".supabase.co" ||
    target.hostname === production.hostname || production.hostname.split(".")[0] === ref) {
  throw new Error("Expected a confirmed staging Supabase project separate from .env.local.");
}

const required = ["NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "SUPABASE_SECRET_KEY", "STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "ADMIN_EMAIL", "CRON_SECRET"];
for (const name of required) {
  if (!staging[name] || staging[name] === current[name]) {
    throw new Error(name + " must be set to a staging-only value.");
  }
}
if (!/^(sk|rk)_test_/.test(staging.STRIPE_SECRET_KEY) || !/^whsec_/.test(staging.STRIPE_WEBHOOK_SECRET)) {
  throw new Error("Expected a Stripe test key and an isolated webhook signing key.");
}

const mail = mkdtempSync(join(tmpdir(), "jihadforge-staging-mail-"));
const port = "4198";
const child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "--hostname", "127.0.0.1", "--port", port], {
  stdio: "inherit",
  env: {
    ...process.env,
    ...Object.fromEntries(required.map((key) => [key, staging[key]])),
    NEXT_PUBLIC_SUPABASE_URL: target.origin,
    NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: "",
    NEXT_PUBLIC_SITE_URL: "http://127.0.0.1:" + port,
    JIHADFORGE_STAGING: "1",
    JIHADFORGE_STAGING_EMAIL_DIR: mail,
    RESEND_API_KEY: "staging-local-sink",
    VERCEL: "",
    VERCEL_ENV: "",
  },
});
console.log("Staging mailbox:", mail);
child.on("error", (error) => { console.error(error.message); process.exitCode = 1; });
child.on("exit", (code) => { process.exitCode = code ?? 1; });
