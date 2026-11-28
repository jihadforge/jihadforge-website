# Run from a private PowerShell window immediately before an approved cutover.
# Both production connections are read-only and prompt privately for the password.
& {
    $ErrorActionPreference = 'Stop'
    $bin = Join-Path $env:TEMP 'jihadforge-pg-client-18.7\pgsql\bin'
    $pgDump = Join-Path $bin 'pg_dump.exe'
    $pgRestore = Join-Path $bin 'pg_restore.exe'
    $psql = Join-Path $bin 'psql.exe'
    foreach ($tool in $pgDump, $pgRestore, $psql) {
        if (-not (Test-Path -LiteralPath $tool -PathType Leaf)) {
            throw 'The existing PostgreSQL tools are missing.'
        }
    }

    $stamp = [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssfffZ')
    $backup = Join-Path $env:LOCALAPPDATA "JihadForge-Backups\$stamp"
    New-Item -ItemType Directory -Path $backup | Out-Null
    $identity = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
    $acl = Get-Acl -LiteralPath $backup
    $acl.SetAccessRuleProtection($true, $false)
    $acl.SetAccessRule([System.Security.AccessControl.FileSystemAccessRule]::new(
        $identity, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow'
    ))
    Set-Acl -LiteralPath $backup -AclObject $acl

    $connection = 'host=aws-0-us-east-2.pooler.supabase.com port=5432 dbname=postgres user=postgres.mnzuqaysnusoervzzqoo sslmode=require options=-cdefault_transaction_read_only=on'
    $archive = Join-Path $backup 'production-postgres.dump'
    & $pgDump --format=custom --password --file="$archive" --dbname="$connection"
    if ($LASTEXITCODE -ne 0) { throw 'Database archive failed. Stop cutover.' }
    $catalog = & $pgRestore --list "$archive"
    if ($LASTEXITCODE -ne 0) { throw 'Archive catalog failed. Stop cutover.' }
    foreach ($table in 'orders', 'products', 'product_variants', 'product_images', 'inventory_reservations', 'inventory_reservation_items') {
        if (-not ($catalog -match "\bTABLE DATA public $table\s")) {
            throw "Archive is missing data for $table. Stop cutover."
        }
    }
    & $pgRestore --exit-on-error --file=NUL "$archive"
    if ($LASTEXITCODE -ne 0) { throw 'Full archive decode failed. Stop cutover.' }
    $dbHash = (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant()
    $sidecar = "$archive.sha256"
    "$dbHash  production-postgres.dump" | Set-Content -LiteralPath $sidecar -Encoding ascii
    $savedDbHash = ((Get-Content -LiteralPath $sidecar -Raw).Trim() -split '\s+')[0]
    if ($savedDbHash -ne (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash) {
        throw 'Database checksum did not verify. Stop cutover.'
    }

    # Include empty buckets so new inventory cannot be silently omitted.
    $query = @'
SELECT b.id AS bucket, b.public AS is_public, o.name AS object_path,
       o.metadata->>'size' AS expected_bytes
FROM storage.buckets b LEFT JOIN storage.objects o ON o.bucket_id = b.id
ORDER BY b.id, o.name;
'@
    $csv = & $psql -X -W --csv --pset=footer=off -v ON_ERROR_STOP=1 --dbname="$connection" -c $query
    if ($LASTEXITCODE -ne 0) { throw 'Storage inventory failed. Stop cutover.' }
    $inventory = @($csv | ConvertFrom-Csv)
    if ($inventory.Count -eq 0 -or @($inventory | Where-Object {
        $_.bucket -cne 'products' -or $_.is_public -cne 't'
    }).Count) {
        throw 'Production bucket configuration changed. Review Storage coverage before cutover.'
    }
    $inventoryPath = Join-Path $backup 'storage-products-inventory.json'
    ConvertTo-Json -InputObject $inventory -Depth 3 | Set-Content -LiteralPath $inventoryPath -Encoding UTF8

    $objects = @($inventory | Where-Object { $_.object_path })
    $destination = Join-Path $backup 'storage\products'
    New-Item -ItemType Directory -Path $destination | Out-Null
    $seen = [System.Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    $base = 'https://mnzuqaysnusoervzzqoo.supabase.co/storage/v1/object/public/products/'
    $entries = @(
        foreach ($object in $objects) {
            $path = [string]$object.object_path
            $parts = $path -split '/'
            if ($object.expected_bytes -notmatch '^\d+$' -or -not $seen.Add($path)) {
                throw 'Invalid size or conflicting object name. Stop cutover.'
            }
            foreach ($part in $parts) {
                if (-not $part -or $part.EndsWith('.') -or $part.EndsWith(' ') -or
                    $part.IndexOfAny([IO.Path]::GetInvalidFileNameChars()) -ge 0 -or
                    $part -match '^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\.|$)') {
                    throw 'A Storage path cannot be preserved safely on Windows.'
                }
            }
            $file = Join-Path $destination ($parts -join '\')
            $parent = Split-Path -Parent $file
            if (-not (Test-Path -LiteralPath $parent)) {
                New-Item -ItemType Directory -Path $parent | Out-Null
            }
            $url = $base + (($parts | ForEach-Object { [Uri]::EscapeDataString($_) }) -join '/')
            try {
                Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $file -MaximumRedirection 0
            } catch {
                throw 'A production Storage download failed. Stop cutover.'
            }
            $bytes = (Get-Item -LiteralPath $file).Length
            if ($bytes -ne [long]$object.expected_bytes) { throw 'Storage file size mismatch.' }
            [pscustomobject]@{
                bucket = 'products'; object_path = $path; bytes = $bytes
                sha256 = (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant()
            }
        }
    )
    $manifest = Join-Path $backup 'storage-products-sha256.json'
    ConvertTo-Json -InputObject $entries -Depth 3 | Set-Content -LiteralPath $manifest -Encoding UTF8
    $decoded = ConvertFrom-Json -InputObject (Get-Content -LiteralPath $manifest -Raw)
    $verified = 0
    foreach ($entry in $decoded) {
        if ($entry -isnot [pscustomobject] -or $entry.object_path -isnot [string] -or
            -not $seen.Remove($entry.object_path)) {
            throw 'Storage manifest entry or path is invalid.'
        }
        $file = Join-Path $destination ($entry.object_path.Replace('/', '\'))
        if ((Get-Item -LiteralPath $file).Length -ne [long]$entry.bytes -or
            (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $entry.sha256) {
            throw 'Storage manifest verification failed.'
        }
        $verified++
    }
    $fileCount = @(Get-ChildItem -LiteralPath $destination -Recurse -File -Force).Count
    if ($verified -ne $objects.Count -or $fileCount -ne $objects.Count -or $seen.Count -ne 0) {
        throw 'Storage backup is incomplete.'
    }
    "Private backup folder: $backup"
    "PASS: database archive decoded and SHA-256 verified; $verified Storage objects verified."
}
