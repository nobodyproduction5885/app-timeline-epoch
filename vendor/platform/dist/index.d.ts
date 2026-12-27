import { type Result, type SerializedError } from "@nobodyworld/contracts";
export type PlatformErrorCode = "UNAVAILABLE" | "PERMISSION_DENIED" | "CANCELLED" | "INVALID_DATA" | "TOO_LARGE" | "READ_FAILED" | "WRITE_FAILED";
export interface PlatformError extends SerializedError {
    readonly code: PlatformErrorCode;
}
declare function platformError(code: PlatformErrorCode, message: string, cause?: unknown): PlatformError;
export interface ClipboardAdapter {
    writeText(value: string): Promise<Result<void, PlatformError>>;
    readText(): Promise<Result<string, PlatformError>>;
}
export declare function createMemoryClipboard(initialValue?: string): ClipboardAdapter & {
    peek(): string;
};
export declare function createBrowserClipboard(navigatorLike?: Pick<Navigator, "clipboard"> | undefined): ClipboardAdapter;
export interface PreferenceRecord<TValue = unknown> {
    readonly version: number;
    readonly value: TValue;
}
export interface PreferencesAdapter {
    get<TValue>(key: string): Promise<Result<PreferenceRecord<TValue> | null, PlatformError>>;
    set<TValue>(key: string, record: PreferenceRecord<TValue>): Promise<Result<void, PlatformError>>;
    remove(key: string): Promise<Result<void, PlatformError>>;
    subscribe?(key: string, listener: () => void): () => void;
}
export declare function createMemoryPreferences(initial?: Readonly<Record<string, PreferenceRecord<unknown>>>): PreferencesAdapter;
export declare function createLocalStoragePreferences(options: {
    namespace: string;
    storage?: Storage;
}): PreferencesAdapter;
export interface TextFileFilter {
    readonly name: string;
    readonly extensions: readonly string[];
}
export interface PickedTextFile {
    readonly name: string;
    readonly text: string;
    readonly size: number;
    readonly path?: string;
}
export interface FileAdapter {
    pickTextFile(options?: {
        filters?: readonly TextFileFilter[];
        maxBytes?: number;
    }): Promise<Result<PickedTextFile | null, PlatformError>>;
    saveTextFile(options: {
        suggestedName: string;
        text: string;
        filters?: readonly TextFileFilter[];
    }): Promise<Result<string | null, PlatformError>>;
}
export declare function safeFilename(value: string, fallback?: string, maxLength?: number): string;
export declare function createBrowserFileAdapter(documentLike?: Document | undefined): FileAdapter;
export interface PlatformCapabilities {
    readonly clipboardRead: boolean;
    readonly clipboardWrite: boolean;
    readonly filePick: boolean;
    readonly fileSave: boolean;
    readonly persistentPreferences: boolean;
}
export interface PlatformAdapter {
    readonly kind: "browser" | "memory" | "tauri";
    readonly capabilities: PlatformCapabilities;
    readonly clipboard: ClipboardAdapter;
    readonly files: FileAdapter;
    readonly preferences: PreferencesAdapter;
}
export declare function createBrowserPlatform(options: {
    namespace: string;
}): PlatformAdapter;
export { platformError };
