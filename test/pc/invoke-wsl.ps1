# Checks that lumina-pc.ps1 hands wsl.exe exactly the arguments it means to,
# in Windows PowerShell 5.1 and PowerShell 7. Its Invoke-Wsl is taken from
# the script and pointed at echo-args.js instead of wsl.exe.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$script = Join-Path $root 'runner\pc\lumina-pc.ps1'
$echo = Join-Path $PSScriptRoot 'echo-args.js'
$ast = [System.Management.Automation.Language.Parser]::ParseFile($script, [ref]$null, [ref]$null)
$fn = $ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Invoke-Wsl' }, $true) | Select-Object -First 1
if (-not $fn) { throw 'Invoke-Wsl not found' }
$text = $fn.Extent.Text
if ($text -notmatch '& wsl\.exe @WslArgs') { throw 'Invoke-Wsl no longer calls "& wsl.exe @WslArgs"' }
. ([scriptblock]::Create($text.Replace('& wsl.exe @WslArgs', '$script:out = & node $echo @WslArgs')))

$Distro = 'lumina'; $Repo = 'https://github.com/PenCilisPro/lumina-ai'; $Allow = 'you@example.com'; $WorkspaceMB = 2048
# the same lines the script runs, checked against what wsl.exe must receive
$boot = ([regex]::Match((Get-Content $script -Raw), "\`$boot = '([^']+)'")).Groups[1].Value
if (-not $boot) { throw 'boot line not found' }
$cases = @(
  @{ run = { Invoke-Wsl @('--import', $Distro, 'C:\Users\a b\Lumina', 'C:\Temp\alpine.tar.gz', '--version', '2') };
     want = @('--import', 'lumina', 'C:\Users\a b\Lumina', 'C:\Temp\alpine.tar.gz', '--version', '2') },
  @{ run = { Invoke-Wsl @('-d', $Distro, '-u', 'root', '--cd', '/', '--', 'sh', '-c', $boot, 'sh', $Repo, $Allow, "$WorkspaceMB") };
     want = @('-d', 'lumina', '-u', 'root', '--cd', '/', '--', 'sh', '-c', $boot, 'sh', $Repo, $Allow, '2048') }
)
foreach ($c in $cases) {
  & $c.run
  $got = $script:out | ConvertFrom-Json
  if (($got -join "`n") -ne ($c.want -join "`n")) {
    throw "wsl.exe would get:`n$($got -join ' | ')`nnot:`n$($c.want -join ' | ')"
  }
}
Write-Host "Invoke-Wsl passes -d, -- and the setup line through intact ($($PSVersionTable.PSVersion))"
