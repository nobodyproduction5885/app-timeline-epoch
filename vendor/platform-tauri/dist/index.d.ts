import { type Result } from "@nobodyworld/contracts";
import { type ClipboardAdapter, type FileAdapter, type PlatformAdapter, type PlatformError, type PreferencesAdapter } from "@nobodyworld/platform";
export declare function isTauriHost(): Promise<boolean>;
export declare function createTauriClipboardAdapter(): ClipboardAdapter;
export declare function createTauriFileAdapter(): FileAdapter;
export declare function createTauriPreferencesAdapter(options: {
    namespace: string;
    fileName?: string;
    autoSaveMs?: number;
}): PreferencesAdapter;
export declare function createTauriPlatform(options: {
    namespace: string;
    preferenceFileName?: string;
}): PlatformAdapter;
export declare function resolveTauriAppDataPath(): Promise<Result<string, PlatformError>>;
