# Runs lumina-pc.ps1's wsl.exe helpers against a real wsl.exe and a real
# Alpine distro (WSL 1 on CI's Windows runner), in Windows PowerShell 5.1.
# This is the handoff that lost "$1" on a real PC: PowerShell -> wsl.exe ->
# Linux. It can't cover WSL 2 import, the disk cap, or Tailscale.
param([string]$Distro = 'Alpine')
$ErrorActionPreference = 'Stop'
$env:WSL_UTF8 = '1'
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$script = Join-Path $root 'runner\pc\lumina-pc.ps1'
$ast = [System.Management.Automation.Language.Parser]::ParseFile($script, [ref]$null, [ref]$null)
foreach ($name in 'Invoke-WslRaw', 'Invoke-Wsl', 'Get-ShArgs', 'In-Distro', 'ConvertTo-ShQuoted', 'Get-SetupScript', 'Say') {
  $fn = $ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $name }, $true) | Select-Object -First 1
  if (-not $fn) { throw "$name not found" }
  . ([scriptblock]::Create($fn.Extent.Text))
}
$Repo = 'https://github.com/PenCilisPro/lumina-ai'
$names = Invoke-WslRaw @('--list', '--quiet') -StdoutOnly | ForEach-Object { $_.Trim([char]0, ' ') } | Where-Object { $_ }
if ($names -notcontains $Distro) { $Distro = $names | Where-Object { $_ -match 'Alpine' } | Select-Object -First 1 }
if (-not $Distro) { throw "no Alpine distro; wsl -l shows: $($names -join ', ')" }
function Check([string]$what, $got, $want) {
  if ("$got" -ne "$want") { throw "$what`n  got:  [$got]`n  want: [$want]" }
  Write-Host "ok  $what"
}

# the old way, for the record: separate arguments after "sh -c" on real wsl.exe
$old = (Invoke-WslRaw @('-d', $Distro, '-u', 'root', '--cd', '/', '--', 'sh', '-c', 'printf "[%s]" "$1"', 'sh', 'hello') -StdoutOnly) -join ''
Write-Host "old way, sh -c with `$1: [$old] (a real PC gave an empty `$1)"

Check 'a script with quotes, spaces and $(( ))' (In-Distro 'printf "%s|%s" "a b" "$((2+3))"') 'a b|5'
$tricky = "o'neil `$HOME `"x`" a@b.co"
Check 'a quoted value comes through literally' (In-Distro ("printf '%s' " + (ConvertTo-ShQuoted $tricky))) $tricky
Check 'stderr is left out of the output' (In-Distro 'echo oops >&2; echo ok') 'ok'
$null = Invoke-WslRaw (Get-ShArgs 'echo hi; exit 7')
Check 'the exit code comes back' $LASTEXITCODE 7
$threw = $false
try { Invoke-Wsl (Get-ShArgs 'echo about to fail; exit 3') } catch { $threw = $_.Exception.Message -match 'exit 3' }
Check 'a failing script stops Invoke-Wsl' $threw $true

# the setup step itself, with setup-wsl.sh swapped for printing its arguments:
# the first run clones the repo, the second finds it and updates it
$args4 = @('--allow', "o'neil@example.com", '--workspace-mb', '2048')
$s = (Get-SetupScript $args4).Replace('sh runner/pc/setup-wsl.sh', 'test -f runner/pc/setup-wsl.sh && printf "[%s]"')
Invoke-WslRaw (Get-ShArgs 'rm -rf /opt/lumina-src') | Out-Null
Check 'setup, first run: clones and passes the arguments' (In-Distro $s) "[--allow][o'neil@example.com][--workspace-mb][2048]"
Check 'setup, second run: updates and passes them again' (In-Distro $s) "[--allow][o'neil@example.com][--workspace-mb][2048]"
Invoke-WslRaw (Get-ShArgs 'rm -rf /opt/lumina-src') | Out-Null
Write-Host "real wsl.exe handoff works ($($PSVersionTable.PSVersion))"
