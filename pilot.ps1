[CmdletBinding()]
param(
    [ValidateSet('Launch', 'Start', 'Open', 'Stop', 'Build', 'Export', 'Activate', 'Rollback', 'Status', 'SyncModels')]
    [string] $Action = 'Start',
    [switch] $NoBrowser
)
$ErrorActionPreference = 'Stop'
$pilotHome = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'RDWDW/ReportBuilderPilot'
if ($env:REPORT_BUILDER_HOME) {
    if (-not [IO.Path]::IsPathRooted($env:REPORT_BUILDER_HOME)) { throw 'REPORT_BUILDER_HOME must be an absolute path.' }
    $pilotHome = $env:REPORT_BUILDER_HOME
}
$python = Join-Path $pilotHome 'venv/Scripts/python.exe'
$server = Join-Path (Join-Path $PSScriptRoot 'backend') 'server.py'
$port = 8784
if ($env:REPORT_BUILDER_PORT -and (-not [int]::TryParse($env:REPORT_BUILDER_PORT, [ref]$port) -or $port -lt 1 -or $port -gt 65535)) {
    throw 'REPORT_BUILDER_PORT must be between 1 and 65535.'
}
$origin = "http://127.0.0.1:$port"

function Get-PilotState {
    param([switch] $RequireUpdatedServer)
    $challenge = [guid]::NewGuid().ToString('N')
    try {
        $health = Invoke-RestMethod -Uri "$origin/health?challenge=$challenge" -TimeoutSec 2
    } catch {
        if ($_.Exception.Response) { return 'Occupied' }
        return 'Stopped'
    }
    $keyFile = Join-Path $pilotHome 'access.key'
    if ($health.service -ne 'rdwdw-csv-report-builder' -or -not (Test-Path -LiteralPath $keyFile -PathType Leaf)) {
        return 'Occupied'
    }
    $encoding = [Text.Encoding]::ASCII
    $signer = [Security.Cryptography.HMACSHA256]::new($encoding.GetBytes([IO.File]::ReadAllText($keyFile)))
    try {
        $hash = $signer.ComputeHash($encoding.GetBytes("host:$challenge"))
        $expected = [BitConverter]::ToString($hash).Replace('-', '').ToLowerInvariant()
        if ($health.proof -ceq $expected) {
            if ($RequireUpdatedServer -and $health.version -lt 2) { return 'Legacy' }
            return 'Running'
        }
        return 'Occupied'
    } finally { $signer.Dispose() }
}

if ($Action -eq 'Launch') {
    $postgresProfile = [bool]$env:REPORT_BUILDER_POSTGRES_DSN
    $state = Get-PilotState -RequireUpdatedServer:$postgresProfile
    if ($state -eq 'Occupied') { throw "Another profile or application is using $origin." }
    $catalogFile = Join-Path $pilotHome 'postgres-models.json'
    $catalogExists = $postgresProfile -and (Test-Path -LiteralPath $catalogFile -PathType Leaf)
    $legacyCatalog = $catalogExists -and
        ((Get-Content -LiteralPath $catalogFile -Raw | ConvertFrom-Json).database -contains 'LFSQLPPRO/PPRODW')
    $publish = $postgresProfile -and (-not $catalogExists -or $legacyCatalog)
    if ($state -ne 'Running' -or $publish) {
        $ready = (Test-Path -LiteralPath $python -PathType Leaf) -and
            (Test-Path -LiteralPath (Join-Path $pilotHome 'ui/dist/builder.js') -PathType Leaf) -and
            (Test-Path -LiteralPath (Join-Path $pilotHome 'ui/dist/builder.css') -PathType Leaf)
        if ($postgresProfile) {
            $ready = $ready -and
                (Test-Path -LiteralPath (Join-Path $pilotHome 'venv/Lib/site-packages/psycopg') -PathType Container) -and
                (Test-Path -LiteralPath (Join-Path $pilotHome 'venv/Lib/site-packages/psycopg_pool') -PathType Container) -and
                (Test-Path -LiteralPath (Join-Path $pilotHome 'venv/Lib/site-packages/pglast') -PathType Container)
        }
        if (-not $ready) { & $PSCommandPath -Action Build -NoBrowser }
        # Confirm the direct connection before replacing a running pilot.
        if ($publish) { & $PSCommandPath -Action SyncModels -NoBrowser }
        if ($ready -and ($legacyCatalog -or $state -eq 'Legacy')) { & $PSCommandPath -Action Build -NoBrowser }
        if ($state -eq 'Legacy') { & $PSCommandPath -Action Stop -NoBrowser }
    }
    $Action = 'Start'
}

if ($Action -eq 'Build') {
    $buildDir = Join-Path $pilotHome 'ui'
    $source = Join-Path $PSScriptRoot 'ui'
    if ([IO.Path]::GetFullPath($buildDir) -eq $source -or (Test-Path -LiteralPath (Join-Path $pilotHome '.git'))) {
        throw 'REPORT_BUILDER_HOME must use a separate runtime directory.'
    }
    $buildFolder = New-Item -ItemType Directory -Force -Path $buildDir
    if ($buildFolder.Attributes -band [IO.FileAttributes]::ReparsePoint) {
        throw 'Use a build directory without a junction or symbolic link.'
    }
    $buildDir = (Resolve-Path -LiteralPath $buildDir).ProviderPath
    $buildLock = [IO.File]::Open((Join-Path $buildDir 'build.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
    try {
        if (-not (Test-Path -LiteralPath $python)) {
            py -3.13 -m venv (Join-Path $pilotHome 'venv')
            if ($LASTEXITCODE) { throw 'Could not create the pilot Python environment.' }
        }
        $requirements = @('-r', (Join-Path $PSScriptRoot 'backend/requirements/base.txt'))
        if ($env:REPORT_BUILDER_POSTGRES_DSN) {
            $requirements += @('-r', (Join-Path $PSScriptRoot 'backend/requirements/postgres.txt'))
        }
        & $python -m pip --isolated --disable-pip-version-check --no-input install --only-binary=:all: --index-url https://pypi.org/simple @requirements
        if ($LASTEXITCODE) { throw 'Python dependency installation failed.' }

        # Replace only the generated source copy before compiling the current tree.
        $buildSource = Join-Path $buildDir 'src'
        if (Test-Path -LiteralPath $buildSource) {
            $resolved = Get-Item -LiteralPath (Resolve-Path -LiteralPath $buildSource).ProviderPath -Force
            if (-not $resolved.PSIsContainer -or $resolved.FullName -ne $buildSource -or
                ($resolved.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
                throw 'Could not confirm the generated frontend source directory.'
            }
            Remove-Item -LiteralPath $resolved.FullName -Recurse -Force
        }
        foreach ($name in 'package.json','pnpm-lock.yaml','tsconfig.json','src') {
            Copy-Item -LiteralPath (Join-Path $source $name) -Destination $buildDir -Recurse -Force
        }
        pnpm --dir $buildDir install --ignore-scripts --frozen-lockfile --registry=https://registry.npmjs.org/ --store-dir (Join-Path $pilotHome 'pnpm-store')
        if ($LASTEXITCODE) { throw 'Frontend dependency installation failed.' }
        pnpm --dir $buildDir run build
        if ($LASTEXITCODE) { throw 'Frontend build failed.' }
    } finally { $buildLock.Dispose() }
    return
}
if ($Action -eq 'Status') {
    switch (Get-PilotState) {
        'Running' { Write-Output "Running at $origin" }
        'Occupied' { Write-Output "This profile is stopped. Another profile or application is using $origin." }
        'Stopped' { Write-Output 'Stopped' }
    }
    return
}
if (-not (Test-Path -LiteralPath $python)) { throw 'Run pilot.ps1 -Action Build first.' }
if ($Action -eq 'SyncModels') {
    & $python -B $server sync-models
    if ($LASTEXITCODE) { throw 'PostgreSQL model synchronization failed.' }
    return
}
if ($Action -in 'Export','Activate','Rollback') {
    $snapshotAction = @{ Export='stage'; Activate='activate'; Rollback='rollback' }[$Action]
    & $python -B (Join-Path $PSScriptRoot 'backend/export_snapshot.py') $snapshotAction
    if ($LASTEXITCODE) { throw "The snapshot action $snapshotAction failed." }
    return
}
$state = Get-PilotState
if ($state -eq 'Occupied') { throw "Another profile or application is using $origin. Check its profile before starting or stopping the pilot." }
if ($Action -eq 'Stop') {
    if ($state -eq 'Stopped') { return }
    $listener = Get-NetTCPConnection -State Listen -LocalAddress '127.0.0.1' -LocalPort $port
    $owner = Get-CimInstance Win32_Process -Filter ("ProcessId=" + $listener.OwningProcess)
    # Accept the previous entry point for a listener started before the move.
    $entryPoints = @($server, (Join-Path $PSScriptRoot 'app.py')) | ForEach-Object { [regex]::Escape($_) }
    $servePattern = '(?:^|\s)(?<quote>"?)(?:' + ($entryPoints -join '|') + ')\k<quote>\s+serve\s*$'
    if ($owner.Name -ne 'python.exe' -or $owner.CommandLine -notmatch $servePattern) {
        throw 'The listener could not be identified as this pilot.'
    }
    Stop-Process -Id $owner.ProcessId -ErrorAction Stop
    return
}
if ($Action -eq 'Start' -and $state -eq 'Stopped') {
    $arguments = '-B "' + $server + '" serve'
    $started = Start-Process -FilePath $python -ArgumentList $arguments -WorkingDirectory $pilotHome -WindowStyle Hidden -PassThru
    for ($attempt=0; $attempt -lt 35; $attempt++) {
        $state = Get-PilotState
        if ($state -eq 'Running') { break }
        if ($state -eq 'Occupied') { throw "Another profile or application is using $origin." }
        if ($started.HasExited) { throw 'The pilot did not start. Check Build and Export.' }
        Start-Sleep -Milliseconds 200
    }
}
if ($state -ne 'Running') { throw 'The pilot is stopped. Run pilot.ps1 -Action Start.' }
if (-not $NoBrowser) {
    & $python -B $server open
    if ($LASTEXITCODE) { throw 'The private browser tab could not be opened.' }
}
Write-Output "Report Builder is running at $origin"
