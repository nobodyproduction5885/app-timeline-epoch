#requires -Version 7.2
# Read-only review for the current Windows user. No installation is authorized.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidateNotNullOrEmpty()][string]$MainRepoPath,
    [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{40}$')][string]$ExpectedSourceHead,
    [Parameter(Mandatory)][ValidateNotNullOrEmpty()][string]$BundleReceiptPath,
    [Parameter(Mandatory)][ValidatePattern('^[0-9a-fA-F]{64}$')][string]$ReceiptSha256
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if (-not $IsWindows) { throw 'Windows required' }
$Source = Split-Path -Parent $PSScriptRoot
function Read-EpochGit([string]$Directory, [string[]]$Arguments) {
    $Result = & git --no-optional-locks -C $Directory @Arguments
    if ($LASTEXITCODE -ne 0) { throw 'EPOCH_GIT_IDENTITY_HOLD' }
    return $Result
}
if (-not [IO.Path]::IsPathFullyQualified($MainRepoPath) -or
    -not [IO.Path]::IsPathFullyQualified($BundleReceiptPath)) { throw 'Absolute local paths required' }
if ((Read-EpochGit $Source @('rev-parse','HEAD')) -cne $ExpectedSourceHead) { throw 'EPOCH_SOURCE_HEAD_HOLD' }
$MainHead = Read-EpochGit $MainRepoPath @('rev-parse','HEAD')
if ((Read-EpochGit $MainRepoPath @('branch','--show-current')) -cne 'main' -or
    (Read-EpochGit $MainRepoPath @('rev-parse','refs/remotes/origin/main')) -cne $MainHead -or
    (Read-EpochGit $MainRepoPath @('status','--porcelain','--untracked-files=all'))) {
    throw 'EPOCH_QUALIFIED_MAIN_INTEGRATION_HOLD'
}
# Permit a merge commit only if it contains the reviewed source unchanged.
Read-EpochGit $MainRepoPath @('merge-base','--is-ancestor',$ExpectedSourceHead,$MainHead)
if ((Read-EpochGit $MainRepoPath @('rev-parse','HEAD^{tree}')) -cne
    (Read-EpochGit $Source @('rev-parse','HEAD^{tree}'))) { throw 'EPOCH_QUALIFIED_MAIN_INTEGRATION_HOLD' }

$Verifier = Join-Path $Source 'tools/epoch-windows-bundle-evidence.mjs'
$Receipt = & node $Verifier --expected-head $ExpectedSourceHead --verify-receipt $BundleReceiptPath --expected-receipt-sha256 $ReceiptSha256
if ($LASTEXITCODE -ne 0 -or $Receipt -cnotcontains 'EPOCH_CURRENT_BUNDLE_RECEIPT=PASS_READ_ONLY' -or
    $Receipt -cnotcontains "SOURCE_HEAD=$ExpectedSourceHead") { throw 'EPOCH_RECEIPT_HOLD' }

foreach ($Key in @('EPOCH_DEV_DATA_DIR', 'WEBVIEW2_USER_DATA_FOLDER', 'WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS', 'WEBVIEW2_BROWSER_EXECUTABLE_FOLDER')) {
    if ([Environment]::GetEnvironmentVariable($Key)) { throw "Unexpected $Key override" }
}
$Identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$Principal = [Security.Principal.WindowsPrincipal]::new($Identity)
if ($Identity.IsSystem -or $Identity.IsAnonymous -or -not $Identity.User -or
    $Principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Non-elevated user required' }
if ((Get-Process | Where-Object ProcessName -eq 'epoch')) { throw 'Existing EPOCH process' }
$Local = [Environment]::GetFolderPath('LocalApplicationData')
$Roaming = [Environment]::GetFolderPath('ApplicationData')
$Programs = [Environment]::GetFolderPath('Programs')
if (-not $Local -or -not $Roaming -or -not $Programs -or $Local -ne $env:LOCALAPPDATA -or $Roaming -ne $env:APPDATA) {
    throw 'Profile path mismatch'
}
foreach ($ProfileDir in @($Local, $Roaming)) {
    $Acl = Get-Acl -LiteralPath $ProfileDir
    if ($Acl.GetOwner([Security.Principal.SecurityIdentifier]) -ne $Identity.User) { throw 'Profile owner mismatch' }
}
foreach ($Entry in @(
    "$Local\com.nobodyworld.epoch", "$Roaming\com.nobodyworld.epoch", "$Local\EPOCH", "$Roaming\EPOCH",
    "$Local\Programs\EPOCH", "$Programs\EPOCH", "$Programs\EPOCH.lnk",
    (Join-Path ([Environment]::GetFolderPath('ProgramFiles')) 'EPOCH'),
    (Join-Path ([Environment]::GetFolderPath('ProgramFilesX86')) 'EPOCH'),
    (Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'EPOCH.lnk')
)) {
    if (Test-Path -LiteralPath $Entry -ErrorAction Stop) { throw 'Existing installation or user data' }
}
foreach ($Hive in @('HKCU:\Software', 'HKLM:\Software', 'HKLM:\Software\WOW6432Node', 'HKCU:\Software\WOW6432Node')) {
    if (Test-Path -LiteralPath "$Hive\com.nobodyworld.epoch") { throw 'Existing EPOCH registration' }
    $Uninstall = "$Hive\Microsoft\Windows\CurrentVersion\Uninstall"
    if (Test-Path -LiteralPath $Uninstall) {
        foreach ($Key in Get-ChildItem -LiteralPath $Uninstall -ErrorAction Stop) {
            if ($Key.PSChildName -match '^EPOCH\b' -or $Key.GetValue('DisplayName') -match '^EPOCH\b') {
                throw 'Existing uninstall registration'
            }
        }
    }
}
if ((Read-EpochGit $MainRepoPath @('rev-parse','HEAD')) -cne $MainHead -or
    (Get-FileHash -LiteralPath $BundleReceiptPath -Algorithm SHA256).Hash -ne $ReceiptSha256) { throw 'Preflight inputs changed' }
'EPOCH_HOST_COLLISION_CHECK=PASS_READ_ONLY'
'INSTALLED_LIFECYCLE=HOLD'
