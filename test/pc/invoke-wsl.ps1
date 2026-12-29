# Checks how lumina-pc.ps1 runs wsl.exe, in Windows PowerShell 5.1 and
# PowerShell 7: the arguments arrive intact, a line on stderr doesn't stop
# the script (5.1 makes it a terminating error under 'Stop'), and a failing
# exit code still does. The script's wsl.exe helpers are taken from it and
# pointed at echo-args.js instead of wsl.exe.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$script = Join-Path $root 'runner\pc\lumina-pc.ps1'
$echo = Join-Path $PSScriptRoot 'echo-args.js'
$ast = [System.Management.Automation.Language.Parser]::ParseFile($script, [ref]$null, [ref]$null)

# 1. wsl.exe is only ever called from Invoke-WslRaw
$calls = $ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.CommandAst] -and $n.GetCommandName() -eq 'wsl.exe' }, $true)
foreach ($c in $calls) {
  $p = $c.Parent
  while ($p -and -not ($p -is [System.Management.Automation.Language.FunctionDefinitionAst])) { $p = $p.Parent }
  if (-not $p -or $p.Name -ne 'Invoke-WslRaw') { throw "wsl.exe is called outside Invoke-WslRaw at line $($c.Extent.StartLineNumber): $($c.Extent.Text)" }
}

# 2. load the helpers, with wsl.exe swapped for node echo-args.js
foreach ($name in 'Invoke-WslRaw', 'Invoke-Wsl', 'Get-ShArgs', 'ConvertTo-ShQuoted', 'Get-SetupScript') {
  $fn = $ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $name }, $true) | Select-Object -First 1
  if (-not $fn) { throw "$name not found" }
  $text = $fn.Extent.Text
  if ($name -eq 'Invoke-WslRaw') {
    if ($text -notmatch '& wsl\.exe @WslArgs') { throw 'Invoke-WslRaw no longer calls "& wsl.exe @WslArgs"' }
    $text = $text.Replace('& wsl.exe @WslArgs', '& node $echo @WslArgs')
  }
  . ([scriptblock]::Create($text))
}
function Write-Host { $script:shown += @("$args") }   # collect what Invoke-Wsl shows
function Reset { $script:shown = @(); $env:ECHO_STDERR = $null; $env:ECHO_EXIT = $null }

# 3. arguments reach wsl.exe intact
$Distro = 'lumina'; $Repo = 'https://github.com/PenCilisPro/lumina-ai'
function Decode([string]$line) {
  $m = [regex]::Match($line, 'echo ([A-Za-z0-9+/=]+) \| base64 -d')
  if (-not $m.Success) { throw "no base64 in: $line" }
  [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($m.Groups[1].Value))
}
$setup = Get-SetupScript @('--allow', "o'neil@example.com", '--workspace-mb', '2048')
if ($setup -notmatch [regex]::Escape("sh runner/pc/setup-wsl.sh '--allow' 'o'\''neil@example.com' '--workspace-mb' '2048'")) { throw "setup line not quoted right:`n$setup" }
if ($setup -notmatch [regex]::Escape("git clone -q --depth 1 --filter=blob:none --no-checkout 'https://github.com/PenCilisPro/lumina-ai' /opt/lumina-src")) { throw "clone line wrong:`n$setup" }
$cases = @(
  @{ args = @('--import', $Distro, 'C:\Users\a b\Lumina', 'C:\Temp\alpine.tar.gz', '--version', '2');
     want = @('--import', 'lumina', 'C:\Users\a b\Lumina', 'C:\Temp\alpine.tar.gz', '--version', '2') },
  @{ args = @('--manage', $Distro, '--resize', '4GB'); want = @('--manage', 'lumina', '--resize', '4GB') }
)
foreach ($c in $cases) {
  Reset
  Invoke-Wsl $c.args
  $got = $script:shown[0] | ConvertFrom-Json
  if (($got -join "`n") -ne ($c.want -join "`n")) { throw "wsl.exe would get:`n$($got -join ' | ')`nnot:`n$($c.want -join ' | ')" }
}
# a script goes over as one --exec argument and decodes to exactly itself
Reset
Invoke-Wsl (Get-ShArgs $setup)
$got = $script:shown[0] | ConvertFrom-Json
if (($got[0..8] -join ' ') -ne '-d lumina -u root --cd / --exec sh -c' -or $got.Count -ne 10) { throw "sh call shape wrong: $($got -join ' | ')" }
if ((Decode $got[9]) -ne ($setup -replace "`r`n", "`n")) { throw 'script did not survive the trip' }

# 4. the test can see the 5.1 problem at all: a bare stderr line under 'Stop' terminates there
if ($PSVersionTable.PSVersion.Major -lt 6) {
  $env:ECHO_STDERR = 'e2fsck 1.47.0 (5-Feb-2023)'
  $threw = $false
  try { & node $echo x 2>$null | Out-Null } catch { $threw = $true }
  if (-not $threw) { throw 'expected Windows PowerShell 5.1 to stop on a stderr line under Stop; this test proves nothing here' }
}

# 5. a stderr line doesn't stop the script, and comes back as text
Reset; $env:ECHO_STDERR = 'e2fsck 1.47.0 (5-Feb-2023)'
$lines = Invoke-WslRaw @('--manage', 'lumina', '--resize', '4GB')
if ($LASTEXITCODE -ne 0) { throw "exit code lost: $LASTEXITCODE" }
if ($lines -notcontains 'e2fsck 1.47.0 (5-Feb-2023)') { throw "stderr line missing: $($lines -join ' | ')" }
$lines = Invoke-WslRaw @('--list', '--quiet') -StdoutOnly
if ($lines -match 'e2fsck') { throw 'StdoutOnly let stderr through' }
Invoke-Wsl @('--import', 'x')   # must not throw
if ($script:shown -notcontains 'e2fsck 1.47.0 (5-Feb-2023)') { throw 'Invoke-Wsl did not show the stderr line' }

# 6. a failing exit code is still caught
Reset; $env:ECHO_EXIT = '3'; $env:ECHO_STDERR = 'E_FAIL'
$null = Invoke-WslRaw @('--manage', 'lumina', '--resize', '4GB')
if ($LASTEXITCODE -ne 3) { throw "Invoke-WslRaw lost exit 3: $LASTEXITCODE" }
$threw = $false
try { Invoke-Wsl @('--import', 'x') } catch { $threw = $_.Exception.Message -match 'failed \(exit 3\)' }
if (-not $threw) { throw 'Invoke-Wsl did not stop on exit 3' }
Reset

[Console]::WriteLine("wsl.exe calls: arguments intact, stderr tolerated, failures caught ($($PSVersionTable.PSVersion))")
