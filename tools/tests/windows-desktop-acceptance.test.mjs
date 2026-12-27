import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { spawnSync } from "node:child_process";

const root = resolve(import.meta.dirname, "../..");
const driver = readFileSync(join(root, "tools", "epoch-native-e2e.mjs"), "utf8");
const dialog = readFileSync(join(root, "scripts", "Invoke-EpochNativeFileDialog.ps1"), "utf8");
const bundle = readFileSync(join(root, "tools", "epoch-windows-bundle-evidence.mjs"), "utf8");

test("OS-native file dialog acceptance is explicit opt-in, never a default native E2E side effect", () => {
  const cli = spawnSync(process.execPath,
    [join(root, "tools", "epoch-native-e2e.mjs"), "--help"],
    { cwd: root, encoding: "utf8" });
  assert.equal(cli.status, 0, cli.stderr);
  assert.match(cli.stdout, /--native-dialogs/);
  assert.match(driver, /if \(arg === "--native-dialogs"\)/);
  assert.match(driver, /nativeFilePicker: args\.nativeDialogs \? "PENDING" : "NOT_TESTED"/);
  assert.match(driver, /args\.nativeDialogs \?\s*"PASS_NATIVE_UI_IPC_SQLITE_AND_DIALOGS"/);
  assert.match(driver, /driveNativeDialog\("Cancel"\)/);
  assert.match(driver, /driveNativeDialog\("Open", dialogContext\.fixture\)/);
  assert.match(driver, /driveNativeDialog\("Save", dialogContext\.exported\)/);
  assert.match(driver, /driveNativeDialog\("Open", dialogContext\.exported\)/);
});

test("Windows dialog helper is owner-bounded, scoped and never sends global keys", () => {
  assert.match(dialog, /ValidateSet\('Open','Save','Cancel'\)/);
  assert.match(dialog, /epoch-acceptance-native-e2e-/);
  assert.match(dialog, /Name='epoch\.exe'/);
  assert.match(dialog, /ExecutablePath\.Equals/);
  assert.match(dialog, /ClassName -cne '#32770'/);
  assert.match(dialog, /UIAutomationClient/);
  assert.match(driver, /"-STA", "-File", fileDialogScript/);
  assert.match(driver, /validateNativeDialogScript\(\)/);
  assert.match(driver, /Language\.Parser\]::ParseFile/);
  assert.match(dialog, /WINDOWS_UIA_STA_REQUIRED/);
  assert.match(dialog, /ValuePattern/);
  assert.match(dialog, /InvokePattern/);
  assert.match(dialog, /TARGET_OUT_OF_SCOPE/);
  assert.match(dialog, /REFUSE_TO_OVERWRITE_EXPORT/);
  assert.doesNotMatch(dialog, /SendKeys|SendInput|keybd_event|taskkill|Stop-Process|Remove-Item/);
  assert.doesNotMatch(dialog, /^\$(?:true|matches)\s*=/gmi, "Never assign PowerShell automatic variables");
});

test("native OS export roundtrip never silently commits a duplicate graph", () => {
  assert.match(driver, /exported\.nodes\.length, 11/);
  assert.match(driver, /exported\.claims\.length, 6/);
  assert.match(driver, /exported\.timelines\.length, 6/);
  assert.match(driver, /Keep workspace unchanged/);
  assert.match(driver, /Export\/reopen native preview must not mutate SQLite/);
});

test("owned dialog discovery finds descendant windows and rejects wrong owners", { skip: process.platform !== "win32" }, () => {
  const path = join(root, "scripts", "Invoke-EpochNativeFileDialog.ps1").replaceAll("'", "''");
  const check = `
$ErrorActionPreference='Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -TypeDefinition 'namespace EpochTesting { public static class NativeDialogOwner { public static System.IntPtr GetWindow(System.IntPtr h, uint command) { if(command != 4) throw new System.Exception("Wrong ownership query"); return new System.IntPtr(h.ToInt64() == 101 ? 99 : 88); } } }'
$tokens=$null; $errors=$null
$ast=[System.Management.Automation.Language.Parser]::ParseFile('${path}',[ref]$tokens,[ref]$errors)
if(@($errors).Count){throw 'Invalid helper syntax'}
$selectors=@($ast.FindAll({param($node) $node -is [System.Management.Automation.Language.AssignmentStatementAst] -and $node.Left.VariablePath.UserPath -in @('Windows','DialogCandidates')},$true))
if($selectors.Count -ne 2){throw 'Expected actual dialog discovery statements'}
$select=[scriptblock]::Create(($selectors.Extent.Text -join "\n"))
$OwnerHandle=[IntPtr]99
$Proc=[pscustomobject]@{Id=42}
$DialogCondition=[System.Windows.Automation.Condition]::TrueCondition
$OwnerUi=[pscustomobject]@{Items=@()}
$OwnerUi | Add-Member ScriptMethod FindAll {param($scope,$condition) if($scope -ne [System.Windows.Automation.TreeScope]::Descendants){throw 'Owned descendants required'}; return ,$this.Items}
function New-Element($handle,$process=42,$offscreen=$false,$enabled=$true) {
 [pscustomobject]@{Current=[pscustomobject]@{ProcessId=$process;ClassName='#32770';NativeWindowHandle=$handle;IsOffscreen=$offscreen;IsEnabled=$enabled}}
}
$OwnerUi.Items=@((New-Element 101))
. $select
if($DialogCandidates.Count -ne 1){throw 'Nested owned dialog was missed'}
foreach($invalid in @((New-Element 102),(New-Element 101 43),(New-Element 101 42 $true),(New-Element 101 42 $false $false),(New-Element 99))) {
 $OwnerUi.Items=@($invalid); . $select
 if($DialogCandidates.Count -ne 0){throw 'Unowned or inactive dialog accepted'}
}
'EPOCH_OWNED_DIALOG_DISCOVERY=PASS'
`;
  const checked = spawnSync("pwsh", ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", check],
    { cwd: root, encoding: "utf8", timeout: 20000, windowsHide: true });
  assert.equal(checked.status, 0, checked.stderr + checked.stdout);
  assert.match(checked.stdout, /EPOCH_OWNED_DIALOG_DISCOVERY=PASS/);
});

test("native UIA action bridge compiles and rejects actions outside the file-dialog contract", { skip: process.platform !== "win32" }, () => {
  const path = join(root, "scripts", "EpochNativeDialogAction.cs").replaceAll("'", "''");
  const check = `
$ErrorActionPreference='Stop'
Add-Type -Path '${path}'
foreach($case in @(@('Delete','1','NATIVE_UIA_ACTION_OUT_OF_SCOPE'),@('Open','2','NATIVE_UIA_ACTION_OUT_OF_SCOPE'),@('Cancel','1','NATIVE_UIA_ACTION_OUT_OF_SCOPE'),@('Save','1','NATIVE_UIA_INVALID_IDENTITY'))) {
 try { [EpochTesting.NativeDialogAction]::Invoke(0,0,0,$case[0],$case[1]); throw 'Action unexpectedly allowed' }
 catch { if($_.Exception.ToString() -notmatch $case[2]){throw} }
}
'EPOCH_NATIVE_UIA_ACTION_GUARDS=PASS'
`;
  const checked = spawnSync("pwsh", ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", check],
    { cwd: root, encoding: "utf8", timeout: 20000, windowsHide: true });
  assert.equal(checked.status, 0, checked.stderr + checked.stdout);
  assert.match(checked.stdout, /EPOCH_NATIVE_UIA_ACTION_GUARDS=PASS/);
});

test("fresh native UIA child binds arguments as data and refuses a stale process identity", { skip: process.platform !== "win32" }, () => {
  const command = dialog.match(/\$NativeCommand = @'\r?\n([\s\S]*?)\r?\n'@/)?.[1];
  assert(command, "Fixed native action command is missing");
  assert.doesNotMatch(command, /UIAutomationClient|RegisterClientSideProviders/);
  const checked = spawnSync("pwsh", ["-NoLogo", "-NoProfile", "-NonInteractive", "-STA",
    "-CommandWithArgs", command, join(root, "scripts", "EpochNativeDialogAction.cs"),
    String(process.pid), process.execPath, "0", "0", "0", "Open", "1"],
  { cwd: root, encoding: "utf8", timeout: 20000, windowsHide: true });
  assert.notEqual(checked.status, 0);
  assert.match(checked.stderr + checked.stdout, /NATIVE_UIA_EXECUTABLE_CHANGED/);
});

test("accepted EPOCH reviewed procedure exposes guarded product-specific Windows workflows", () => {
  const source = readFileSync(join(root, "scripts", "Invoke-EpochQualification.ps1"), "utf8");
  assert.match(source, /native-dialogs.*installer-evidence/);
  assert.match(source, /'native-dialogs' \{/);
  assert.match(source, /'installer-evidence' \{/);
  assert.match(source, /--native-dialogs/);
  assert.match(source, /--expected-head \$ExpectedSourceHead/);
  assert.match(source, /--photoshoot-root \$PhotoshootRepoPath/);
  assert.match(source, /EPOCH_WINDOWS_UNINSTALLED_BUNDLE_RUN_COMPLETED/);
  assert.doesNotMatch(source, /Start-Process|Stop-Process|msiexec/);
});

test("reviewed EPOCH Windows procedures parse with PowerShell AST, not source-substring guesses", { skip: process.platform !== "win32" }, () => {
  const paths = ["Invoke-EpochQualification.ps1", "Invoke-EpochNativeFileDialog.ps1",
    "Invoke-EpochInstalledPreflight.ps1", "Invoke-EpochCurrentInstalledPreflight.ps1"]
    .map(name => join(root, "scripts", name));
  const quoted = paths.map(path => "'" + path.replaceAll("'", "''") + "'").join(", ");
  const check = "$ErrorActionPreference='Stop'; foreach($path in @(" + quoted + ")){"
    + "$tokens=$null; $parseErrors=$null; "
    + "[System.Management.Automation.Language.Parser]::ParseFile("
    + "$path,[ref]$tokens,[ref]$parseErrors) | Out-Null; "
    + "if(@($parseErrors).Count){"
    + "$messages=($parseErrors | ForEach-Object { $_.Message }) -join '; '; "
    + "throw ($path + ': ' + $messages)"
    + "}}; 'EPOCH_WINDOWS_POWERSHELL_PARSE=PASS'";
  const parsed = spawnSync("pwsh",
    ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", check],
    { cwd: root, encoding: "utf8", timeout: 20000, windowsHide: true });
  assert.equal(parsed.status, 0, parsed.stderr + parsed.stdout);
  assert.match(parsed.stdout, /EPOCH_WINDOWS_POWERSHELL_PARSE=PASS/);
});

test("EPOCH reviewed procedure exposes read-only installed preflight without installer execution", () => {
  const source = readFileSync(join(root, "scripts", "Invoke-EpochQualification.ps1"), "utf8");
  assert.match(source, /\x27installed-preflight\x27 \{/);
  assert.match(source, /Invoke-EpochInstalledPreflight\.ps1/);
  assert.match(source, /-MainRepoPath \$MergedMainRepoPath/);
  assert.match(source, /-BundleReceiptPath \$BundleReceiptPath/);
  assert.match(source, /EPOCH_INSTALLED_PREFLIGHT_PROCEDURE_COMPLETED/);
});
test("bundle receipt cli is explicit, source-bound, offline-effect-safe and never installs", () => {
  const cli = spawnSync(process.execPath,
    [join(root, "tools", "epoch-windows-bundle-evidence.mjs"), "--help"],
    { cwd: root, encoding: "utf8" });
  assert.equal(cli.status, 0, cli.stderr);
  assert.match(cli.stdout, /--preflight\|--build/);
  assert.match(bundle, /git\("rev-parse", "HEAD"\)/);
  assert.match(bundle, /"src-tauri", "target", "release", "bundle"/);
  assert.match(bundle, /installAcceptance: "NOT_RUN"/);
  assert.match(bundle, /releasePublication: "NOT_AUTHORIZED"/);
  assert.match(bundle, /COPYFILE_EXCL/);
  assert.match(bundle, /PASS_UNINSTALLED_BUNDLE_ARTIFACTS/);
  assert.doesNotMatch(bundle, /msiexec|UninstallString|Start-Process|Remove-Item|taskkill/);
});

test("Windows bundle declares an existing ICO with valid image-directory bounds", () => {
  const config = JSON.parse(readFileSync(join(root, "src-tauri", "tauri.conf.json"), "utf8"));
  assert(config.bundle.icon.includes("icons/icon.ico"), "Tauri bundling requires the existing Windows ICO");
  const bytes = readFileSync(join(root, "src-tauri", "icons", "icon.ico"));
  assert.equal(bytes.readUInt16LE(0), 0);
  assert.equal(bytes.readUInt16LE(2), 1);
  const count = bytes.readUInt16LE(4);
  assert(count > 0 && 6 + count * 16 <= bytes.length);
  for (let image = 0; image < count; image++) {
    const size = bytes.readUInt32LE(6 + image * 16 + 8);
    const offset = bytes.readUInt32LE(6 + image * 16 + 12);
    assert(size > 0 && offset >= 6 + count * 16 && offset + size <= bytes.length);
  }
});

test("current installed admission preserves all historical host collision and ownership checks", () => {
  const historical = readFileSync(join(root, "scripts/Invoke-EpochInstalledPreflight.ps1"), "utf8");
  const current = readFileSync(join(root, "scripts/Invoke-EpochCurrentInstalledPreflight.ps1"), "utf8");
  const start = "foreach ($Key in @('EPOCH_DEV_DATA_DIR'";
  assert(historical.includes(start) && current.includes(start));
  assert.equal(current.slice(current.indexOf(start)), historical.slice(historical.indexOf(start)));
  assert.match(current, /EPOCH_QUALIFIED_MAIN_INTEGRATION_HOLD/);
  assert.match(current, /--expected-receipt-sha256 \$ReceiptSha256/);
  assert.doesNotMatch(current, /Start-Process|Remove-Item|Win32_Product\s+-|msiexec\.exe/i);
});
