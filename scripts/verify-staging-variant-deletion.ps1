param([switch]$AdminOperations, [switch]$AdminOperationsFollowUp, [switch]$ProductDeletion)

$ErrorActionPreference = 'Stop'
$psql = Join-Path $env:TEMP 'jihadforge-pg-client-18.7\pgsql\bin\psql.exe'
if (-not (Test-Path -LiteralPath $psql -PathType Leaf)) { throw 'Expected staging psql executable is missing.' }
if ($ProductDeletion) {
    node.exe (Join-Path $PSScriptRoot 'verify-staging-variant-deletion.mjs') $psql 'native' 'product-deletion'
    exit $LASTEXITCODE
}

$credentialFolder = Join-Path $env:TEMP ('jihadforge-staging-auth-' + [Guid]::NewGuid().ToString('N'))
$passwordFile = Join-Path $credentialFolder 'pgpass.conf'
$result = 1
try {
    [void][IO.Directory]::CreateDirectory($credentialFolder)
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent().User
    $permissions = New-Object Security.AccessControl.DirectorySecurity
    $permissions.SetAccessRuleProtection($true, $false)
    $permissions.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
        $identity, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow'))
    Set-Acl -LiteralPath $credentialFolder -AclObject $permissions

    $password = Read-Host 'PostgreSQL password for jihadforge-staging (lzauuvbqnizmsajkqnyi)' -AsSecureString
    $passwordPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($password)
    try {
        $value = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($passwordPointer)
        if ([string]::IsNullOrEmpty($value) -or $value.Contains("`r") -or $value.Contains("`n")) {
            throw 'Enter a nonempty, single-line staging database password.'
        }
        # libpq password files escape only backslashes and colons.
        $escaped = $value.Replace('\', '\\').Replace(':', '\:')
        $entry = 'aws-2-us-east-1.pooler.supabase.com:5432:postgres:postgres.lzauuvbqnizmsajkqnyi:' + $escaped
        [IO.File]::WriteAllText($passwordFile, $entry + "`n", [Text.UTF8Encoding]::new($false))
    } finally {
        $value = $escaped = $entry = $null
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($passwordPointer)
        $password.Dispose()
    }

    $suite = if ($AdminOperationsFollowUp) { 'admin-operations-follow-up' } elseif ($AdminOperations) { 'admin-operations' } else { 'variant-deletion' }
    node.exe (Join-Path $PSScriptRoot 'verify-staging-variant-deletion.mjs') $psql $passwordFile $suite
    $result = $LASTEXITCODE
} finally {
    if (Test-Path -LiteralPath $passwordFile) { Remove-Item -LiteralPath $passwordFile -Force }
    if (Test-Path -LiteralPath $credentialFolder) { Remove-Item -LiteralPath $credentialFolder }
}
exit $result
