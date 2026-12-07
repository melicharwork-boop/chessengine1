<#
Engine manager for the human-centered chess engine, on a Windows PC with an
NVIDIA graphics card. Install-or-Update-Engine.bat downloads the newest copy of
this script from the latest GitHub release and runs it, so you never need to
run it yourself.

It opens a menu:
  1  Install or update everything (only what has a newer version is downloaded)
  2  Change the engine's settings (style, ratings, soundness, networks, ...)
  3  Download more networks (other Lc0 networks, other Maia-3 sizes)
  4  Show what is installed
  5  Install or update the Human Chess GUI only
  0  Exit

Install folder (by default C:\chess\engine):
  engine\        lc0.exe, its DLLs and lc0.config (the engine's settings)
  nets\          Maia-3 (the human model) and Lc0 networks
  stockfish\     stockfish.exe (the soundness check)
  gui\           the Human Chess GUI (Nibbler with the engine's explanations)
  nibbler\       the Nibbler chess GUI
  versions.json  what is installed, so updates know what changed

Parameters:
  -InstallDir   where to install (default: the folder of the launcher if it
                is an install folder, otherwise C:\chess\engine)
  -Update       install or update without showing the menu
  -NoNibbler    don't install or update the Nibbler GUI
  -Launcher     the .bat that started this script; it is copied into the
                install folder so the desktop shortcut keeps working
#>
param(
    [string]$InstallDir = "",
    [switch]$Update,
    [switch]$NoNibbler,
    [string]$Launcher = ""
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Repo = "melicharwork-boop/chessengine1"
$UserAgent = "human-chess-engine-setup"
$ApiHeaders = @{ "User-Agent" = $UserAgent; "Accept" = "application/vnd.github+json" }

if (-not $InstallDir) {
    $InstallDir = "C:\chess\engine"
    if ($Launcher -and (Test-Path $Launcher)) {
        $launcherDir = Split-Path (Resolve-Path $Launcher).Path
        if (Test-Path (Join-Path $launcherDir "versions.json")) { $InstallDir = $launcherDir }
    }
}

$EngineDir = Join-Path $InstallDir "engine"
$NetsDir = Join-Path $InstallDir "nets"
$StockfishDir = Join-Path $InstallDir "stockfish"
$NibblerDir = Join-Path $InstallDir "nibbler"
$GuiDir = Join-Path $InstallDir "gui"
$GuiExe = Join-Path $GuiDir "HumanChessGUI.exe"
$Lc0Exe = Join-Path $EngineDir "lc0.exe"
$SfExe = Join-Path $StockfishDir "stockfish.exe"
$ConfigPath = Join-Path $EngineDir "lc0.config"
$StatePath = Join-Path $InstallDir "versions.json"

# The defaults written to a new lc0.config
$Defaults = [ordered]@{
    "opponent-model-rating"     = "2100"
    "opponent-model-own-rating" = "2100"
    "style"                     = "Practical"
}

# ================================================================ helpers

function Step([string]$Text) {
    Write-Host ""
    Write-Host "== $Text" -ForegroundColor Cyan
}
function Info([string]$Text) { Write-Host "   $Text" }
function Good([string]$Text) { Write-Host "   $Text" -ForegroundColor Green }
function Warn([string]$Text) { Write-Host "   $Text" -ForegroundColor Yellow }

# A problem that stops the current task (the menu keeps running)
function Stop-Task([string]$Text) { throw [System.InvalidOperationException]::new($Text) }

function Show-Problem($ErrorRecord) {
    Write-Host ""
    Write-Host $ErrorRecord.Exception.Message -ForegroundColor Red
    if (-not ($ErrorRecord.Exception -is [System.InvalidOperationException])) {
        Write-Host $ErrorRecord.InvocationInfo.PositionMessage -ForegroundColor DarkRed
    }
    Write-Host "If you can't fix this, copy the red text and send it to Claude." -ForegroundColor Red
}

# One key press, without Enter where the console allows it
function Read-Key([string]$Prompt) {
    Write-Host ""
    Write-Host -NoNewline "$Prompt "
    try {
        $key = $Host.UI.RawUI.ReadKey("NoEcho,IncludeKeyDown")
        $char = [string]$key.Character
        Write-Host $char
        return $char.ToUpper()
    } catch {
        return ([string](Read-Host)).Trim().ToUpper()
    }
}

function Wait-Key { [void](Read-Key "Press any key to go back to the menu.") }

function Get-Json([string]$Url) {
    return Invoke-RestMethod -Uri $Url -Headers $ApiHeaders -UseBasicParsing
}

# Downloads a file, with a progress bar, and checks its SHA-256 when one is
# given. An interrupted download resumes where it stopped: the partial file
# is kept in the install folder's "downloads" folder, also across runs.
function Get-File([string]$Url, [string]$Destination, [string]$Sha256 = "") {
    New-Item -ItemType Directory -Force (Split-Path $Destination) | Out-Null
    $partDir = Join-Path $InstallDir "downloads"
    New-Item -ItemType Directory -Force $partDir | Out-Null
    $part = Join-Path $partDir ((Split-Path $Destination -Leaf) + ".part")
    $curl = Get-Command curl.exe -ErrorAction SilentlyContinue
    $ok = $false
    $attempts = 20
    for ($attempt = 1; $attempt -le $attempts -and -not $ok; $attempt++) {
        try {
            if ($curl) {
                $resume = @()
                if ((Test-Path $part) -and (Get-Item $part).Length -gt 0) {
                    $resume = @("-C", "-")
                    if ($attempt -eq 1) { Info ("Resuming an earlier download at {0}..." -f (Format-Size (Get-Item $part).Length)) }
                }
                & $curl.Source -L --fail --connect-timeout 30 --speed-limit 1024 --speed-time 60 --progress-bar -A $UserAgent @resume -o $part $Url
                $code = $LASTEXITCODE
                # 33 or 416: the server can't resume (or the file is already
                # complete); the checksum below decides
                if ($code -eq 33 -or ($code -eq 22 -and $resume.Count -gt 0)) {
                    if ($Sha256 -and (Get-FileHash $part -Algorithm SHA256).Hash -eq $Sha256.ToUpper()) { $ok = $true; break }
                    Remove-Item $part -Force -ErrorAction SilentlyContinue
                    throw "the server could not resume; starting over"
                }
                if ($code -ne 0) { throw "curl exit code $code" }
            } else {
                Invoke-WebRequest -Uri $Url -OutFile $part -UseBasicParsing -UserAgent $UserAgent
            }
            $ok = $true
        } catch {
            $have = ""
            if (Test-Path $part) { $have = " (have {0} so far)" -f (Format-Size (Get-Item $part).Length) }
            Warn "Download interrupted$have`: $_. Retrying ($attempt of $attempts)..."
            Start-Sleep -Seconds ([Math]::Min(60, 5 * $attempt))
        }
    }
    if (-not $ok) { Stop-Task "Could not download $Url. Check your internet connection and choose 1 again: the download continues where it stopped." }
    if ($Sha256) {
        $actual = (Get-FileHash $part -Algorithm SHA256).Hash
        if ($actual -ne $Sha256.ToUpper()) {
            Remove-Item $part -Force
            Stop-Task "The download of $Url was damaged (its checksum does not match). Choose 1 again to download it afresh."
        }
    }
    Move-Item $part $Destination -Force
}

# Unpacks a zip; Windows' tar is much faster than Expand-Archive.
function Expand-Zip([string]$Zip, [string]$Destination) {
    New-Item -ItemType Directory -Force $Destination | Out-Null
    $tar = Join-Path $env:SystemRoot "System32\tar.exe"
    if (Test-Path $tar) {
        & $tar -xf $Zip -C $Destination
        if ($LASTEXITCODE -eq 0) { return }
        Warn "tar could not unpack $Zip; trying Expand-Archive"
    }
    Expand-Archive -Path $Zip -DestinationPath $Destination -Force
}

function New-TempDir {
    $dir = Join-Path $env:TEMP ("human-engine-" + [Guid]::NewGuid().ToString("N").Substring(0, 8))
    New-Item -ItemType Directory -Force $dir | Out-Null
    return $dir
}

function New-Shortcut([string]$Path, [string]$Target, [string]$WorkDir, [string]$Description) {
    try {
        $shell = New-Object -ComObject WScript.Shell
        $link = $shell.CreateShortcut($Path)
        $link.TargetPath = $Target
        $link.WorkingDirectory = $WorkDir
        $link.Description = $Description
        $link.Save()
    } catch {
        Warn "Could not create the shortcut $Path : $_"
    }
}

function Format-Size([long]$Bytes) {
    if ($Bytes -ge 1GB) { return "{0:N1} GB" -f ($Bytes / 1GB) }
    return "{0:N0} MB" -f ($Bytes / 1MB)
}

# ---------------------------------------------------------------- state

$State = @{}
function Read-State {
    $State.Clear()
    if (Test-Path $StatePath) {
        try {
            $obj = Get-Content $StatePath -Raw | ConvertFrom-Json
            foreach ($p in $obj.PSObject.Properties) { $State[$p.Name] = [string]$p.Value }
        } catch {
            Warn "versions.json is unreadable; everything will be checked again."
        }
    }
}
function Save-State {
    New-Item -ItemType Directory -Force $InstallDir | Out-Null
    $State | ConvertTo-Json | Set-Content $StatePath -Encoding UTF8
}

# ---------------------------------------------------------------- lc0.config

# lc0.config holds one "--name=value" per line; lines starting with # are notes.
function Get-Setting([string]$Name) {
    if (-not (Test-Path $ConfigPath)) { return $null }
    $value = $null
    foreach ($line in Get-Content $ConfigPath) {
        $t = $line.Trim()
        if ($t.StartsWith("--$Name=")) { $value = $t.Substring($Name.Length + 3) }
    }
    return $value
}
function Set-Setting([string]$Name, [string]$Value) {
    $lines = @()
    if (Test-Path $ConfigPath) { $lines = @(Get-Content $ConfigPath) }
    $out = New-Object System.Collections.Generic.List[string]
    $done = $false
    foreach ($line in $lines) {
        if ($line.Trim().StartsWith("--$Name=")) {
            if (-not $done -and $Value -ne "") { $out.Add("--$Name=$Value") }
            $done = $true
        } else {
            $out.Add($line)
        }
    }
    if (-not $done -and $Value -ne "") { $out.Add("--$Name=$Value") }
    Set-Content $ConfigPath $out -Encoding ASCII
}

function Get-CpuThreads {
    $cores = [Environment]::ProcessorCount
    return [Math]::Max(2, [Math]::Min(8, [int]($cores / 2) - 2))
}

function Write-DefaultConfig([string]$NetPath, [string]$MaiaPath) {
    $threads = Get-CpuThreads
    $text = @"
# Settings for the human-centered engine, read by lc0.exe at startup.
# One setting per line; lines starting with # are notes. Change them with
# "Install-or-Update-Engine.bat" (menu 2) or in Notepad. Options you set in a
# chess GUI override these.
#
# Ratings are Lichess ratings (FIDE 1800 to 2400 is about Lichess 2000 to 2500).
# Style: Trap, Practical, Coach, Sound or Custom (see HUMAN_CENTERED.md).

--weights=$NetPath
--opponent-model-weights=$MaiaPath
--opponent-stockfish-path=$SfExe
--opponent-model-rating=$($Defaults["opponent-model-rating"])
--opponent-model-own-rating=$($Defaults["opponent-model-own-rating"])
--style=$($Defaults["style"])
--opponent-deep-tactics-threads=$threads
"@
    Set-Content $ConfigPath $text -Encoding ASCII
}

# ---------------------------------------------------------------- release

$script:Release = $null
$script:Manifest = $null
$script:Assets = @{}
$script:Tmp = $null

function Get-TempDir {
    if (-not $script:Tmp) { $script:Tmp = New-TempDir }
    return $script:Tmp
}

function Get-Manifest {
    if ($script:Manifest) { return $script:Manifest }
    try {
        $script:Release = Get-Json "https://api.github.com/repos/$Repo/releases/latest"
    } catch {
        Stop-Task "Could not reach GitHub to find the latest engine build: $_"
    }
    $script:Assets = @{}
    foreach ($a in $script:Release.assets) { $script:Assets[$a.name] = $a.browser_download_url }
    if (-not $script:Assets.ContainsKey("manifest.json")) { Stop-Task "The latest release ($($script:Release.tag_name)) has no manifest.json." }
    $path = Join-Path (Get-TempDir) "manifest.json"
    Get-File $script:Assets["manifest.json"] $path
    $script:Manifest = Get-Content $path -Raw | ConvertFrom-Json
    return $script:Manifest
}

function Get-Asset([string]$Name, [string]$Destination, [string]$Sha256) {
    if (-not $script:Assets.ContainsKey($Name)) { Stop-Task "The release $($script:Release.tag_name) has no $Name." }
    Get-File $script:Assets[$Name] $Destination $Sha256
}

function Get-RecommendedNet($Manifest) {
    $net = $Manifest.lc0_nets | Where-Object { $_.recommended } | Select-Object -First 1
    if (-not $net) { $net = $Manifest.lc0_nets | Select-Object -First 1 }
    return $net
}

function Install-Maia($m) {
    $path = Join-Path $NetsDir $m.file
    Info "Downloading $($m.file)..."
    Get-Asset $m.file $path $m.sha256
    $State["maia:" + $m.file] = $m.sha256
    Save-State
}

function Install-Lc0Net($net) {
    $path = Join-Path $NetsDir $net.file
    Info "Downloading $($net.name), about $($net.size_mb) MB..."
    # The checksum (measured by GitHub when the release was built) catches a
    # download that was cut short, which lc0 reports as "the file is truncated"
    Get-File $net.url $path ([string]$net.sha256)
    $State["net:" + $net.file] = [string]$net.sha256
    Save-State
}

# Whether a downloaded Lc0 network is complete. The file's checksum is
# computed once and remembered in versions.json.
function Test-Lc0Net($net) {
    $path = Join-Path $NetsDir $net.file
    if (-not (Test-Path $path)) { return $false }
    if (-not $net.sha256) { return $true }
    if ($State["net:" + $net.file] -eq $net.sha256) { return $true }
    Info "Checking $($net.file)..."
    $actual = (Get-FileHash $path -Algorithm SHA256).Hash
    if ($actual -eq ([string]$net.sha256).ToUpper()) {
        $State["net:" + $net.file] = [string]$net.sha256
        Save-State
        return $true
    }
    Warn "$($net.file) is incomplete or damaged; downloading it again."
    Remove-Item $path -Force
    $State.Remove("net:" + $net.file)
    Save-State
    return $false
}

# ================================================================ NVIDIA runtime by hand

# The runtime zip is 1.2 GB, so it can also be downloaded with a download
# manager or a torrent client and put in one of these folders.
function Get-RuntimeFolders {
    $folders = @((Join-Path $InstallDir "downloads"))
    try {
        $dl = (New-Object -ComObject Shell.Application).NameSpace("shell:Downloads").Self.Path
        if ($dl) { $folders += $dl }
    } catch { }
    $folders += (Join-Path $env:USERPROFILE "Downloads")
    return $folders | Select-Object -Unique
}

# Whether a zip downloaded by hand is the runtime this build needs: either
# its checksum matches, or it holds the right DLLs and runtime label.
function Test-RuntimeZip([string]$Zip, $Manifest) {
    $hash = (Get-FileHash $Zip -Algorithm SHA256).Hash
    if ($hash -eq ([string]$Manifest.runtime.sha256).ToUpper()) { return $true }
    try {
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        $archive = [System.IO.Compression.ZipFile]::OpenRead($Zip)
        try {
            $names = @($archive.Entries | ForEach-Object { $_.Name })
            foreach ($need in "cudnn64_9.dll", "cublas64_13.dll", "cublasLt64_13.dll") {
                if ($names -notcontains $need) { Warn "$Zip has no $need"; return $false }
            }
            $label = $archive.Entries | Where-Object { $_.Name -eq "runtime-id.txt" } | Select-Object -First 1
            if ($label) {
                $reader = New-Object System.IO.StreamReader($label.Open())
                $id = $reader.ReadToEnd().Trim()
                $reader.Close()
                if ($id -ne $Manifest.runtime.id) { Warn "$Zip is runtime $id, but this build needs $($Manifest.runtime.id)"; return $false }
            }
            # Reading every entry's data checks that the zip is complete
            foreach ($e in $archive.Entries) { $s = $e.Open(); $s.CopyTo([System.IO.Stream]::Null); $s.Close() }
            return $true
        } finally { $archive.Dispose() }
    } catch {
        Warn "$Zip is incomplete or damaged ($($_.Exception.Message))"
        return $false
    }
}

function Find-RuntimeZip($Manifest) {
    foreach ($folder in Get-RuntimeFolders) {
        $candidate = Join-Path $folder $Manifest.runtime.file
        if (Test-Path $candidate) {
            Info "Found $candidate; checking it..."
            if (Test-RuntimeZip $candidate $Manifest) {
                Good "Using the runtime you downloaded"
                return $candidate
            }
        }
    }
    return $null
}

function Request-RuntimeZip($Manifest) {
    $url = $script:Assets[$Manifest.runtime.file]
    $folder = Join-Path $InstallDir "downloads"
    New-Item -ItemType Directory -Force $folder | Out-Null
    Write-Host ""
    Write-Host "   The NVIDIA runtime is a 1.2 GB download."
    Write-Host "   D  Download it now"
    Write-Host "   M  I'll download it myself (download manager or torrent)"
    $k = Read-Key "   Choose:"
    if ($k -ne "M") { return $null }
    Write-Host ""
    Write-Host "   Download this file (the link is also copied to your clipboard):"
    Write-Host "   $url" -ForegroundColor White
    Write-Host "   and save it, without renaming, in your Downloads folder or in:"
    Write-Host "   $folder" -ForegroundColor White
    try { Set-Clipboard -Value $url } catch { }
    try { Start-Process explorer.exe $folder } catch { }
    while ($true) {
        $k = Read-Key "   Press any key when the download has finished (0 to cancel):"
        if ($k -eq "0") { Stop-Task "Cancelled. Choose 1 again when the runtime file is in place." }
        $zip = Find-RuntimeZip $Manifest
        if ($zip) { return $zip }
        Warn "No complete $($Manifest.runtime.file) found yet in: $((Get-RuntimeFolders) -join ', ')"
    }
}

# ================================================================ 1: install / update

function Test-Driver([int]$MinDriver) {
    Step "Checking the NVIDIA graphics driver"
    $smi = Get-Command nvidia-smi.exe -ErrorAction SilentlyContinue
    $smiPath = $null
    if ($smi) { $smiPath = $smi.Source }
    if (-not $smiPath) {
        $candidate = Join-Path $env:ProgramFiles "NVIDIA Corporation\NVSMI\nvidia-smi.exe"
        if (Test-Path $candidate) { $smiPath = $candidate }
    }
    if (-not $smiPath) {
        Stop-Task "No NVIDIA driver found. Install the latest driver for your graphics card from https://www.nvidia.com/Download/index.aspx (or the NVIDIA App), restart the PC, and try again."
    }
    $gpuLine = (& $smiPath --query-gpu=name,driver_version --format=csv,noheader 2>$null | Select-Object -First 1)
    if (-not $gpuLine) { Stop-Task "nvidia-smi found no NVIDIA graphics card. This engine needs one." }
    $parts = $gpuLine.Split(",") | ForEach-Object { $_.Trim() }
    $driver = $parts[1]
    Info "$($parts[0]), driver $driver"
    if ([int]($driver.Split(".")[0]) -lt $MinDriver) {
        Stop-Task "Your NVIDIA driver ($driver) is too old: the engine needs version $MinDriver or newer. Update it from the NVIDIA App or https://www.nvidia.com/Download/index.aspx, restart, and try again."
    }
}

function Test-EngineRunning {
    $running = Get-Process lc0, stockfish -ErrorAction SilentlyContinue | Where-Object {
        try { $_.Path -and $_.Path.StartsWith($InstallDir, [StringComparison]::OrdinalIgnoreCase) } catch { $false }
    }
    if ($running) { Stop-Task "The engine is running. Close your chess GUI (Nibbler, En Croissant, ...) and try again." }
}

# The Human Chess GUI from the release. Sets $script:GuiChanged when it was
# installed or updated.
function Install-Gui($Manifest) {
    $script:GuiChanged = $false
    if (-not $Manifest.gui) { Stop-Task "The latest release ($($script:Release.tag_name)) has no Human Chess GUI yet." }
    $found = Test-Path $GuiExe
    if ($State["gui_id"] -eq $Manifest.gui.id -and $found) {
        Good "The Human Chess GUI is up to date ($($Manifest.gui.id))"
    } else {
        $running = Get-Process -Name "HumanChessGUI" -ErrorAction SilentlyContinue
        if ($running) { Stop-Task "The Human Chess GUI is open. Close it and try again." }
        Info "Downloading the Human Chess GUI..."
        $zip = Join-Path (Get-TempDir) $Manifest.gui.file
        Get-Asset $Manifest.gui.file $zip $Manifest.gui.sha256
        # Its settings live in %APPDATA%, so replacing the folder keeps them.
        if (Test-Path $GuiDir) { Remove-Item $GuiDir -Recurse -Force }
        Expand-Zip $zip $GuiDir
        if (-not (Test-Path $GuiExe)) { Stop-Task "The download has no HumanChessGUI.exe." }
        $State["gui_id"] = $Manifest.gui.id
        Save-State
        Good "Installed the Human Chess GUI ($($Manifest.gui.id))"
        $script:GuiChanged = $true
    }
    $desktop = [Environment]::GetFolderPath("Desktop")
    New-Shortcut (Join-Path $desktop "Human Chess GUI.lnk") $GuiExe $GuiDir "Human Chess GUI: analysis with the human-centered engine"
    $programs = [Environment]::GetFolderPath("Programs")
    if ($programs) {
        New-Shortcut (Join-Path $programs "Human Chess GUI.lnk") $GuiExe $GuiDir "Human Chess GUI: analysis with the human-centered engine"
    }
}

function Invoke-GuiUpdate {
    Read-State
    Step "Human Chess GUI"
    $manifest = Get-Manifest
    Install-Gui $manifest
    if (-not (Test-Path $Lc0Exe)) {
        Warn "The engine is not installed yet: choose 1 in the main menu, or the GUI has no engine to run."
    } elseif ($State["engine_build"] -ne [string]$manifest.build) {
        # The GUI needs an engine of the same build: an older lc0.exe sends
        # none of the details the GUI shows.
        Warn "Your engine (build $($State["engine_build"])) is older than this GUI (build $($manifest.build)). The GUI needs the new engine to show its details."
        $answer = Read-Key "Update the engine now too? [Y/n]"
        if ($answer -ne "N") {
            Invoke-Update
            return
        }
        Warn "Engine not updated: choose 1 in the main menu later."
    }
    Write-Host ""
    Write-Host "Start it from the desktop or the Start menu: Human Chess GUI." -ForegroundColor Green
    Write-Host "It finds the engine in $Lc0Exe by itself."
}

function Invoke-Update {
    if (-not [Environment]::Is64BitOperatingSystem) { Stop-Task "This engine needs 64-bit Windows." }
    foreach ($d in $InstallDir, $EngineDir, $NetsDir, $StockfishDir) { New-Item -ItemType Directory -Force $d | Out-Null }
    Read-State
    Test-EngineRunning

    Step "Looking up the latest engine build"
    $manifest = Get-Manifest
    Info "Latest build: $($script:Release.tag_name), from $($manifest.date)"
    $minDriver = 580
    if ($manifest.min_driver) { $minDriver = [int]$manifest.min_driver }
    Test-Driver $minDriver
    $changes = @()
    $tmp = Get-TempDir

    # ---- engine
    Step "Engine (lc0.exe)"
    if ($State["engine_build"] -eq [string]$manifest.build -and (Test-Path $Lc0Exe)) {
        Good "Up to date (build $($manifest.build))"
    } else {
        Info "Downloading build $($manifest.build)..."
        $zip = Join-Path $tmp $manifest.engine.file
        Get-Asset $manifest.engine.file $zip $manifest.engine.sha256
        Expand-Zip $zip $EngineDir
        $State["engine_build"] = [string]$manifest.build
        $State["engine_commit"] = [string]$manifest.commit
        Save-State
        $changes += "engine build $($manifest.build)"
        Good "Installed build $($manifest.build)"
    }

    # ---- NVIDIA runtime
    Step "NVIDIA CUDA and cuDNN runtime"
    if ($State["runtime_id"] -eq $manifest.runtime.id -and (Test-Path (Join-Path $EngineDir "cudnn64_9.dll"))) {
        Good "Up to date ($($manifest.runtime.id))"
    } else {
        $zip = Find-RuntimeZip $manifest
        if (-not $zip -and -not $Update) {
            $zip = Request-RuntimeZip $manifest
        }
        if (-not $zip) {
            Info "Downloading $($manifest.runtime.id), about 1.2 GB. This takes a while..."
            $zip = Join-Path $tmp $manifest.runtime.file
            Get-Asset $manifest.runtime.file $zip $manifest.runtime.sha256
        }
        Expand-Zip $zip $EngineDir
        Remove-Item (Join-Path $EngineDir "runtime-id.txt") -Force -ErrorAction SilentlyContinue
        if ($zip.StartsWith($tmp)) { Remove-Item $zip -Force }
        $State["runtime_id"] = $manifest.runtime.id
        Save-State
        $changes += "NVIDIA runtime $($manifest.runtime.id)"
        Good "Installed $($manifest.runtime.id)"
    }

    # ---- Maia-3: the default one, and newer exports of any others you added
    Step "Maia-3 (the human move model)"
    foreach ($m in $manifest.maia) {
        $path = Join-Path $NetsDir $m.file
        $key = "maia:" + $m.file
        $wanted = ($m.file -eq $manifest.default_maia) -or $State.ContainsKey($key)
        if (-not $wanted) { continue }
        if ($State[$key] -eq $m.sha256 -and (Test-Path $path)) {
            Good "$($m.file) is up to date"
        } else {
            Install-Maia $m
            $changes += $m.file
            Good "Installed $($m.file)"
        }
    }

    # ---- Lc0 main network: the recommended one
    Step "Lc0 main network"
    $net = Get-RecommendedNet $manifest
    $netPath = Join-Path $NetsDir $net.file
    foreach ($n in $manifest.lc0_nets) {
        $isRecommended = $n.file -eq $net.file
        if (-not $isRecommended -and -not (Test-Path (Join-Path $NetsDir $n.file))) { continue }
        if (Test-Lc0Net $n) {
            Good "$($n.name) is installed and complete"
        } else {
            Install-Lc0Net $n
            $changes += "Lc0 network $($n.name)"
            Good "Installed $($n.name)"
        }
    }
    $previousRecommended = $State["recommended_net"]
    $State["recommended_net"] = $netPath
    Save-State

    # ---- Stockfish
    Step "Stockfish"
    $sf = $null
    try { $sf = Get-Json "https://api.github.com/repos/official-stockfish/Stockfish/releases/latest" }
    catch { Warn "Could not look up the latest Stockfish: $_" }
    if ($sf) {
        if ($State["stockfish_tag"] -eq $sf.tag_name -and (Test-Path $SfExe)) {
            Good "$($sf.name) is up to date"
        } else {
            $windows = @($sf.assets | Where-Object { $_.name -match "windows" -and $_.name -match "x86-64" -and $_.name -match "\.zip$" })
            # The universal build first (since Stockfish 19 it picks the fastest
            # code for the CPU itself), then AVX2, which every recent CPU has.
            $pick = $windows | Where-Object { $_.name -match "^stockfish-windows-x86-64\.zip$" } | Select-Object -First 1
            if (-not $pick) { $pick = $windows | Where-Object { $_.name -match "-avx2\.zip$" } | Select-Object -First 1 }
            if (-not $pick) { $pick = $windows | Select-Object -First 1 }
            if (-not $pick) {
                Warn "The latest Stockfish release has no Windows download I recognize; keeping the current one."
            } else {
                Info "Downloading $($sf.name) ($($pick.name))..."
                $zip = Join-Path $tmp $pick.name
                Get-File $pick.browser_download_url $zip
                $unpacked = Join-Path $tmp "stockfish"
                Expand-Zip $zip $unpacked
                $exe = Get-ChildItem $unpacked -Recurse -Filter "stockfish*.exe" | Sort-Object Length -Descending | Select-Object -First 1
                if (-not $exe) { Stop-Task "No stockfish .exe inside $($pick.name)" }
                Copy-Item $exe.FullName $SfExe -Force
                $State["stockfish_tag"] = $sf.tag_name
                Save-State
                $changes += $sf.name
                Good "Installed $($sf.name)"
            }
        }
    }
    if (-not (Test-Path $SfExe)) { Stop-Task "Stockfish is not installed, and the engine's soundness check needs it." }

    # ---- settings
    Step "Engine settings (lc0.config)"
    $maiaPath = Join-Path $NetsDir $manifest.default_maia
    if (-not (Test-Path $ConfigPath)) {
        Write-DefaultConfig $netPath $maiaPath
        Good "Wrote $ConfigPath with the default settings"
    } else {
        # Follow a new recommended network, unless you picked another one
        $current = Get-Setting "weights"
        if ($current -ne $netPath -and ((-not $current) -or (-not (Test-Path $current)) -or $current -eq $previousRecommended)) {
            Set-Setting "weights" $netPath
            Good "Main network is now $($net.name)"
        }
        $value = Get-Setting "opponent-model-weights"
        if ((-not $value) -or (-not (Test-Path $value))) { Set-Setting "opponent-model-weights" $maiaPath }
        Set-Setting "opponent-stockfish-path" $SfExe
        Good "Kept your settings"
    }

    # ---- check
    Step "Checking that the engine starts"
    $output = & $Lc0Exe --help 2>&1 | Out-String
    $code = $LASTEXITCODE
    if ($output -match "opponent-model-weights") {
        Good "lc0.exe starts"
    } elseif ($code -eq -1073741515) {
        Stop-Task "lc0.exe could not start because a DLL is missing. Delete $StatePath and run the update again to download everything."
    } else {
        Warn "lc0.exe did not answer as expected (exit code $code):"
        Write-Host $output
    }

    # ---- Human Chess GUI
    Step "Human Chess GUI"
    try {
        Install-Gui $manifest
        if ($script:GuiChanged) { $changes += "Human Chess GUI" }
    } catch {
        Warn "Could not install the Human Chess GUI: $($_.Exception.Message)"
    }

    # ---- Nibbler
    if (-not $NoNibbler) {
        Step "Nibbler (chess GUI)"
        try {
            $nib = Get-Json "https://api.github.com/repos/rooklift/nibbler/releases/latest"
            $found = Get-ChildItem $NibblerDir -Recurse -Filter "nibbler.exe" -ErrorAction SilentlyContinue | Select-Object -First 1
            if ($State["nibbler_tag"] -eq $nib.tag_name -and $found) {
                Good "Nibbler $($nib.tag_name) is up to date"
            } else {
                $pick = $nib.assets | Where-Object { $_.name -match "win" -and $_.name -match "\.zip$" } | Select-Object -First 1
                if (-not $pick) { throw "no Windows zip in Nibbler $($nib.tag_name)" }
                Info "Downloading Nibbler $($nib.tag_name)..."
                $zip = Join-Path $tmp $pick.name
                Get-File $pick.browser_download_url $zip
                if (Test-Path $NibblerDir) { Remove-Item $NibblerDir -Recurse -Force }
                Expand-Zip $zip $NibblerDir
                $found = Get-ChildItem $NibblerDir -Recurse -Filter "nibbler.exe" | Select-Object -First 1
                if (-not $found) { throw "no nibbler.exe in $($pick.name)" }
                $State["nibbler_tag"] = $nib.tag_name
                Save-State
                $changes += "Nibbler $($nib.tag_name)"
                Good "Installed Nibbler $($nib.tag_name)"
            }
            $desktop = [Environment]::GetFolderPath("Desktop")
            New-Shortcut (Join-Path $desktop "Nibbler.lnk") $found.FullName (Split-Path $found.FullName) "Nibbler chess GUI"
        } catch {
            Warn "Could not install Nibbler ($_). You can download it yourself from https://github.com/rooklift/nibbler/releases"
        }
    }

    # ---- shortcut to this manager
    $updater = Join-Path $InstallDir "Install-or-Update-Engine.bat"
    if ($Launcher -and (Test-Path $Launcher) -and ((Resolve-Path $Launcher).Path -ne $updater)) {
        Copy-Item $Launcher $updater -Force
    }
    if (Test-Path $updater) {
        $desktop = [Environment]::GetFolderPath("Desktop")
        New-Shortcut (Join-Path $desktop "Chess engine manager.lnk") $updater $InstallDir "Install, update and configure the human-centered chess engine"
    }

    Write-Host ""
    if ($changes.Count -gt 0) {
        Write-Host "Done. Installed or updated: $($changes -join ', ')" -ForegroundColor Green
    } else {
        Write-Host "Done. Everything was already up to date." -ForegroundColor Green
    }
    Write-Host ""
    Write-Host "Start the Human Chess GUI from the desktop or the Start menu; it finds the engine by itself."
    Write-Host "In another chess GUI, add this engine:"
    Write-Host "   $Lc0Exe" -ForegroundColor White
}

# ================================================================ 2: settings

function Read-Number([string]$Prompt, [double]$Min, [double]$Max) {
    $text = Read-Host "   $Prompt ($Min to $Max, Enter to keep)"
    if (-not $text) { return $null }
    $value = 0.0
    if (-not [double]::TryParse($text.Replace(",", "."), [Globalization.NumberStyles]::Float, [Globalization.CultureInfo]::InvariantCulture, [ref]$value) -or $value -lt $Min -or $value -gt $Max) {
        Warn "Not a number from $Min to $Max; nothing changed."
        return $null
    }
    return $value
}

# Picks one file from a list; returns its path or $null
function Select-File([string]$Title, $Files, [string]$Current) {
    if (-not $Files -or @($Files).Count -eq 0) {
        Warn "No such networks are downloaded yet. Use menu 3 to download some."
        return $null
    }
    Write-Host ""
    Write-Host "   $Title"
    $list = @($Files)
    for ($i = 0; $i -lt $list.Count; $i++) {
        $mark = "  "
        if ($list[$i].FullName -eq $Current) { $mark = "* " }
        Write-Host ("   {0}{1}  {2}  ({3})" -f $mark, ($i + 1), $list[$i].Name, (Format-Size $list[$i].Length))
    }
    $choice = Read-Host "   Number (Enter to keep the one marked *)"
    $n = 0
    if ([int]::TryParse($choice, [ref]$n) -and $n -ge 1 -and $n -le $list.Count) { return $list[$n - 1].FullName }
    return $null
}

function Show-Settings {
    while ($true) {
        if (-not (Test-Path $ConfigPath)) {
            Warn "The engine is not installed yet. Choose 1 in the main menu first."
            Wait-Key
            return
        }
        $style = Get-Setting "style"; if (-not $style) { $style = "Custom" }
        $ease = Get-Setting "player-ease"; if (-not $ease) { $ease = "0 (engine default)" }
        $loss = Get-Setting "soundness-max-loss"; if (-not $loss) { $loss = "100 (engine default)" }
        $threads = Get-Setting "opponent-deep-tactics-threads"; if (-not $threads) { $threads = "8 (engine default)" }
        $weights = Get-Setting "weights"
        $maia = Get-Setting "opponent-model-weights"

        Clear-Host
        Write-Host "Engine settings  ($ConfigPath)" -ForegroundColor Cyan
        Write-Host "A chess GUI's engine options override these while it runs."
        Write-Host ""
        Write-Host "   1  Style                       $style"
        Write-Host "   2  Opponent's rating (Lichess) $(Get-Setting 'opponent-model-rating')"
        Write-Host "   3  Your rating (Lichess)       $(Get-Setting 'opponent-model-own-rating')"
        Write-Host "   4  Soundness max loss (cp)     $loss    (Custom style only)"
        Write-Host "   5  Player ease (0 to 1)        $ease    (Custom style only)"
        Write-Host "   6  Main Lc0 network            $(if ($weights) { Split-Path $weights -Leaf })"
        Write-Host "   7  Maia-3 human model          $(if ($maia) { Split-Path $maia -Leaf })"
        Write-Host "   8  Stockfish threads           $threads"
        Write-Host "   9  Open the settings file in Notepad (every option)"
        Write-Host "   R  Reset to the defaults"
        Write-Host "   0  Back"
        $k = Read-Key "Choose:"
        switch ($k) {
            "1" {
                Write-Host ""
                Write-Host "   1  Trap       maximize the opponent's chances to go wrong (ease 0, max loss 150)"
                Write-Host "   2  Practical  balanced (ease 0.35, max loss 100)"
                Write-Host "   3  Coach      positions where natural moves keep the advantage (ease 0.7, max loss 60)"
                Write-Host "   4  Sound      stay near Stockfish's best, prefer the easier move (ease 0.5, max loss 20)"
                Write-Host "   5  Custom     use your own soundness max loss and player ease (4 and 5)"
                $s = Read-Key "Style:"
                $names = @{ "1" = "Trap"; "2" = "Practical"; "3" = "Coach"; "4" = "Sound"; "5" = "Custom" }
                if ($names.ContainsKey($s)) { Set-Setting "style" $names[$s] }
            }
            "2" { $v = Read-Number "Opponent's Lichess rating" 600 2900; if ($null -ne $v) { Set-Setting "opponent-model-rating" ([int]$v) } }
            "3" { $v = Read-Number "Your Lichess rating" 600 2900; if ($null -ne $v) { Set-Setting "opponent-model-own-rating" ([int]$v) } }
            "4" {
                $v = Read-Number "Most centipawns a move may lose against Stockfish's best" 0 1000
                if ($null -ne $v) { Set-Setting "soundness-max-loss" ([int]$v); Set-Setting "style" "Custom" }
            }
            "5" {
                $v = Read-Number "Player ease" 0 1
                if ($null -ne $v) { Set-Setting "player-ease" ($v.ToString([Globalization.CultureInfo]::InvariantCulture)); Set-Setting "style" "Custom" }
            }
            "6" {
                $files = Get-ChildItem $NetsDir -Filter "*.pb.gz" -ErrorAction SilentlyContinue | Sort-Object Name
                $p = Select-File "Main Lc0 networks you have:" $files $weights
                if ($p) { Set-Setting "weights" $p }
            }
            "7" {
                $files = Get-ChildItem $NetsDir -Filter "maia*.onnx" -ErrorAction SilentlyContinue | Sort-Object Length
                $p = Select-File "Maia-3 models you have (23m is the best balance; 79m is about as accurate and 2.4x slower; 5m is fastest):" $files $maia
                if ($p) { Set-Setting "opponent-model-weights" $p }
            }
            "8" { $v = Read-Number "Stockfish processes for the closer look (your CPU has $([Environment]::ProcessorCount) threads)" 1 64; if ($null -ne $v) { Set-Setting "opponent-deep-tactics-threads" ([int]$v) } }
            "9" { Start-Process notepad.exe $ConfigPath }
            "R" {
                $sure = Read-Key "Reset every setting to the defaults? Y/N:"
                if ($sure -eq "Y") {
                    $net = $State["recommended_net"]
                    if (-not $net) { $net = $weights }
                    $m = Join-Path $NetsDir "maia3-23m-fp16.onnx"
                    if (-not (Test-Path $m)) { $m = $maia }
                    Write-DefaultConfig $net $m
                }
            }
            "0" { return }
        }
    }
}

# ================================================================ 3: more networks

function Show-Downloads {
    $manifest = Get-Manifest
    while ($true) {
        Read-State
        Clear-Host
        Write-Host "Download more networks" -ForegroundColor Cyan
        Write-Host "Downloaded networks can then be chosen in menu 2 (settings)."
        $items = @()
        Write-Host ""
        Write-Host "   Maia-3 human models:"
        foreach ($m in $manifest.maia) {
            $items += [pscustomobject]@{ Kind = "maia"; Item = $m; Path = (Join-Path $NetsDir $m.file) }
            $have = if (Test-Path (Join-Path $NetsDir $m.file)) { "[have]" } else { "" }
            Write-Host ("   {0,2}  {1,-34} {2}" -f $items.Count, $m.file, $have)
        }
        Write-Host ""
        Write-Host "   Lc0 main networks (lczero.org's best networks):"
        foreach ($n in $manifest.lc0_nets) {
            $items += [pscustomobject]@{ Kind = "lc0"; Item = $n; Path = (Join-Path $NetsDir $n.file) }
            $have = if (Test-Path (Join-Path $NetsDir $n.file)) { "[have]" } else { "" }
            Write-Host ("   {0,2}  {1,-38} {2,5} MB {3}" -f $items.Count, $n.name, $n.size_mb, $have)
        }
        Write-Host ""
        Write-Host "    D  Delete a downloaded network"
        Write-Host "    0  Back"
        Write-Host ""
        $choice = (Read-Host "   Number to download").Trim().ToUpper()
        if ($choice -eq "0" -or $choice -eq "") { return }
        if ($choice -eq "D") { Remove-Network; continue }
        $n = 0
        if (-not ([int]::TryParse($choice, [ref]$n) -and $n -ge 1 -and $n -le $items.Count)) { continue }
        $pick = $items[$n - 1]
        try {
            if ($pick.Kind -eq "maia") { Install-Maia $pick.Item } else { Install-Lc0Net $pick.Item }
            Good "Downloaded $(Split-Path $pick.Path -Leaf)"
            if (Test-Path $ConfigPath) {
                $use = Read-Key "Use it now? Y/N:"
                if ($use -eq "Y") {
                    if ($pick.Kind -eq "maia") { Set-Setting "opponent-model-weights" $pick.Path } else { Set-Setting "weights" $pick.Path }
                    Good "The engine now uses it."
                }
            }
        } catch {
            Show-Problem $_
        }
        Wait-Key
    }
}

function Remove-Network {
    $files = Get-ChildItem $NetsDir -File -ErrorAction SilentlyContinue | Where-Object { $_.Name -match "\.(pb\.gz|onnx)$" } | Sort-Object Name
    $inUse = @((Get-Setting "weights"), (Get-Setting "opponent-model-weights"), (Get-Setting "player-model-weights"))
    $p = Select-File "Which network to delete?" $files ""
    if (-not $p) { return }
    if ($inUse -contains $p) {
        Warn "The engine uses this network. Choose another one in menu 2 first."
        Wait-Key
        return
    }
    Remove-Item $p -Force
    $leaf = Split-Path $p -Leaf
    $State.Remove("maia:" + $leaf)
    $State.Remove("net:" + $leaf)
    Save-State
    Good "Deleted $leaf"
    Wait-Key
}

# ================================================================ 4: status

function Show-Status {
    Read-State
    Clear-Host
    Write-Host "What is installed  ($InstallDir)" -ForegroundColor Cyan
    Write-Host ""
    if (-not (Test-Path $Lc0Exe)) {
        Warn "The engine is not installed yet. Choose 1 in the main menu."
    } else {
        Write-Host "   Engine build      $($State['engine_build'])  ($Lc0Exe)"
        Write-Host "   NVIDIA runtime    $($State['runtime_id'])"
        Write-Host "   Stockfish         $($State['stockfish_tag'])"
        Write-Host "   Human Chess GUI   $($State['gui_id'])"
        Write-Host "   Nibbler           $($State['nibbler_tag'])"
        Write-Host "   Settings file     $ConfigPath"
        Write-Host ""
        Write-Host "   Networks:"
        Get-ChildItem $NetsDir -File -ErrorAction SilentlyContinue | Where-Object { $_.Name -match "\.(pb\.gz|onnx)$" } | Sort-Object Name | ForEach-Object {
            $use = ""
            if ($_.FullName -eq (Get-Setting "weights")) { $use = "<- main network" }
            if ($_.FullName -eq (Get-Setting "opponent-model-weights")) { $use = "<- human model" }
            Write-Host ("     {0,-52} {1,8}  {2}" -f $_.Name, (Format-Size $_.Length), $use)
        }
    }
    try {
        $manifest = Get-Manifest
        Write-Host ""
        if ($State["engine_build"] -and [int]$State["engine_build"] -lt [int]$manifest.build) {
            Write-Host "   A newer engine build is available: $($manifest.build). Choose 1 to update." -ForegroundColor Yellow
        } elseif ($State["engine_build"]) {
            Good "The engine is the latest build."
        }
    } catch { }
    Wait-Key
}

# ================================================================ main

function Invoke-Safely([scriptblock]$Action) {
    try { & $Action } catch { Show-Problem $_; Wait-Key }
}

if ($Update) {
    try { Invoke-Update } catch { Show-Problem $_; exit 1 }
    exit 0
}

try { $Host.UI.RawUI.WindowTitle = "Chess engine manager" } catch { }
while ($true) {
    Read-State
    Clear-Host
    Write-Host "Human-centered chess engine: manager" -ForegroundColor Cyan
    Write-Host "Install folder: $InstallDir"
    if (-not (Test-Path $Lc0Exe)) {
        Write-Host "Not installed yet: choose 1." -ForegroundColor Yellow
    } else {
        if (Test-Path $ConfigPath) {
            Write-Host "Engine build $($State['engine_build']); style $(Get-Setting 'style'); ratings: opponent $(Get-Setting 'opponent-model-rating'), you $(Get-Setting 'opponent-model-own-rating')"
        } else {
            Write-Host "The install has not finished yet (no settings file): choose 1." -ForegroundColor Yellow
        }
    }
    Write-Host ""
    Write-Host "   1  Install or update everything"
    Write-Host "   2  Change the engine's settings"
    Write-Host "   3  Download more networks"
    Write-Host "   4  Show what is installed"
    Write-Host "   5  Install or update the Human Chess GUI only"
    Write-Host "   0  Exit"
    $k = Read-Key "Choose:"
    switch ($k) {
        "1" { Invoke-Safely { Invoke-Update; Wait-Key } }
        "2" { Invoke-Safely { Show-Settings } }
        "3" { Invoke-Safely { Show-Downloads } }
        "4" { Invoke-Safely { Show-Status } }
        "5" { Invoke-Safely { Invoke-GuiUpdate; Wait-Key } }
    }
    if ($k -eq "0" -or $k -eq "Q") { break }
}
if ($script:Tmp) { Remove-Item $script:Tmp -Recurse -Force -ErrorAction SilentlyContinue }
