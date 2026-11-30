param(
    [Parameter(Mandatory=$true)][ValidatePattern('^[a-f0-9]{40}$')][string]$Release,
    [Parameter(Mandatory=$true)][ValidatePattern('^dpl_[a-zA-Z0-9]+$')][string]$Candidate,
    [Parameter(Mandatory=$true)][ValidatePattern('^jihadforge-website-[a-z0-9]+-jihad-forge\.vercel\.app$')][string]$CandidateHost,
    [switch]$AdminEditsPaused, [switch]$ReadOnlyPreflight
)

$ErrorActionPreference = 'Stop'
if (-not $AdminEditsPaused -and -not $ReadOnlyPreflight) { throw 'Pause production admin catalog and inventory edits before running the product deletion migration.' }
$base = '5ad35d361e9bbfb5488289b4e16cedd4f6217df8'
$oldDeployment = 'dpl_3qWGgZkxjLgW1j4sadWGG2ZRQJ97'
$repo = Split-Path -Parent $PSScriptRoot
$fileList = @(
    'scripts/backup-production.ps1',
    'scripts/check-production-cutover.mjs',
    'docs/supabase/product-deletion-release-files.txt',
    'docs/supabase/check-product-deletion-release.sql',
    'docs/supabase/delete-store-product.sql',
    'scripts/run-product-deletion-release-migration.ps1'
)
$bin = Join-Path $env:TEMP 'jihadforge-pg-client-18.7\pgsql\bin'
$psql = Join-Path $bin 'psql.exe'
$cli = Join-Path $env:TEMP 'jihadforge-vercel-cli-cache\_npx\88a4abcde2f771f6\node_modules\.bin\vercel.cmd'
$config = Join-Path $env:TEMP 'jihadforge-vercel-release-cli'
$connection = 'host=aws-0-us-east-2.pooler.supabase.com port=5432 dbname=postgres user=postgres.mnzuqaysnusoervzzqoo sslmode=require connect_timeout=10'

function Confirm-CheckoutPause {
    @'
const publicHosts = ["www.jihadforge.com", "jihadforge.com", "jihadforge-website.vercel.app"];
const protectedHosts = [
  "jihadforge-website-jihad-forge", "jihadforge-website-git-main-jihad-forge",
  "jihadforge-website-cglkyfupr-jihad-forge", "jihadforge-website-ldaejnepz-jihad-forge",
  "jihadforge-website-99vn94bl0-jihad-forge",
].map(name => name + ".vercel.app").concat(process.argv[2]);
await Promise.all([...publicHosts, ...protectedHosts].map(async host => {
  const response = await fetch("https://" + host + "/api/checkout", {
    method: "POST", headers: {"content-type":"application/json"}, body: "{}",
    redirect: "manual", signal: AbortSignal.timeout(10000),
  });
  const deny = response.status === 403 && response.headers.get("x-vercel-mitigated") === "deny";
  const auth = response.status === 401 ||
    response.status === 302 && new URL(response.headers.get("location") ?? "/", "https://" + host).hostname === "vercel.com";
  await response.body?.cancel();
  if (!deny && !(protectedHosts.includes(host) && auth)) throw new Error("Checkout pause verification failed for " + host);
}));
console.log("PASS known production hostnames and the new candidate alias block public checkout.");
'@ | node --input-type=module - $CandidateHost
    if ($LASTEXITCODE -ne 0) { throw 'Checkout pause verification failed.' }
}

function Confirm-Deployment([string]$Target, [string]$Expected) {
    # Vercel CLI status text also uses stderr.
    $output = & {
        $ErrorActionPreference = 'Continue'
        & $cli --global-config $config inspect $Target --scope jihad-forge 2>&1 |
            ForEach-Object { $_.ToString() }
    }
    if ($LASTEXITCODE -ne 0 -or -not ($output -match "\bid\s+$Expected\s*$") -or
        -not ($output -match '\bstatus\b.*Ready')) { throw "Unexpected Vercel deployment for $Target." }
    "PASS $Target points to $Expected and is Ready."
}

function Confirm-NoOpenCheckout {
    node scripts/check-production-cutover.mjs
    if ($LASTEXITCODE -ne 0) { throw 'Stop and reconcile production payment or reservation activity.' }
}

function Get-BaselineSql {
    @'
begin isolation level repeatable read read only;
with fingerprints as (
  select 'products' as relation, count(*) as rows, md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' order by id),'')) as digest from public.products t
  union all select 'variants',count(*),md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' order by id),'')) from public.product_variants t
  union all select 'images',count(*),md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' order by id),'')) from public.product_images t
  union all select 'orders',count(*),md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' order by id),'')) from public.orders t
  union all select 'reservations',count(*),md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' order by id),'')) from public.inventory_reservations t
  union all select 'reservation_items',count(*),md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' order by reservation_id, variant_id, md5(to_jsonb(t)::text)),'')) from public.inventory_reservation_items t
  union all select 'inventory_adjustments',count(*),md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' order by id),'')) from public.inventory_adjustments t
  union all select 'store_order_notes',count(*),md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' order by id),'')) from public.store_order_notes t
), record_baseline as (
select jsonb_build_object(
  'records', (select jsonb_object_agg(relation,jsonb_build_object('rows',rows,'digest',digest)) from fingerprints),
  'all_on_hand', (select coalesce(sum(inventory_quantity),0) from public.product_variants),
  'pending', (select count(*) from public.inventory_reservations where status='pending'),
  'shorts', (select jsonb_agg(jsonb_build_object('color',v.color,'size',v.size,'on_hand',v.inventory_quantity,
    'held',r.held,'available',greatest(v.inventory_quantity-r.held,0)) order by v.color,v.size)
    from public.product_variants v join public.products p on v.product_id=p.id
    cross join lateral (select public.active_reserved_quantity(v.id) as held offset 0) r
    where p.slug='awrah-forge-shorts' and p.status='active' and v.active)
) as body
)
select jsonb_build_object('counts',body,'digest',md5(body::text)) from record_baseline;
rollback;
'@
}

$previousPg = @{}
$baselineCheck = Join-Path $env:TEMP ('jihadforge-product-deletion-baseline-' + [Guid]::NewGuid().ToString('N') + '.sql')
Push-Location -LiteralPath $repo
try {
    if ((git rev-parse HEAD).Trim() -ne $Release -or (git rev-parse HEAD^).Trim() -ne $base) { throw 'Wrong release commit or base.' }
    $approvedFiles = @(git show ($Release + ':docs/supabase/product-deletion-release-files.txt') | Sort-Object)
    $commitFiles = @(git diff-tree --no-commit-id --name-only -r $Release | Sort-Object)
    if (-not $approvedFiles -or (Compare-Object $approvedFiles $commitFiles)) { throw 'The release commit differs from its allowlist.' }
    git -c core.safecrlf=false diff --quiet $release -- @fileList
    if ($LASTEXITCODE -ne 0) { throw 'A reviewed release input differs from the release commit.' }
    foreach ($path in @($psql, (Join-Path $bin 'pg_dump.exe'), (Join-Path $bin 'pg_restore.exe'), $cli)) {
        if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw 'A required local tool is unavailable.' }
    }
    Confirm-Deployment 'www.jihadforge.com' $oldDeployment
    Confirm-Deployment $CandidateHost $Candidate
    Confirm-CheckoutPause
    Confirm-NoOpenCheckout
    'PASS canonical production Supabase and live Stripe configuration, with no open checkout activity.'

    foreach ($key in @('PGPASSWORD','PGPASSFILE','PGHOSTADDR','PGSERVICE','PGSERVICEFILE','PGOPTIONS','PGCLIENTENCODING')) {
        $previousPg[$key] = [Environment]::GetEnvironmentVariable($key, 'Process')
        [Environment]::SetEnvironmentVariable($key, $null, 'Process')
    }
    $sql = Get-BaselineSql
    # Use the same native prompt as the owner's successful direct psql test.
    'Production password prompt 1: read-only schema and record baseline.'
    $before = @(& $psql -X -W -qAt -v ON_ERROR_STOP=1 "--dbname=$connection" `
        -c '\set product_deletion_installed false' -f 'docs/supabase/check-product-deletion-release.sql' -c $sql)
    if ($LASTEXITCODE -ne 0 -or $before.Count -ne 1) { throw 'Production schema or baseline preflight failed. No migration ran.' }
    $baseline = ConvertFrom-Json -InputObject $before[0]
    $counts = $baseline.counts
    if ($baseline.digest -notmatch '^[0-9a-f]{32}$') { throw 'Invalid production record fingerprint.' }
    if ($counts.pending -ne 0 -or -not $counts.shorts) { throw 'Production baseline has pending holds or missing public variants.' }
    $counts.records.PSObject.Properties | ForEach-Object { "{0}: {1} rows" -f $_.Name, $_.Value.rows }
    "All variant on-hand units: $($counts.all_on_hand)"
    $counts.shorts | Format-Table color,size,on_hand,held,available | Out-Host
    if ($ReadOnlyPreflight) {
        'PASS native authentication, read-only production preflight and inventory baseline. No backup or migration ran.'
        return
    }

    'Production password prompts 2 and 3: database archive and Storage inventory.'
    $backupResult = @(& './scripts/backup-production.ps1')
    $backupResult | Write-Output
    if (-not ($backupResult -match '^PASS: database archive decoded and SHA-256 verified; \d+ Storage objects verified\.$')) {
        throw 'Backup verification did not pass. No migration ran.'
    }

    Confirm-CheckoutPause
    Confirm-NoOpenCheckout
    Confirm-Deployment 'www.jihadforge.com' $oldDeployment
    $digest = $baseline.digest
    # Only the fingerprint is persisted. Both assertions share the final psql
    # connection with the migration files, avoiding two more password prompts.
    $comparison = $sql.Replace("select jsonb_build_object('counts',body,'digest',md5(body::text)) from record_baseline;", @"
select md5(body::text) = '$digest' as product_deletion_baseline_matches from record_baseline
\gset
\if :product_deletion_baseline_matches
\echo PASS existing record baseline matches.
\else
\echo FAIL production record baseline changed. Stop and investigate.
select 1 / 0;
\endif
"@)
    if (-not $comparison.Contains('\gset')) { throw 'Record comparison SQL could not be prepared.' }
    Set-Content -LiteralPath $baselineCheck -Value $comparison -Encoding ascii
    'Production password prompt 4: baseline comparison, approved migration and verification.'
    & $psql -X -W -v ON_ERROR_STOP=1 "--dbname=$connection" `
        -c '\set product_deletion_installed false' `
        -f 'docs/supabase/check-product-deletion-release.sql' `
        -f $baselineCheck `
        -f 'docs/supabase/delete-store-product.sql' `
        -c '\set product_deletion_installed true' `
        -f 'docs/supabase/check-product-deletion-release.sql' `
        -f $baselineCheck
    if ($LASTEXITCODE -ne 0) { throw 'SQL stopped. The migration may have committed. Keep checkout paused and review before retrying.' }
    'PASS new RPC permissions and existing products, variants, inventory, images, orders, reservations, inventory history and notes are unchanged.'
    Confirm-CheckoutPause
    Confirm-NoOpenCheckout
    Confirm-Deployment 'www.jihadforge.com' $oldDeployment
    @'
for (const path of ["/", "/product/awrah-forge-shorts", "/api/inventory"]) {
  const response = await fetch("https://www.jihadforge.com" + path, { signal: AbortSignal.timeout(10000) });
  await response.body?.cancel();
  if (response.status !== 200) throw new Error("Existing production app verification failed for " + path);
}
console.log("PASS existing storefront, product, and inventory endpoints.");
'@ | node --input-type=module -
    if ($LASTEXITCODE -ne 0) { throw 'Existing production app check failed.' }
    'PASS focused product deletion backup, migration, record preservation and deployment verification.'
} finally {
    try {
        foreach ($key in $previousPg.Keys) {
            [Environment]::SetEnvironmentVariable($key, $previousPg[$key], 'Process')
        }
        if (Test-Path -LiteralPath $baselineCheck) { Remove-Item -LiteralPath $baselineCheck -Force }
    } finally { Pop-Location }
}
