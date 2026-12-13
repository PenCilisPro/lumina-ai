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

function Get-ShArgs([string]$Script) {
  # wsl.exe arguments that run a sh script in the distro as root.
  # wsl.exe doesn't hand Linux its arguments one by one: without --exec it
  # joins them into one line for the distro's shell, which read "$1" itself
  # and lost "sh -c ... $1" arguments. So the script travels as base64 (only
  # letters, digits, + / =) inside a single --exec argument, and is written
  # to a file before it runs, so it keeps the console.
  $b64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(($Script -replace "`r`n", "`n")))
  $line = 'f=$(mktemp) && echo ' + $b64 + ' | base64 -d >$f && sh $f; r=$?; rm -f $f; exit $r'
  return @('-d', $Distro, '-u', 'root', '--cd', '/', '--exec', 'sh', '-c', $line)
}

function In-Distro([string]$cmd) {
  # runs sh in the distro as root; returns its output (stdout only)
  $o = Invoke-WslRaw (Get-ShArgs $cmd) -StdoutOnly
  return ($o -join "`n").Trim()
}

function ConvertTo-ShQuoted([string]$s) { "'" + ($s -replace "'", "'\''") + "'" }

function Get-SetupScript([string[]]$SetupArgs) {
  # Gets the runner's code into /opt/lumina-src (fresh clone, or the latest
  # if it's there already), then runs setup-wsl.sh. Safe to run again.
  $q = ($SetupArgs | ForEach-Object { ConvertTo-ShQuoted $_ }) -join ' '
  # The DNS lines are runner/pc/dns.sh: WSL's own DNS can time out, so two
  # public servers go next to it. Network steps get three tries.
  @"
set -e
f=/etc/resolv.conf
if [ -L "`$f" ]; then c=`$(cat "`$f" 2>/dev/null); rm -f "`$f"; printf '%s\n' "`$c" >"`$f"; fi
for ns in 1.1.1.1 8.8.8.8; do grep -q "^nameserver `$ns`$" "`$f" 2>/dev/null || echo "nameserver `$ns" >>"`$f"; done
try() { n=1; until "`$@"; do [ `$n -ge 3 ] && return 1; n=`$((n+1)); echo "  network trouble, trying again (`$n of 3)"; sleep 5; done; }
get_code() {
  rm -rf /opt/lumina-src
  git clone -q --depth 1 --filter=blob:none --no-checkout $(ConvertTo-ShQuoted $Repo) /opt/lumina-src
}
if [ -f /opt/lumina-src/runner/pc/setup-wsl.sh ]; then
  cd /opt/lumina-src
  try git fetch -q --depth 1 origin main
  git reset -q --hard FETCH_HEAD
else
  command -v git >/dev/null || try apk add --no-cache git >/dev/null
  try get_code
  cd /opt/lumina-src
  git sparse-checkout set --no-cone /runner/ /js/supabase-config.js
  git checkout -q
fi
sh runner/pc/setup-wsl.sh $q
"@
}

function Invoke-Setup([string[]]$SetupArgs) {
  Invoke-Wsl (Get-ShArgs (Get-SetupScript $SetupArgs))
}

function Complete-Install {
  # The steps after setup-wsl.sh. Safe to run again (install and update both do).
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
  if (-not $url) { Say "No address yet: Tailscale sign-in didn't finish. Run .\lumina-pc.ps1 install -Allow you@example.com again to pick up from there."; return }
  Say 'Next:'
  Say "  1. Vercel: set LUMINA_RUNNER_URL to $url and redeploy."
  Say '  2. Tailscale admin console (login.tailscale.com): Machines, lumina, ... menu, Disable key expiry.'
  Say '     Otherwise the address stops working after 180 days.'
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
    $mtu = In-Distro 'cat /sys/class/net/eth0/mtu 2>/dev/null'
    $mtu = "$mtu".Trim()
    if ($mtu -match '^\d+$') { Say ("Packet size: $mtu" + $(if ([int]$mtu -lt 1500) { ' (below 1500: https through Funnel can stall; see the README)' } else { '' })) }
  }
  Say ("Starts with Windows: " + $(if (Test-Path $Startup) { 'yes' } else { 'no (.\lumina-pc.ps1 update adds it back)' }))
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
  if (Test-Distro) {
    # an earlier install stopped partway (or finished): pick up from there
    Say 'The lumina distro is already here, so this picks up where the last install left off.'
  } else {
    New-Distro
  }

  Step 'Setting up the runner inside the distro (about 10 minutes)'
  Invoke-Setup @('--allow', $Allow, '--workspace-mb', "$WorkspaceMB")
  Complete-Install
}

function New-Distro {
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
    Invoke-Setup @('--update')
    Complete-Install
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
