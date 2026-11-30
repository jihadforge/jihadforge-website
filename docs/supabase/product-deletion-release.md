# Focused Delete Product production release

## Readiness and scope

Hosted staging passed the single-feature suite on project `lzauuvbqnizmsajkqnyi`. The owner reported `PASS consolidated hosted staging product deletion verification` after all four independent-connection races, historical references, shared images, RPC permissions, rollback, exact name and stocked product checks, authorized and unauthorized browser/action testing, and synthetic fixture cleanup. See [staging evidence](product-deletion-staging.md). No earlier admin suite rerun is required for an unchanged feature.

Release base and rollback revision are `5ad35d361e9bbfb5488289b4e16cedd4f6217df8`. The canonical domain serves Ready deployment `dpl_3qWGgZkxjLgW1j4sadWGG2ZRQJ97`. GitHub main matches the base. The public inventory baseline is 95 available units across 16 variants. The last read found zero pending reservations, open store Checkout sessions and unresolved payments. The new product deletion RPC was absent from production REST. Refresh those gates before the actual migration.

The [21-file allowlist](product-deletion-release-files.txt) is exact. It includes only the product deletion feature and its supporting docs, tools, and tests. Leave generated files, mixed-scope feature inventory and prior release records, older cutover scripts, and unrelated private assets out of this commit. Keep them intact locally.

The new migration is additive. It depends on the already installed inventory, variant deletion and admin operations schema, the existing product-to-variant and product-to-gallery cascades, and the reservation reference foreign key. It does not delete any products, Storage files, inventory, or history. The existing app remains compatible with the two new RPCs installed. Deploy the new app only after schema verification.

## 1. Approve and commit only the exact file list

Run from the repository root after explicit commit approval:

```powershell
$base = '5ad35d361e9bbfb5488289b4e16cedd4f6217df8'
$allowlist = 'docs/supabase/product-deletion-release-files.txt'
if ((git rev-parse HEAD) -ne $base -or @(git diff --cached --name-only).Count -ne 0) { throw 'Review release base or staged files.' }
git --literal-pathspecs add "--pathspec-from-file=$allowlist"
if ($LASTEXITCODE -ne 0) { throw 'Staging failed.' }
if (Compare-Object @(Get-Content -LiteralPath $allowlist | Sort-Object) @(git diff --cached --name-only | Sort-Object)) { throw 'Staged files differ from the allowlist.' }
git diff --cached --check
if ($LASTEXITCODE -ne 0) { throw 'Staged diff failed.' }
git commit -m "Release safe permanent product deletion"
if ($LASTEXITCODE -ne 0) { throw 'Commit failed.' }
$release = (git rev-parse HEAD).Trim()
```

## 2. Build a Production-target candidate without domain assignment

After explicit build approval, export only the reviewed commit:

```powershell
$cli = Join-Path $env:TEMP 'jihadforge-vercel-cli-cache\_npx\88a4abcde2f771f6\node_modules\.bin\vercel.cmd'
$config = Join-Path $env:TEMP 'jihadforge-vercel-release-cli'
$export = Join-Path $env:TEMP ("jihadforge-product-delete-" + $release.Substring(0,12))
if ((Test-Path -LiteralPath $export) -or (Test-Path -LiteralPath "$export.zip")) { throw 'Choose a fresh path.' }
git archive --format=zip "--output=$export.zip" $release
if ($LASTEXITCODE -ne 0) { throw 'Archive failed.' }
Expand-Archive -LiteralPath "$export.zip" -DestinationPath $export
@('docs/','scripts/','tests/') | Set-Content -LiteralPath (Join-Path $export '.vercelignore') -Encoding ascii
& $cli --global-config $config --cwd $export deploy --prod --skip-domain --project jihadforge-website --scope jihad-forge --yes --meta "releaseSha=$release"
if ($LASTEXITCODE -ne 0) { throw 'Candidate build failed.' }
```

Check the export contains no environment, credential, or backup files. Verify the candidate is Ready, matches the release SHA, has no public domain assignment, and is protected. Record its full `dpl_…` ID and hostname. Confirm the canonical and other public domains still point to `dpl_3qWGgZkxjLgW1j4sadWGG2ZRQJ97`. No app environment or firewall changes are required.

## 3. Fresh backups, migration, and record preservation

After separate backup and migration approval, pause admin catalog and inventory edits operationally. With `$release` set to the exact reviewed release and the two placeholders replaced by the approved candidate values, run in a private interactive PowerShell terminal:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\run-product-deletion-release-migration.ps1 -Release $release -Candidate 'APPROVED_DPL_ID' -CandidateHost 'APPROVED_CANDIDATE_HOST' -AdminEditsPaused
```

The runner uses four native password prompts for the preflight, database export, Storage inventory, and final migration session. It never writes a password file. Optional `-ReadOnlyPreflight` stops after the first prompt and does not take backups or migrate. The full batch checks the exact commit, approved files, old and candidate deployment IDs, public checkout denials, and in-flight activity. It checks the dependency schema, 16 active shorts variants and 95 units before backup. It requires a private database archive that decodes and matches SHA-256 and a verified Storage size and hash manifest. It rechecks checkout and in-flight activity, compares existing record fingerprints, then applies only `delete-store-product.sql`. Afterward it verifies both RPCs, required RLS and the existing cascades. The final connection compares the complete existing rows for the six catalog and order tables, adjustment history and order notes. It checks the current app and checkout pause again. Stop on any failed check and inspect the last committed state before retrying. Do not run the staging fixture SQL or delete a product in production.

## 4. Guarded sync, promotion and post-promotion checks

Verify the protected candidate can read the catalog and that the new RPCs are available. With explicit GitHub sync approval, record Vercel's original automatic custom domain assignment and Ignored Build Step settings. Temporarily disable automatic assignment and install this commit-specific Ignored Build Step, replacing the placeholder with the exact approved SHA:

```sh
if [ "$VERCEL_ENV" = production ] && [ "$VERCEL_GIT_COMMIT_SHA" = FULL_APPROVED_RELEASE_SHA ]; then exit 0; else exit 1; fi
```

Verify both guards are active and the old production deployment still serves. Then use:

```powershell
$remoteMain = (Invoke-RestMethod 'https://api.github.com/repos/jihadforge/jihadforge-website/commits/main').sha
if ($remoteMain -ne $base) { throw 'GitHub main changed. Stop for review.' }
git merge-base --is-ancestor $remoteMain $release
if ($LASTEXITCODE -ne 0) { throw 'Release cannot fast-forward main.' }
git push origin "${release}:refs/heads/main"
if ($LASTEXITCODE -ne 0) { throw 'Guarded push failed.' }
```

Verify GitHub main equals the approved SHA, the Git-triggered deployment was skipped or canceled, and the existing deployment still serves. Restore the original Vercel settings after those checks pass. If a Git-triggered build starts unexpectedly, keep the guards and stop. With separate promotion approval, promote only the previously verified candidate using `vercel promote <approved-candidate-host> --scope jihad-forge`.

Verify all public aliases resolve to the candidate ID and approved SHA. Verify checkout denials on all existing hosts and the new alias without a valid cart. Check storefront and inventory reads, signed-out admin rejection, and owner-authenticated product edit pages and Danger Zone blockers without submitting any deletion. Confirm 95 units remain available and recovery and webhook configuration still point to their intended routes. Do not create a production fixture or trigger a job, payment or email.

## Rollback

Before promotion, leave the existing deployment serving. After promotion, with rollback approval use `vercel rollback dpl_3qWGgZkxjLgW1j4sadWGG2ZRQJ97 --scope jihad-forge`. Recheck domain mapping, checkout denials, and read-only storefront and admin access. Keep the additive database functions and all history. If a database rollback is necessary, use a separate reviewed change after verifying which application is live. Keep GitHub history intact. Checkout reopening remains a separate decision after the tax gates.
