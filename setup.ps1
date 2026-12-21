param([switch]$Start, [switch]$NonInteractive)
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

function Refresh-Path {
    $machine = [Environment]::GetEnvironmentVariable('Path', 'Machine')
    $user = [Environment]::GetEnvironmentVariable('Path', 'User')
    $env:Path = "$env:Path;$machine;$user"
    foreach ($dir in @("$env:ProgramFiles\Git\cmd", "$env:ProgramFiles\nodejs", "$env:LOCALAPPDATA\Programs\Python\Python313", "$env:LOCALAPPDATA\Programs\Python\Launcher")) {
        if (Test-Path $dir) { $env:Path = "$env:Path;$dir" }
    }
}
function Install-Tool($Id) {
    if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
        throw "缺少 winget。请安装 Microsoft Store 的 App Installer，然后重新运行。"
    }
    Write-Host "正在安装 $Id ..."
    & winget install --id $Id --exact --silent --disable-interactivity --accept-package-agreements --accept-source-agreements
    if ($LASTEXITCODE -ne 0) { throw "安装 $Id 失败，请检查 winget 输出。" }
    Refresh-Path
}
function Test-Command($Name) {
    if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) { return $false }
    & $Name --version *> $null
    return ($LASTEXITCODE -eq 0)
}
function Find-Python {
    foreach ($candidate in @('py', 'python', 'python3')) {
        if (-not (Get-Command $candidate -ErrorAction SilentlyContinue)) { continue }
        $argsList = @()
        if ($candidate -eq 'py') { $argsList += '-3' }
        & $candidate @argsList -c 'import sys, sqlite3, ssl; sys.exit(sys.version_info < (3,9))' *> $null
        if ($LASTEXITCODE -eq 0) { return @{ Command = $candidate; Arguments = $argsList } }
    }
    return $null
}
Refresh-Path
if (-not (Test-Command 'git')) { Install-Tool 'Git.Git' }
if (-not (Test-Command 'git')) { throw 'Git 仍不可用，请重新打开 PowerShell。' }
$python = Find-Python
if (-not $python) {
    Install-Tool 'Python.Python.3.13'
    $python = Find-Python
}
if (-not $python) { throw 'Python 3.9+ 仍不可用，请重新打开 PowerShell。' }
$pythonArgs = @($python.Arguments) + @('setup_env.py')
if ($Start) { $pythonArgs += '--start' }
if ($NonInteractive) { $pythonArgs += '--non-interactive' }
$pythonCommand = $python.Command
& $pythonCommand @pythonArgs
exit $LASTEXITCODE
