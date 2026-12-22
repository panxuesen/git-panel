param([switch]$Start, [switch]$NonInteractive, [switch]$Desktop)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$env:PYTHONUTF8 = '1'
Set-Location $PSScriptRoot

function Refresh-Path {
    $machine = [Environment]::GetEnvironmentVariable('Path', 'Machine')
    $user = [Environment]::GetEnvironmentVariable('Path', 'User')
    $env:Path = "$env:Path;$machine;$user"
    foreach ($dir in @("$env:ProgramFiles\Git\cmd", "$env:ProgramFiles\nodejs", "$env:LOCALAPPDATA\Programs\Python\Python313", "$env:LOCALAPPDATA\Programs\Python\Launcher")) {
        if (Test-Path $dir) { $env:Path = "$env:Path;$dir" }
    }
}
function Write-ProgressEvent($Id, $Label, $Status, $Progress, $Detail) {
    $payload = @{ id=$Id; label=$Label; status=$Status; progress=$Progress; detail=$Detail } | ConvertTo-Json -Compress
    Write-Host "GIT_PANEL_PROGRESS $payload"
}
function Install-Tool($Id) {
    if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
        throw "缺少 winget。请安装 Microsoft Store 的 App Installer，然后重新运行。"
    }
    $step = if ($Id -eq 'Git.Git') { 'git' } else { 'python' }
    $label = if ($Id -eq 'Git.Git') { 'Git 2.38+' } else { 'Python 3.9+' }
    Write-ProgressEvent $step $label 'running' 20 "正在通过 winget 安装 $Id"
    Write-Host "正在安装 $Id ..."
    & winget install --id $Id --exact --silent --disable-interactivity --accept-package-agreements --accept-source-agreements
    if ($LASTEXITCODE -ne 0) { throw "安装 $Id 失败，请检查 winget 输出。" }
    Write-ProgressEvent $step $label 'running' 90 '正在验证'
    Refresh-Path
}
function Find-Git {
    $current = Get-Command git.exe -CommandType Application -ErrorAction SilentlyContinue
    foreach ($item in @(Get-Command git.exe -All -CommandType Application -ErrorAction SilentlyContinue)) {
        $version = & $item.Source --version 2>$null
        if ($LASTEXITCODE -eq 0 -and "$version" -match 'git version (\d+)\.(\d+)') {
            if ([int]$Matches[1] -gt 2 -or ([int]$Matches[1] -eq 2 -and [int]$Matches[2] -ge 38)) {
                if (-not $current -or $current.Source -ne $item.Source) { $env:Path = "$(Split-Path -Parent $item.Source);$env:Path" }
                return $true
            }
        }
    }
    return $false
}
function Test-Python($Command, $Arguments) {
    try {
        $result = & $Command @Arguments -c 'import sys, sqlite3, ssl; assert sys.version_info >= (3,9); print(sys.executable)' 2>$null
        if ($LASTEXITCODE -eq 0 -and $result) { return @{ Command = [string]$result; Arguments = @() } }
    } catch { }
    return $null
}
function Find-Python {
    $launcher = Get-Command py.exe -CommandType Application -ErrorAction SilentlyContinue
    if ($launcher) {
        foreach ($version in @('-3', '-3.14', '-3.13', '-3.12', '-3.11', '-3.10', '-3.9')) {
            $found = Test-Python $launcher.Source @($version)
            if ($found) { return $found }
        }
    }
    foreach ($name in @('python.exe', 'python3.exe')) {
        foreach ($item in @(Get-Command $name -All -CommandType Application -ErrorAction SilentlyContinue)) {
            # Skip the Microsoft Store installation alias.
            if ($item.Source -like '*\Microsoft\WindowsApps\*') { continue }
            $found = Test-Python $item.Source @()
            if ($found) { return $found }
        }
    }
    $locations = @("$env:LOCALAPPDATA\Programs\Python", "$env:ProgramFiles")
    foreach ($location in $locations) {
        foreach ($folder in @(Get-ChildItem -LiteralPath $location -Directory -Filter 'Python*' -ErrorAction SilentlyContinue)) {
            $exe = Join-Path $folder.FullName 'python.exe'
            if (Test-Path -LiteralPath $exe) {
                $found = Test-Python $exe @()
                if ($found) { return $found }
            }
        }
    }
    return $null
}
Refresh-Path
if (-not (Find-Git)) { Install-Tool 'Git.Git' }
if (-not (Find-Git)) { throw 'Git 2.38+ 仍不可用，请重新打开 PowerShell。' }
Write-ProgressEvent 'git' 'Git 2.38+' 'done' 100 (& git --version)
$python = Find-Python
if (-not $python) {
    Install-Tool 'Python.Python.3.13'
    $python = Find-Python
}
if (-not $python) { throw 'Python 3.9+ 仍不可用，请重新打开 PowerShell。' }
$pythonVersionArgs = @($python.Arguments) + @('--version')
Write-ProgressEvent 'python' 'Python 3.9+' 'done' 100 (& $python.Command @pythonVersionArgs)
$pythonArgs = @($python.Arguments) + @('setup_env.py')
if ($Start) { $pythonArgs += '--start' }
if ($Desktop) { $pythonArgs += '--desktop' }
if ($NonInteractive) { $pythonArgs += '--non-interactive' }
$pythonCommand = $python.Command
& $pythonCommand @pythonArgs
exit $LASTEXITCODE
