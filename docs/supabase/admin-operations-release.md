# Consolidated admin operations release

## Isolated staging

1. Confirm the database project is `lzauuvbqnizmsajkqnyi` and verify the prior base, grant, and variant deletion migrations. Variant deletion has already passed hosted staging. For a fresh database apply `proposed-store-changes.sql`, `harden-store-grants.sql`, and `delete-store-variant.sql` in that order.
2. Run the consolidated staging batch from the repo root. It uses the previously configured private staging app and synthetic admin files in the user’s temporary directory. Stop any staging dev server on port 4198 first. Enter the staging PostgreSQL password once at the masked prompt.

   ```powershell
   powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\verify-staging-variant-deletion.ps1 -AdminOperations
   ```

   The shared wrapper retains its original variant suite as the default. With `-AdminOperations` it verifies the pinned project, dependency objects and grants, then applies the migration only if absent. The schema migration commits independently of the fixture checks. If a later step fails, retain the migration and review the first error and cleanup results before retrying. A rerun skips a complete migration.

3. The batch observes two distinct backend PIDs and an actual wait on the inventory lock for each race. It checks stale stock and pending hold rejection, committed audit entries, and retention of adjustment history after eligible variant deletion. It then starts a loopback app against hosted staging and runs signed-out, non-admin and authorized checks, filtered CSV and packing slip checks, selected merchant mocks and fixture cleanup.
4. Expect `PASS staging SQL fixture cleanup` and `PASS consolidated hosted staging admin verification`. The batch uses Stripe test configuration and cannot send live email. It uses synthetic session-shaped identifiers for reporting classification without calling Stripe. The automated packing slip check validates the print markup. Physical print output and clipboard behavior remain separate browser observations.

### Hosted evidence

The owner reported PASS for the hosted admin operations migration, database checks, both independent-connection inventory races, authorization boundaries, six authorized actions, variant deletion compatibility, and Auth and SQL fixture cleanup. The script reached the Analytics assertion after the earlier order search, CSV filters, shipping controls, and packing-slip assertions. The failure stopped the trailing merchant mock group from running in that batch.

The Analytics response was HTTP 200 with a streamed loading fallback. A read-only hosted call using the exact report projection returned PostgREST HTTP 400 / PostgreSQL `42703` because the query ordered by `created_at` while omitting it from the projected RPC result. The fixed projection returned HTTP 200. The shared app query now includes both pagination sort columns. A real browser waits for the visible report or error boundary and asserts seven labeled USD values, exactly two genuine orders including a zero-total order, and a date range with no qualifying results.

Run only the outstanding checks from the repository root. Use the previously saved staging app and synthetic admin files, installed Chromium and Playwright, and one masked staging PostgreSQL password prompt.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\verify-staging-variant-deletion.ps1 -AdminOperationsFollowUp
```

Expect `PASS browser-rendered staging Analytics values`, the targeted merchant mocks, `PASS analytics follow-up fixture cleanup` and `PASS hosted staging admin follow-up`. The mode performs a read-only dependency check and inserts three synthetic orders for the follow-up. It skips the completed migration, races, and authorization suite.

**Completed.** The owner reported all four follow-up checkpoints passed, including seven rendered financial values, the genuine-order count and date filter, merchant retry and deduplication, order-processing failure isolation, zero-total replay protection, an empty local mail sink, and zero remaining analytics orders. Hosted staging is accepted. No further staging retest is required unless release code changes.

## Eventual production release

### Release gates and exact files

The [release file list](admin-operations-release-files.txt) is the complete allowlist. It includes the 19 improvements, variant management, responsive admin navigation, and the matching documentation and verification tools. Exclude the generated `AGENTS.md` and `tsconfig.json` changes, prior edits to `production-cutover.md` and `release-notes.md`, and the older untracked schema-check and unpaid checkout artifacts. Preserve those changes in the working tree. Exclude all environment and backup files from Git and deployment uploads.

Read-only preparation confirmed GitHub main and local HEAD at `874d13c98f927724bc4c4aef5f8e67e2ade56d60`, zero pending reservations, zero open live store Checkout sessions, and zero unresolved payments. An empty checkout POST returned 403 on the three public hostnames. Four protected aliases redirected to Vercel authentication. The documented firewall allows canonical `/admin` and `/admin/…` POSTs through to application authorization and preserves the Stripe webhook exception. These routes, including read-only admin export and preview pages, require no firewall change. Authenticated Vercel dashboard access is still needed to confirm the current deployment mapping, exact active rules and settings.

The PostgreSQL backup tools are present. Prior manual database and Storage recovery evidence is recorded. The backup directories denied access to the audit process and their permissions should remain intact. The owner must create and verify fresh backups in a private console immediately before migration. Suspend admin writes operationally during backup and cutover. Leave the maintenance rules in place.

### 1. Commit the allowlist and prepare an unpromoted candidate

After explicit approval, start in the repository root with an empty Git index. Abort if unrelated changes are staged or the branch base has changed.

```powershell
$base = '874d13c98f927724bc4c4aef5f8e67e2ade56d60'
if ((git rev-parse HEAD) -ne $base -or @(git diff --cached --name-only).Count -ne 0) { throw 'Review the release base or staged files.' }
$allowlist = 'docs/supabase/admin-operations-release-files.txt'
git --literal-pathspecs add "--pathspec-from-file=$allowlist"
if ($LASTEXITCODE -ne 0) { throw 'Release staging failed.' }
if (Compare-Object (@(Get-Content -LiteralPath $allowlist | Sort-Object)) (@(git diff --cached --name-only | Sort-Object))) { throw 'Staged files differ from the release allowlist.' }
git diff --cached --check
if ($LASTEXITCODE -ne 0) { throw 'Staged diff check failed.' }
git commit -m "Release JihadForge admin operations"
if ($LASTEXITCODE -ne 0) { throw 'Release commit failed.' }
$release = (git rev-parse HEAD).Trim()
```

Before building, privately open Vercel → `jihadforge-website` → Settings → Environment Variables. With approval, add `MERCHANT_ORDER_EMAIL` as a **Secret**, select **Production only**, and enter the owner-controlled merchant inbox. If the name already exists, confirm its intended recipient and scope privately without adding a duplicate. Keep the value out of chat, screenshots, CLI arguments, local env files and logs. Do not enable it in Preview or Development. Confirm the existing Resend sending configuration, system environment variables, and trusted Supabase fingerprints. No other provider change is required. An unset recipient leaves merchant notifications disabled. It is required to launch that feature enabled.

With deployment approval, export the commit and create the Production-target build with no domain assignment:

```powershell
$export = Join-Path $env:TEMP ("jihadforge-admin-release-" + $release.Substring(0, 12))
if ((Test-Path -LiteralPath $export) -or (Test-Path -LiteralPath "$export.zip")) { throw 'Choose a fresh export path.' }
git archive --format=zip "--output=$export.zip" $release
if ($LASTEXITCODE -ne 0) { throw 'Release archive failed.' }
Expand-Archive -LiteralPath "$export.zip" -DestinationPath $export
@('docs/', 'scripts/', 'tests/') | Add-Content -LiteralPath (Join-Path $export '.vercelignore')
Push-Location -LiteralPath $export
try {
    vercel deploy --prod --skip-domain --project jihadforge-website --scope jihad-forge
    if ($LASTEXITCODE -ne 0) { throw 'Candidate build failed.' }
} finally { Pop-Location }
```

Verify the Ready deployment came from that export, record its deployment ID and URL, and confirm the current domains still serve the recorded rollback deployment. Require protection on the candidate alias before any runtime checks. It depends on the new schema for the new admin paths.

### 2. Back up, preflight and migrate

With migration approval, verify the pause across the public and protected aliases, ask the owner to stop admin edits, and run from the repository root:

```powershell
node scripts/check-production-cutover.mjs
if ($LASTEXITCODE -ne 0) { throw 'Reconcile sessions before cutover.' }
& .\scripts\backup-production.ps1
```

Proceed only with the fresh backup script’s final PASS, recording its private timestamp. The database archive must decode and match SHA-256, and every Storage object must match its size and manifest checksum. Recheck sessions after the backup. The base schema and grant migrations are already installed. The new migrations are additive, with the delete RPC first and the admin schema second. The read-only preflight stops on missing or unrestricted prerequisites, pending holds, or an unexpected existing migration. Each migration commits separately. Do not run the synthetic fixture SQL in production.

   After backup PASS, run:

   ```powershell
   Set-Location 'C:\Users\jagas\jihadforge'
   $psql = Join-Path $env:TEMP 'jihadforge-pg-client-18.7\pgsql\bin\psql.exe'
   $production = 'host=aws-0-us-east-2.pooler.supabase.com port=5432 dbname=postgres user=postgres.mnzuqaysnusoervzzqoo sslmode=require connect_timeout=10'
   & $psql -X -W -v ON_ERROR_STOP=1 --dbname=$production -f '.\docs\supabase\check-admin-operations-before.sql' -f '.\docs\supabase\delete-store-variant.sql' -f '.\docs\supabase\20261129-admin-operations.sql' -f '.\docs\supabase\check-admin-operations.sql'
   if ($LASTEXITCODE -ne 0) { throw 'Stop release and review the last committed migration.' }
   ```

Require two migration commits and the final read-only schema and grants PASS. A partial commit calls for inspecting the installed schema before retrying. The existing app continues to use the original stock, settlement and recovery functions. The trigger records stock changes from the previous app as system changes. New audit and order-note records remain intact if the app is rolled back.

### 3. Guarded GitHub sync and promotion

After the candidate and schema pass, record the original Vercel automatic Production domain assignment and Ignored Build Step settings. With separate configuration and push approval, temporarily disable automatic assignment and set the Ignored Build Step to exit 0 for the exact release SHA in Production. Substitute the full SHA from the approved commit:

```sh
if [ "$VERCEL_ENV" = production ] && [ "$VERCEL_GIT_COMMIT_SHA" = FULL_APPROVED_RELEASE_SHA ]; then exit 0; else exit 1; fi
```

Confirm GitHub main still equals the approved base, then fast-forward it:

```powershell
$remoteMain = (Invoke-RestMethod 'https://api.github.com/repos/jihadforge/jihadforge-website/commits/main').sha
if ($remoteMain -ne $base) { throw 'GitHub main changed. Stop and review.' }
git merge-base --is-ancestor $remoteMain $release
if ($LASTEXITCODE -ne 0) { throw 'Release is not a fast-forward.' }
git push origin "${release}:refs/heads/main"
if ($LASTEXITCODE -ne 0) { throw 'Guarded push failed.' }
```

Verify GitHub main equals the release SHA and any Git-triggered deployment was skipped or canceled. Confirm public domains still point to the prior deployment before restoring the original settings. Stop if a Git-triggered candidate starts unexpectedly or the domain mapping changes. With explicit promotion approval, promote only the earlier Ready candidate:

```powershell
vercel promote <verified-candidate-deployment-url>
```

Confirm the canonical deployment ID and revision, storefront and product browsing, and checkout denies across all seven known hosts plus any new candidate alias. Verify authorized admin reads on desktop and mobile, inventory totals and history pages, analytics values and date filtering, protected exports and previews, and unchanged webhook and cron configuration. Use real existing records privately and read-only. Do not invoke jobs, create synthetic production orders, or send mail as a smoke test. Monitor the scheduled jobs as logs become available and use the [first-order runbook](first-order-monitoring.md) after a separately approved reopening. NY Tax activation and live tax verification remain separate gates.

## Rollback

Keep checkout paused and route traffic back to the last verified application deployment if the new app fails. The additive migration can remain in place with the previous deployment. Existing app paths continue using the original stock and deduction functions. Their stock changes are recorded with system attribution while the audit trigger is installed. The previous version does not send queued merchant notices or display notes. New-version notice retries expire within their existing deadline.

Before promotion, keep serving the existing deployment and stop at the failed gate. After promotion, confirm the recorded prior deployment is still the compatible rollback target, reconcile any open sessions and obtain rollback approval. If `dpl_5a6oyKX7ciT6chEotxs3v9hJvfPE` is confirmed as the prior deployment, use:

```powershell
vercel rollback dpl_5a6oyKX7ciT6chEotxs3v9hJvfPE --scope jihad-forge
```

Verify the restored domain assignment, checkout denials, admin sign-in, webhook route and recovery configuration. Leave GitHub history intact and review any forward fix or revert separately. [Vercel rollback CLI](https://vercel.com/docs/cli/rollback)

Keep the new tables and their contents during rollback. Removing them can destroy inventory history and notes. If a database change itself blocks operation, use a reviewed, separately approved corrective migration and verify backups first. For example, disabling the audit trigger would resume stock updates at the cost of audit coverage, so reconcile the gap before re-enabling it.
