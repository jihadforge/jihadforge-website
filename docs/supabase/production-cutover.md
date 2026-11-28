# JihadForge production cutover

The current production revision is `8fe4d32`. Temporary Store Maintenance is active. It blocks public checkout and admin writes while storefront GETs and the Stripe webhook remain reachable. Keep it active throughout promotion. The secured application can be promoted before the tax and inventory gates close. Public checkout stays paused until those gates and production acceptance pass.

## 1. Check configuration and approve the release candidate

In Vercel's JihadForge project, inspect Production variable names and scopes without revealing credentials. Confirm:

- `NEXT_PUBLIC_SITE_URL` is exactly `https://www.jihadforge.com`. The local value is loopback and is excluded from the release source.
- `NEXT_PUBLIC_SUPABASE_URL` is the production project URL already verified. The two Supabase key fingerprints remain Production-only Secrets. A Production-target build will verify the exact deployed key values.
- `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `RESEND_API_KEY`, `ADMIN_EMAIL`, and `CRON_SECRET` are configured for Production. Keep the live Stripe key out of Preview and Development, and keep staging flags, mail sink settings, and any optional test Stripe publishable key out of Production.
- System Environment Variables are enabled, the broad firewall rule is active, and the previously verified production deployment is available as a rollback reference. Record its full deployment URL and the domains that would be reassigned.

After explicit commit and deployment approval, review the proposed file list and commit only the reviewed release files. Use a clean source directory exported from that exact commit. Keep credential files, local configuration, backup data, and synthetic fixtures out of the deployment input. Avoid a push to the production branch before the database migration because Vercel can automatically assign production domains on a branch update. Coordinate GitHub publication separately so it cannot replace the verified candidate unexpectedly.

Export the approved commit to a fresh directory, inspect its file list for credentials and backup artifacts, and exclude `docs/`, `scripts/`, and `tests/` from the application upload in that temporary copy. The SQL and operational scripts stay available in the original repository.

```powershell
$revision = git rev-parse HEAD  # Confirm this is the approved release commit.
$export = Join-Path $env:TEMP ("jihadforge-release-" + $revision.Substring(0, 12))
if ((Test-Path -LiteralPath $export) -or (Test-Path -LiteralPath "$export.zip")) {
    throw 'Release export already exists. Use a fresh directory.'
}
git archive --format=zip --output="$export.zip" $revision
if ($LASTEXITCODE -ne 0) { throw 'Release export failed.' }
Expand-Archive -LiteralPath "$export.zip" -DestinationPath $export
@('docs/', 'scripts/', 'tests/') | Add-Content -LiteralPath (Join-Path $export '.vercelignore')
Set-Location -LiteralPath $export
```

From the clean deployment source, with the official Vercel CLI signed in to the correct team and project, build the Production-target candidate without assigning the domains:

```powershell
vercel deploy --prod --skip-domain --project jihadforge-website --scope jihad-forge
```

Record the deployment URL and verify the dashboard shows the correct project, Production environment, and Ready status. Stop on a fingerprint or other configuration error. The existing domains still serve the old revision while the candidate is unpromoted.

## 2. Back up and migrate under the pause

Run the read-only cutover check immediately before the approved migration. It fails if there are pending reservations, open store Checkout sessions, or unresolved payments.

```powershell
node scripts/check-production-cutover.mjs
if ($LASTEXITCODE -ne 0) { throw 'Stop cutover and reconcile active sessions.' }
```

From a private PowerShell window, run [the fresh backup procedure](../../scripts/backup-production.ps1). It uses the existing PostgreSQL client and prompts for the production database password. It creates a private database archive and Storage backup outside Git, fully decodes the archive, checks the expected table data entries, and verifies SHA-256 for the archive and every Storage object. Stop on any error. Record the private backup directory and its UTC timestamp. The previous full application restore drill does not need to be repeated solely to refresh the snapshot.

```powershell
& .\scripts\backup-production.ps1
```

After explicit migration approval, run the following block from the repository root. Enter the production database password only at each private prompt. A failed step stops promotion. Each migration is its own transaction, so a grant hardening failure after the base commits requires recovery from a partially applied release.

```powershell
& {
    $ErrorActionPreference = 'Stop'
    $psql = Join-Path $env:TEMP 'jihadforge-pg-client-18.7\pgsql\bin\psql.exe'
    $connection = 'host=aws-0-us-east-2.pooler.supabase.com port=5432 dbname=postgres user=postgres.mnzuqaysnusoervzzqoo sslmode=require'
    foreach ($file in @(
        'docs/supabase/proposed-store-changes.sql',
        'docs/supabase/harden-store-grants.sql',
        'docs/supabase/verify-store.sql',
        'docs/supabase/verify-store-grants.sql'
    )) {
        & $psql -X -W -v ON_ERROR_STOP=1 --dbname="$connection" --file="$file"
        if ($LASTEXITCODE -ne 0) { throw "Stopped at $file. Keep checkout paused." }
    }
}
```

Check that both migrations committed. Review the verification output for RLS, intended RPC permissions, active trigger, no invalid inventory or payments, no unauthorized relation or sequence privileges, service role access preserved, and expected table and sequence defaults. Supabase-managed defaults remain visible. Do not run the staging probe DDL against production.

## 3. Promote and verify with checkout closed

After migration verification and explicit promotion approval, promote the exact Ready candidate in Vercel or use:

```powershell
vercel promote <verified-candidate-deployment-url>
```

Keep the firewall deny active. Confirm the correct revision serves the canonical URL. Verify desktop and mobile browsing, product images, sitemap and robots, admin login, the harmless deny probes, and the active registration and schedules of both recovery routes. Check any new Vercel-generated hostname for Production firewall or Deployment Protection coverage. Use a signed diagnostic only if separately approved. An unsigned canonical webhook POST reaching the application proves reachability.

```powershell
$site = 'https://www.jihadforge.com'
foreach ($route in '/', '/product/awrah-forge-shorts', '/robots.txt', '/sitemap.xml') {
    curl.exe --silent --show-error --output NUL --write-out "%{http_code} $route\n" "$site$route"
}
foreach ($route in '/api/checkout', '/admin/products/awrah-forge-shorts', '/api/webhooks/stripe') {
    curl.exe --silent --show-error --output NUL --write-out "%{http_code} $route\n" -H 'Content-Type: application/json' --data '{}' "$site$route"
}
```

Expect four HTTP 200 responses, then 403, 403, and 400. Check the Vercel deny marker or Firewall logs for the two blocked requests. The webhook body should indicate the missing signature. No request uses a real cart, server action, webhook signature, or cron secret.

## 4. Reopen only after business and live acceptance gates pass

1. Confirm the New York tax date and filing obligation, configure the existing Stripe tax registration with approval, and verify the released Checkout tax behavior.
2. Establish and verify the independent Checkout POST deny before any approved exception for the owner to enter stock. Only allow the necessary product admin posts on the secured canonical deployment. Count sellable stock, enter it by variant in the dashboard, and verify the saved quantities and public availability. Preserve all historical orders and deductions.
3. Separately authorize a controlled live order and transactional email verification, if needed. Keep public checkout denied during the test and confirm Stripe delivery, the corresponding order and inventory state, email delivery, and recovery monitoring. Inspect scheduled recovery logs without manually invoking the job. Remove the temporary checkout restriction only after the owner approves reopening.

## Rollback

- Before promotion, leave the maintenance rule in place. A failed candidate build leaves the domain assignment unchanged. If SQL fails, record the last completed transaction and review the actual catalog before rerunning anything.
- After promotion, reinstating the older revision requires approval. First restore the broad maintenance rule and verify it across production hostnames. Confirm the fallback can process every in-flight payment status. The old revision has admin authorization gaps and weaker zero-total handling. Prefer a compatible forward fix if any affected payments or reservations are in flight.
- Vercel Instant Rollback restores the prior application, its deployment configuration, and its cron definitions. It does not revert Supabase changes. Keep grant hardening, additive columns, and order history. Use the verified backup for targeted recovery only when needed. Reconcile any orders created after the snapshot before considering a database restore. Observe webhook, reservation, and email behavior before allowing public checkout again.

[Vercel staged Production deployment](https://vercel.com/docs/cli/deploy#skip-domain) · [Vercel promotion](https://vercel.com/docs/deployments/promoting-a-deployment) · [Vercel Instant Rollback](https://vercel.com/docs/instant-rollback)
