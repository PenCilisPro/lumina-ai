<#
  Lumina runner on your Windows PC.

  Gives Lumina Code (web, iPhone) and Lumina Bot a Linux computer that runs
  on this PC, in its own small WSL distro called "lumina" (Alpine Linux).
  That distro can't see your Windows files or start Windows programs.
  Lumina reaches it at a fixed https address from Tailscale Funnel, so
  there are no router ports to open.

  Everything stays under 5 GB, for good:
    - Lumina's sandbox user can write only to a fixed 2 GB workspace and to
      memory, so nothing it does grows the distro's disk (a 4 GB WSL disk
      cap is tried too, where WSL can shrink it)
    - temp files live in memory; logs and caches are trimmed every 30 min
    - nothing else is written on Windows except this script and a shortcut

  Usage (PowerShell, no admin needed once WSL is installed):
    .\lumina-pc.ps1 install -Allow you@example.com
    .\lumina-pc.ps1 status      address, running or not, disk use
    .\lumina-pc.ps1 start       start it now (it also starts when you sign in)
    .\lumina-pc.ps1 stop
    .\lumina-pc.ps1 update      new runner code; keeps your files and sign-ins
    .\lumina-pc.ps1 uninstall   removes the distro, its disk and the shortcut

  See runner/pc/README.md for the whole walkthrough.
#>
param(
  [Parameter(Position = 0)]
  [ValidateSet('install', 'status', 'start', 'stop', 'update', 'uninstall')]
  [string]$Action = 'status',
  [string]$Allow = '',
  [ValidateRange(256, 2560)][int]$WorkspaceMB = 2048,
  [string]$Location = (Join-Path $env:LOCALAPPDATA 'Lumina\wsl'),
  [switch]$Yes
)

$ErrorActionPreference = 'Stop'
$env:WSL_UTF8 = '1'   # plain text from wsl.exe, not UTF-16

$Distro = 'lumina'
$DiskCap = '4GB'
$Repo = 'https://github.com/PenCilisPro/lumina-ai'
$Port = 18787
$Startup = Join-Path ([Environment]::GetFolderPath('Startup')) 'Lumina runner.lnk'
$Conhost = Join-Path $env:WINDIR 'System32\conhost.exe'
$RunArgs = "--headless wsl.exe -d $Distro -u root --cd / -- /opt/lumina/start.sh"

function Say([string]$t) { Write-Host $t }
function Step([string]$t) { Write-Host ''; Write-Host "== $t" -ForegroundColor Cyan }
function Stop-Setup([string]$t) { Write-Host ''; Write-Host $t -ForegroundColor Yellow; exit 1 }

function Invoke-WslRaw([string[]]$WslArgs, [switch]$StdoutOnly) {
  # Every wsl.exe call goes through here. It returns what wsl.exe prints, as
  # lines, never throws, and leaves $LASTEXITCODE for the caller to judge.
  # - Arguments come as one array: passed loose, PowerShell would read -d as
  #   its own -Debug switch and drop "--".
  # - Windows PowerShell 5.1 turns any line a native program writes to stderr
  #   into a terminating error while $ErrorActionPreference is 'Stop', even
  #   with 2>$null (wsl --manage --resize prints e2fsck's banner there). So
  #   wsl.exe runs with 'Continue' here and stderr comes back as plain lines.
  $eap = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    & wsl.exe @WslArgs 2>&1 | ForEach-Object {
      if ($_ -is [System.Management.Automation.ErrorRecord]) { if (-not $StdoutOnly) { "$_" } } else { "$_" }
    }
  } finally { $ErrorActionPreference = $eap }
}

function Invoke-Wsl([string[]]$WslArgs) {
  # Shows wsl.exe's output as it comes and stops the script if it fails.
  Invoke-WslRaw $WslArgs | ForEach-Object { Write-Host $_ }
  if ($LASTEXITCODE -ne 0) { throw "wsl.exe $($WslArgs -join ' ') failed (exit $LASTEXITCODE)" }
}

function Get-WslVersion {
  $out = (Invoke-WslRaw @('--version') -StdoutOnly) -join "`n"
  if ($LASTEXITCODE -ne 0 -or -not $out) { return $null }
  $m = [regex]::Match($out, '(\d+)\.(\d+)\.(\d+)')
  if (-not $m.Success) { return $null }
  return [version]"$($m.Groups[1].Value).$($m.Groups[2].Value).$($m.Groups[3].Value)"
}

function Test-Distro {
  $names = (Invoke-WslRaw @('--list', '--quiet') -StdoutOnly) | ForEach-Object { $_.Trim([char]0, ' ') }
  return ($names -contains $Distro)
}

function Test-Running {
  $names = (Invoke-WslRaw @('--list', '--running', '--quiet') -StdoutOnly) | ForEach-Object { $_.Trim([char]0, ' ') }
  return ($names -contains $Distro)
}

function In-Distro([string]$cmd) {
  # runs a line of sh in the distro as root; returns its output
  $o = Invoke-WslRaw @('-d', $Distro, '-u', 'root', '--cd', '/', '--', 'sh', '-c', $cmd) -StdoutOnly
  return ($o -join "`n").Trim()
}

function Start-Runner {
  Start-Process -FilePath $Conhost -ArgumentList $RunArgs -WindowStyle Hidden
  for ($i = 0; $i -lt 30; $i++) {
    Start-Sleep -Seconds 2
    $h = In-Distro "wget -qO- http://127.0.0.1:$Port/health 2>/dev/null"
    if ($h -match '"ok"\s*:\s*true') { return $true }
  }
  return $false
}

function Get-VhdxSizeGB {
  $f = Join-Path $Location 'ext4.vhdx'
  if (Test-Path $f) { return [math]::Round((Get-Item $f).Length / 1GB, 2) }
  return $null
}

function Show-Status {
  if (-not (Test-Distro)) { Say "The Lumina runner isn't installed. Run: .\lumina-pc.ps1 install -Allow you@example.com"; return }
  $running = Test-Running
  $url = In-Distro 'cat /var/lib/lumina/url 2>/dev/null'
  $health = if ($running) { In-Distro "wget -qO- http://127.0.0.1:$Port/health 2>/dev/null" } else { '' }
  Say ("Runner:      " + $(if ($health -match '"ok"\s*:\s*true') { 'running' } elseif ($running) { 'starting or stopped (see /var/log/lumina/runner.log)' } else { 'not running (.\lumina-pc.ps1 start)' }))
  Say "Address:     $url"
  Say "Disk file:   $(Get-VhdxSizeGB) GB on Windows (capped at $DiskCap)"
  if ($running) {
    $sys = In-Distro 'df -m / | awk ''NR==2 {print $3}'''
    $ws = (In-Distro 'df -m /workspace | awk ''NR==2 {print $3, $2}''') -split ' '
    Say "System:      $sys MB used"
    if ($ws.Count -eq 2) { Say "Workspace:   $($ws[0]) of $($ws[1]) MB used" }
  }
  Say ("Starts with Windows: " + $(if (Test-Path $Startup) { 'yes' } else { 'no' }))
}

function Install-Runner {
  if ($Allow -notmatch '^[^@\s,]+@[^@\s,]+\.[^@\s,]+$') { Stop-Setup 'Give your Lumina sign-in email: .\lumina-pc.ps1 install -Allow you@example.com' }

  Step 'Checking WSL'
  $v = Get-WslVersion
  if (-not $v) {
    Stop-Setup "WSL isn't installed (or is the old built-in one). In PowerShell as administrator run:`n  wsl --install --no-distribution`nRestart the PC, then run this again."
  }
  if ($v -lt [version]'2.5.0') {
    Say "WSL $v is too old to cap the disk size. Updating it..."
    Invoke-WslRaw @('--update') | ForEach-Object { Say $_ }
    $v = Get-WslVersion
    if (-not $v -or $v -lt [version]'2.5.0') { Stop-Setup 'WSL is still older than 2.5. Run "wsl --update" in PowerShell as administrator, then run this again.' }
  }
  Say "WSL $v"
  if (Test-Distro) { Stop-Setup 'A WSL distro named "lumina" already exists. Use .\lumina-pc.ps1 update, or uninstall first.' }

  Step 'Downloading Alpine Linux (about 4 MB)'
  $base = 'https://dl-cdn.alpinelinux.org/alpine/latest-stable/releases/x86_64'
  $yaml = (Invoke-WebRequest -UseBasicParsing "$base/latest-releases.yaml").Content
  if ($yaml -is [byte[]]) { $yaml = [Text.Encoding]::UTF8.GetString($yaml) }
  $m = [regex]::Match($yaml, '(?ms)flavor:\s*alpine-minirootfs\s*$.*?file:\s*(\S+).*?sha256:\s*([0-9a-f]{64})')
  if (-not $m.Success) { Stop-Setup "Couldn't find Alpine's download. Try again later." }
  $file = $m.Groups[1].Value
  $tar = Join-Path $env:TEMP $file
  Invoke-WebRequest -UseBasicParsing "$base/$file" -OutFile $tar
  if ((Get-FileHash -Algorithm SHA256 $tar).Hash.ToLower() -ne $m.Groups[2].Value) { Remove-Item $tar -Force; Stop-Setup 'The download was damaged (checksum mismatch). Run this again.' }
  Say $file

  Step "Creating the lumina distro in $Location"
  New-Item -ItemType Directory -Force -Path $Location | Out-Null
  Invoke-Wsl @('--import', $Distro, $Location, $tar, '--version', '2')
  Remove-Item $tar -Force

  Step "Capping its disk at $DiskCap"
  if (-not $Yes) {
    $ok = Read-Host 'This restarts WSL for a moment, which closes any open WSL windows. Go on? (y/n)'
    if ($ok -notmatch '^[yY]') { Say "Skipped. That's fine: Lumina can only write to its fixed $WorkspaceMB MB workspace, so it stays small." }
  }
  if ($Yes -or $ok -match '^[yY]') {
    Invoke-WslRaw @('--shutdown') | Out-Null
    Start-Sleep -Seconds 8   # let the WSL service finish stopping
    Invoke-WslRaw @('--manage', $Distro, '--resize', $DiskCap) | Out-Null
    if ($LASTEXITCODE -ne 0) {
      # Some WSL versions (3.0.5 among them) can't shrink a new distro's
      # disk below its 1 TB default. The cap that matters still holds: the
      # sandbox user can write only to the fixed 2 GB workspace and to RAM.
      Say "WSL can't shrink this disk on your version, which is fine: Lumina can only write to its fixed $WorkspaceMB MB workspace, so it stays small. status shows the real size."
    }
    # give deleted space back to Windows (best effort; not on every WSL)
    Invoke-WslRaw @('--manage', $Distro, '--set-sparse', 'true') | Out-Null
  }

  Step 'Setting up the runner inside the distro (about 10 minutes)'
  $boot = 'apk add --no-cache git >/dev/null && git clone -q --depth 1 --filter=blob:none --no-checkout $1 /opt/lumina-src && cd /opt/lumina-src && git sparse-checkout set --no-cone /runner/ /js/supabase-config.js && git checkout -q && sh runner/pc/setup-wsl.sh --allow $2 --workspace-mb $3'
  Invoke-Wsl @('-d', $Distro, '-u', 'root', '--cd', '/', '--', 'sh', '-c', $boot, 'sh', $Repo, $Allow, "$WorkspaceMB")

  Step 'Starting it now and whenever you sign in to Windows'
  Invoke-WslRaw @('--terminate', $Distro) | Out-Null   # applies the sandbox settings
  $sh = (New-Object -ComObject WScript.Shell).CreateShortcut($Startup)
  $sh.TargetPath = $Conhost
  $sh.Arguments = $RunArgs
  $sh.WindowStyle = 7
  $sh.Description = 'Lumina runner (WSL distro "lumina")'
  $sh.Save()
  if (-not (Start-Runner)) { Say 'It installed but did not answer yet. Check with .\lumina-pc.ps1 status in a minute.' }

  Step 'Done'
  Show-Status
  $url = In-Distro 'cat /var/lib/lumina/url 2>/dev/null'
  Say ''
  Say 'Next:'
  Say "  1. Vercel: set LUMINA_RUNNER_URL to $url and redeploy."
  Say '  2. Tailscale admin console (login.tailscale.com): Machines, lumina, ... menu, Disable key expiry.'
  Say '     Otherwise the address stops working after 180 days.'
}

switch ($Action) {
  'install' { Install-Runner }
  'status' { Show-Status }
  'start' {
    if (-not (Test-Distro)) { Stop-Setup 'Not installed yet.' }
    if (Start-Runner) { Say 'Running.' } else { Say 'Started, but no answer yet. Try .\lumina-pc.ps1 status in a minute.' }
  }
  'stop' { Invoke-WslRaw @('--terminate', $Distro) | Out-Null; Say 'Stopped. It starts again when you sign in, or with .\lumina-pc.ps1 start.' }
  'update' {
    if (-not (Test-Distro)) { Stop-Setup 'Not installed yet.' }
    Invoke-Wsl @('-d', $Distro, '-u', 'root', '--cd', '/', '--', 'sh', '-c', 'cd /opt/lumina-src && git pull -q --depth 1 && sh runner/pc/setup-wsl.sh --update')
    Invoke-WslRaw @('--terminate', $Distro) | Out-Null
    if (Start-Runner) { Say 'Updated and running.' } else { Say 'Updated. No answer yet; check .\lumina-pc.ps1 status in a minute.' }
  }
  'uninstall' {
    if (-not $Yes) {
      $ok = Read-Host 'This deletes the lumina distro and every file in its workspace. Type DELETE to go on'
      if ($ok -ne 'DELETE') { Say 'Nothing changed.'; exit 0 }
    }
    if (Test-Distro) { Invoke-WslRaw @('--unregister', $Distro) | Out-Null }
    if (Test-Path $Startup) { Remove-Item $Startup -Force }
    if (Test-Path $Location) { Remove-Item $Location -Recurse -Force }
    Say 'Removed. You can also delete the "lumina" machine in your Tailscale admin console.'
  }
}
