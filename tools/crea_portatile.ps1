param(
    [string]$OutDir = (Join-Path (Split-Path -Parent $PSScriptRoot) "release\Aura-Music-Player-Portable")
)

$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
$outDir = $OutDir

Write-Host "=== FASE P2: Creazione Build Portatile Aura Music Player ==="
Write-Host "Repository: $repoRoot"
Write-Host "Output:     $outDir"

# (a) Si ferma se il percorso di output esiste già
if (Test-Path -LiteralPath $outDir) {
    Write-Error "ERRORE: Il percorso di output '$outDir' esiste già. Operazione annullata per sicurezza."
    exit 1
}

# Assicura che Node.js locale sia nel PATH
$nodeDir = Join-Path $env:LOCALAPPDATA "Programs\nodejs"
if ((Test-Path -LiteralPath $nodeDir) -and ($env:PATH -notlike "*$nodeDir*")) {
    $env:PATH = "$nodeDir;$env:PATH"
}

Push-Location -LiteralPath $repoRoot
try {
    # (b) Cancella dist e dist-electron, esegue npm run build e si ferma se fallisce
    $distDir = Join-Path $repoRoot "dist"
    $distElectronDir = Join-Path $repoRoot "dist-electron"

    if (Test-Path -LiteralPath $distDir) {
        Write-Host "Rimozione cartella dist esistente..."
        Remove-Item -LiteralPath $distDir -Recurse -Force
    }
    if (Test-Path -LiteralPath $distElectronDir) {
        Write-Host "Rimozione cartella dist-electron esistente..."
        Remove-Item -LiteralPath $distElectronDir -Recurse -Force
    }

    Write-Host "Esecuzione 'npm run build'..."
    & npm.cmd run build
    if ($LASTEXITCODE -ne 0) {
        Write-Error "ERRORE: 'npm run build' è fallito con codice di uscita $LASTEXITCODE."
        exit $LASTEXITCODE
    }

    if (-not (Test-Path -LiteralPath (Join-Path $distDir "index.html")) -or -not (Test-Path -LiteralPath (Join-Path $distElectronDir "main.js"))) {
        Write-Error "ERRORE: Artefatti di build mancanti in dist o dist-electron."
        exit 1
    }

    # (c) Copia node_modules\electron\dist in output, rimuove resources\default_app.asar e rinomina electron.exe
    $electronDist = Join-Path $repoRoot "node_modules\electron\dist"
    if (-not (Test-Path -LiteralPath $electronDist)) {
        Write-Error "ERRORE: Runtime Electron non trovato in '$electronDist'."
        exit 1
    }

    Write-Host "Copia dei binari di Electron in '$outDir'..."
    New-Item -ItemType Directory -Path $outDir -Force | Out-Null
    Copy-Item -Path (Join-Path $electronDist "*") -Destination $outDir -Recurse -Force

    $defaultAsar = Join-Path $outDir "resources\default_app.asar"
    if (Test-Path -LiteralPath $defaultAsar) {
        Remove-Item -LiteralPath $defaultAsar -Force
    }

    $electronExe = Join-Path $outDir "electron.exe"
    Rename-Item -LiteralPath $electronExe -NewName "Aura Music Player.exe" -Force

    # (d) Copia dist e TUTTO il contenuto di dist-electron in resources\app (nessun filtro per data)
    $appDir = Join-Path $outDir "resources\app"
    New-Item -ItemType Directory -Path $appDir -Force | Out-Null

    Write-Host "Copia di dist e dist-electron in '$appDir'..."
    Copy-Item -LiteralPath $distDir -Destination (Join-Path $appDir "dist") -Recurse -Force
    Copy-Item -LiteralPath $distElectronDir -Destination (Join-Path $appDir "dist-electron") -Recurse -Force

    # (e) Scrive in resources\app un package.json con soli name = "aura-music-player", version e main = "dist-electron/main.js", SENZA productName e SENZA BOM
    $sourcePkg = Get-Content -LiteralPath (Join-Path $repoRoot "package.json") -Raw | ConvertFrom-Json
    $pkgObj = [ordered]@{
        name    = "aura-music-player"
        version = [string]$sourcePkg.version
        main    = "dist-electron/main.js"
    }
    $pkgJson = $pkgObj | ConvertTo-Json -Depth 2
    $pkgPath = Join-Path $appDir "package.json"
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($pkgPath, $pkgJson, $utf8NoBom)

    Write-Host "Build portatile completata con successo in: $outDir"
} finally {
    Pop-Location
}
