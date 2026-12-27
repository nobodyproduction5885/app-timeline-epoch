#Requires -Version 7.4
# EPOCH-owned native dialog harness. No global keystrokes or unverified input.
[CmdletBinding()]
param(
 [Parameter(Mandatory)][ValidateSet('Open','Save','Cancel')][string]$Operation,
 [Parameter(Mandatory)][string]$ExpectedExe,
 [Parameter(Mandatory)][string]$Profile,
 [string]$TargetFile
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if (-not $IsWindows) { throw 'WINDOWS_REQUIRED' }
if ([System.Threading.Thread]::CurrentThread.GetApartmentState() -ne
    [System.Threading.ApartmentState]::STA) {
 throw 'WINDOWS_UIA_STA_REQUIRED'
}
$Cmp = [StringComparison]::OrdinalIgnoreCase
$Exe = [IO.Path]::GetFullPath($ExpectedExe)
$Root = [IO.Path]::GetFullPath($Profile).TrimEnd('\')
$Temp = [IO.Path]::GetFullPath($env:TEMP).TrimEnd('\') + '\'
if (-not $Root.StartsWith($Temp,$Cmp) -or
    -not ([IO.Path]::GetFileName($Root)).StartsWith('epoch-acceptance-native-e2e-',$Cmp)) {
 throw 'UNTRUSTED_EPOCH_ACCEPTANCE_PROFILE'
}
foreach ($Path in @($Root,$Exe)) {
 $Item = Get-Item -LiteralPath $Path -Force -ErrorAction Stop
 if ($Item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'REPARSE_POINT_REFUSED' }
}
$Target = $null
if ($Operation -eq 'Cancel') {
 if ($TargetFile) { throw 'CANCEL_HAS_UNEXPECTED_TARGET' }
} else {
 $Actual = if ($TargetFile) { [IO.Path]::GetFullPath($TargetFile) } else { '' }
 $Fixture = [IO.Path]::GetFullPath((Join-Path $Root 'fixtures\simple-events.json'))
 $Export = [IO.Path]::GetFullPath((Join-Path $Root 'exports\epoch-export.epoch.json'))
 $Backup = [IO.Path]::GetFullPath((Join-Path $Root 'exports\epoch-backup.sqlite3'))
 $Timeline = [IO.Path]::GetFullPath((Join-Path $Root 'exports\epoch-timeline.epoch.json'))
 $Allowed = if ($Operation -eq 'Open') { @($Fixture,$Export,$Timeline) } else { @($Export,$Backup,$Timeline) }
 if (-not @($Allowed | Where-Object { $_.Equals($Actual,$Cmp) }).Count) {
   throw 'TARGET_OUT_OF_SCOPE'
 }
 $Target = $Actual
 $Directory = Split-Path -Path $Target -Parent
 $DirItem = Get-Item -LiteralPath $Directory -Force -ErrorAction Stop
 if (-not $DirItem.PSIsContainer -or
     ($DirItem.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'UNTRUSTED_TARGET_PARENT' }
 if ($Operation -eq 'Open') {
   $InputItem = Get-Item -LiteralPath $Target -Force -ErrorAction Stop
   if ($InputItem.PSIsContainer -or
       ($InputItem.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'UNTRUSTED_INPUT_FILE' }
 } elseif (Test-Path -LiteralPath $Target) {
   throw 'REFUSE_TO_OVERWRITE_EXPORT'
 }
}
$Found = @(Get-CimInstance Win32_Process -Filter "Name='epoch.exe'" -ErrorAction Stop)
if ($Found.Count -ne 1 -or
    -not $Found[0].ExecutablePath.Equals($Exe,$Cmp)) { throw 'PROCESS_IDENTITY_MISMATCH' }
$Proc = Get-Process -Id $Found[0].ProcessId -ErrorAction Stop
if (-not $Proc.Path.Equals($Exe,$Cmp) -or $Proc.MainWindowHandle -eq [IntPtr]::Zero) {
 throw 'OWNED_WINDOW_NOT_FOUND'
}
Add-Type -AssemblyName UIAutomationClient -ErrorAction Stop
Add-Type -AssemblyName UIAutomationTypes -ErrorAction Stop
Add-Type -AssemblyName UIAutomationClientSideProviders -ErrorAction Stop
# PowerShell's .NET host can omit the Win32 client-side proxies. Register the
# installed standard providers in this process before selecting any controls.
$null = [System.Windows.Automation.AutomationElement]::RootElement
[System.Windows.Automation.ClientSettings]::RegisterClientSideProviders(
 [UIAutomationClientsideProviders.UIAutomationClientSideProviders]::ClientSideProviderDescriptionTable
)
Add-Type -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern System.IntPtr GetWindow(System.IntPtr window, uint command);
'@ -Name NativeDialogOwner -Namespace EpochTesting
$OwnerHandle = $Proc.MainWindowHandle
$OwnerUi = [System.Windows.Automation.AutomationElement]::FromHandle($OwnerHandle)
$DialogCondition = [System.Windows.Automation.PropertyCondition]::new(
 [System.Windows.Automation.AutomationElement]::ClassNameProperty, '#32770'
)
$Dialog = $null
for ($Try = 0; $Try -lt 60; $Try++) {
 # Windows common dialogs are UIA descendants of their disabled Tauri owner,
 # not necessarily children of the desktop automation root.
 $Windows = $OwnerUi.FindAll([System.Windows.Automation.TreeScope]::Descendants,$DialogCondition)
 $DialogCandidates = @(
   for ($i=0; $i -lt $Windows.Count; $i++) {
     try {
       $El = $Windows[$i]
       $State = $El.Current
       if ($State.ProcessId -ne $Proc.Id -or $State.ClassName -cne '#32770' -or
           $State.NativeWindowHandle -eq 0 -or
           [IntPtr]$State.NativeWindowHandle -eq $OwnerHandle -or
           [EpochTesting.NativeDialogOwner]::GetWindow([IntPtr]$State.NativeWindowHandle,4) -ne $OwnerHandle -or
           $State.IsOffscreen -or -not $State.IsEnabled) { continue }
       $El
     } catch [System.Windows.Automation.ElementNotAvailableException] {}
   }
 )
 if ($DialogCandidates.Count -gt 1) { throw 'MULTIPLE_OWNED_DIALOGS' }
 if ($DialogCandidates.Count -eq 1) { $Dialog = $DialogCandidates[0]; break }
 Start-Sleep -Milliseconds 200
}
if (-not $Dialog) { throw 'OWNED_FILE_DIALOG_NOT_OBSERVED' }
$Name = $Dialog.Current.Name
if ($Operation -eq 'Save') {
 if ($Name -notmatch '(?i)save' -and -not ($Name -ceq 'Back up EPOCH workspace' -and $Actual.Equals($Backup,$Cmp))) { throw 'WRONG_DIALOG_KIND_SAVE' }
} elseif ($Operation -eq 'Cancel') {
 if ($Name -notmatch '(?i)^(open|save(?: as)?)$' -and $Name -cne 'Back up EPOCH workspace') { throw 'WRONG_DIALOG_KIND_CANCEL' }
} elseif ($Name -notmatch '(?i)open') { throw 'WRONG_DIALOG_KIND_OPEN' }
if ($Operation -ne 'Cancel') {
 $EditCondition = [System.Windows.Automation.PropertyCondition]::new(
   [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
   [System.Windows.Automation.ControlType]::Edit
 )
 $Edits = $Dialog.FindAll([System.Windows.Automation.TreeScope]::Descendants,$EditCondition)
 $FilenameEdits = @(
   for ($i=0; $i -lt $Edits.Count; $i++) {
     $El = $Edits[$i]
     if ($El.Current.Name -match '(?i)^file name:?\s*$' -or
         $El.Current.AutomationId -ceq '1148') { $El }
   }
 )
 if ($FilenameEdits.Count -ne 1) { throw "FILE_NAME_EDIT_COUNT=$($FilenameEdits.Count)" }
 $Value = [System.Windows.Automation.ValuePattern]$FilenameEdits[0].GetCurrentPattern(
   [System.Windows.Automation.ValuePattern]::Pattern
 )
 if ($Value.Current.IsReadOnly) { throw 'FILE_NAME_EDIT_READ_ONLY' }
 $Value.SetValue($Target)
}
$ButtonCondition = [System.Windows.Automation.PropertyCondition]::new(
 [System.Windows.Automation.AutomationElement]::ClassNameProperty, 'Button'
)
$Buttons = $Dialog.FindAll([System.Windows.Automation.TreeScope]::Descendants,$ButtonCondition)
$Needed = if ($Operation -eq 'Cancel') { 'Cancel' } else { $Operation }
$NeededId = if ($Operation -eq 'Cancel') { '2' } else { '1' }
$ButtonsMatched = @(
 for ($i=0; $i -lt $Buttons.Count; $i++) {
   $Button = $Buttons[$i]
   $ButtonName = $Button.Current.Name -replace '&',''
   if ($ButtonName -ceq $Needed -and $Button.Current.AutomationId -ceq $NeededId) { $Button }
 }
)
if ($ButtonsMatched.Count -ne 1) { throw "ACTION_BUTTON_COUNT=$($ButtonsMatched.Count)" }
# The managed provider can expose the default Open split button as a Pane.
# Native UIA must independently prove Button/SplitButton and InvokePattern;
# observed Win32 class/name alone never authorizes an action.
if ([EpochTesting.NativeDialogOwner]::GetWindow([IntPtr]$Dialog.Current.NativeWindowHandle,4) -ne $OwnerHandle -or
    -not (Get-Process -Id $Proc.Id -ErrorAction Stop).Path.Equals($Exe,$Cmp)) {
 throw 'DIALOG_OWNER_CHANGED'
}
# Keep native COM's provider lookup separate from managed proxy registration.
# Arguments are data to a fixed child command, never interpolated script text.
$NativeCommand = @'
param($Source, [int]$OwnerProcessId, $ExpectedPath, [long]$StartedTicks,
      [int]$ControlHandle, [int]$DialogHandle, $Action, $ControlId)
$ErrorActionPreference = 'Stop'
$OwnerProcess = Get-Process -Id $OwnerProcessId -ErrorAction Stop
if (-not $OwnerProcess.Path.Equals($ExpectedPath,[StringComparison]::OrdinalIgnoreCase) -or
    $OwnerProcess.StartTime.ToUniversalTime().Ticks -ne $StartedTicks) {
 throw 'NATIVE_UIA_EXECUTABLE_CHANGED'
}
Add-Type -Path $Source -ErrorAction Stop
[EpochTesting.NativeDialogAction]::Invoke($ControlHandle,$OwnerProcessId,$DialogHandle,$Action,$ControlId)
'EPOCH_NATIVE_BUTTON=PASS'
'@
$NativeOutput = & (Join-Path $PSHOME 'pwsh.exe') -NoLogo -NoProfile -NonInteractive -STA -CommandWithArgs $NativeCommand `
 (Join-Path $PSScriptRoot 'EpochNativeDialogAction.cs') $Proc.Id $Exe $Proc.StartTime.ToUniversalTime().Ticks `
 $ButtonsMatched[0].Current.NativeWindowHandle $Dialog.Current.NativeWindowHandle $Needed $NeededId
if ($LASTEXITCODE -ne 0 -or $NativeOutput -cne 'EPOCH_NATIVE_BUTTON=PASS') {
 throw 'NATIVE_UIA_BUTTON_ACTION_FAILED'
}
$Closed = $false
for ($Try=0; $Try -lt 60; $Try++) {
 Start-Sleep -Milliseconds 200
 try { if ($Dialog.Current.IsOffscreen) { $Closed=$true; break } }
 catch [System.Windows.Automation.ElementNotAvailableException] { $Closed=$true; break }
}
if (-not $Closed) { throw 'OWNED_DIALOG_REMAINS_OPEN' }
Write-Output ('EPOCH_DIALOG_' + $Operation.ToUpperInvariant() + '=PASS')
