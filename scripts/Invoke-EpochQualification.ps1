#requires -Version 7.2
[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidateSet('native-dialogs', 'installer-evidence', 'installed-preflight')][string]$Operation,
    [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{40}$')][string]$ExpectedSourceHead,
    [string]$PhotoshootRepoPath,
    [string]$MergedMainRepoPath,
    [string]$BundleReceiptPath,
    [string]$ReceiptSha256
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if (-not $IsWindows) { throw 'Windows required' }
$Root = Split-Path -Parent $PSScriptRoot
$Head = & git -C $Root rev-parse --verify HEAD
if ($LASTEXITCODE -ne 0 -or $Head -cne $ExpectedSourceHead) { throw 'EPOCH_SOURCE_HEAD_HOLD' }
if (-not $env:EPOCH_ACCEPTANCE_EVIDENCE_ROOT) { throw 'Managed evidence root required' }
switch ($Operation) {
    'native-dialogs' {
        if (-not [IO.Path]::IsPathFullyQualified($PhotoshootRepoPath)) { throw 'Absolute Photoshoot checkout required' }
        & node (Join-Path $Root 'tools/epoch-native-e2e.mjs') --expected-head $ExpectedSourceHead --photoshoot-root $PhotoshootRepoPath --native-dialogs
        if ($LASTEXITCODE -ne 0) { throw 'EPOCH_NATIVE_DIALOGS_HOLD' }
    }
    'installer-evidence' {
        $Tool = Join-Path $Root 'tools/epoch-windows-bundle-evidence.mjs'
        & node $Tool --expected-head $ExpectedSourceHead --preflight
        if ($LASTEXITCODE -ne 0) { throw 'EPOCH_BUNDLE_PREFLIGHT_HOLD' }
        $OutputLines = & node $Tool --expected-head $ExpectedSourceHead --build
        $ExitCode = $LASTEXITCODE
        $OutputLines
        if ($ExitCode -ne 0 -or $OutputLines -cnotcontains 'EPOCH_WINDOWS_BUNDLE=PASS_UNINSTALLED_BUNDLE_ARTIFACTS') {
            throw 'EPOCH_UNINSTALLED_BUNDLE_HOLD'
        }
        'EPOCH_WINDOWS_UNINSTALLED_BUNDLE_RUN_COMPLETED'
    }
    'installed-preflight' {
        & (Join-Path $PSScriptRoot 'Invoke-EpochInstalledPreflight.ps1') -MainRepoPath $MergedMainRepoPath -BundleReceiptPath $BundleReceiptPath -ExpectedSourceHead $ExpectedSourceHead -ReceiptSha256 $ReceiptSha256
        'EPOCH_INSTALLED_PREFLIGHT_PROCEDURE_COMPLETED'
    }
}
