import { err, ok } from "@nobodyworld/contracts";
import { platformError, safeFilename, } from "@nobodyworld/platform";
function filters(filtersValue) {
    return filtersValue?.map((filter) => ({
        name: filter.name,
        extensions: filter.extensions.map((extension) => extension.replace(/^\./, "")),
    }));
}
export async function isTauriHost() {
    try {
        const { isTauri } = await import("@tauri-apps/api/core");
        return isTauri();
    }
    catch {
        return false;
    }
}
export function createTauriClipboardAdapter() {
    return {
        async writeText(value) {
            try {
                const { writeText } = await import("@tauri-apps/plugin-clipboard-manager");
                await writeText(value);
                return ok(undefined);
            }
            catch (error) {
                return err(platformError("WRITE_FAILED", "Tauri clipboard writing failed. Verify plugin registration and write permission.", error));
            }
        },
        async readText() {
            try {
                const { readText } = await import("@tauri-apps/plugin-clipboard-manager");
                return ok(await readText());
            }
            catch (error) {
                return err(platformError("READ_FAILED", "Tauri clipboard reading failed. Verify plugin registration and read permission.", error));
            }
        },
    };
}
export function createTauriFileAdapter() {
    return {
        async pickTextFile(options = {}) {
            try {
                const [{ open }, { readTextFile }] = await Promise.all([
                    import("@tauri-apps/plugin-dialog"),
                    import("@tauri-apps/plugin-fs"),
                ]);
                const dialogFilters = filters(options.filters);
                const selected = await open({
                    multiple: false,
                    directory: false,
                    ...(dialogFilters === undefined ? {} : { filters: dialogFilters }),
                });
                const path = Array.isArray(selected) ? selected[0] : selected;
                if (!path)
                    return ok(null);
                const text = await readTextFile(path);
                const size = new TextEncoder().encode(text).byteLength;
                const maxBytes = options.maxBytes ?? 5_000_000;
                if (size > maxBytes)
                    return err(platformError("TOO_LARGE", `File exceeds ${maxBytes} bytes.`));
                const normalized = path.replaceAll("\\", "/");
                return ok({ name: normalized.slice(normalized.lastIndexOf("/") + 1), text, size, path });
            }
            catch (error) {
                return err(platformError("READ_FAILED", "Tauri file selection or reading failed. Verify dialog and file-system permissions.", error));
            }
        },
        async saveTextFile(options) {
            try {
                const [{ save }, { writeTextFile }] = await Promise.all([
                    import("@tauri-apps/plugin-dialog"),
                    import("@tauri-apps/plugin-fs"),
                ]);
                const dialogFilters = filters(options.filters);
                const path = await save({
                    defaultPath: safeFilename(options.suggestedName),
                    ...(dialogFilters === undefined ? {} : { filters: dialogFilters }),
                });
                if (!path)
                    return ok(null);
                await writeTextFile(path, options.text);
                return ok(path);
            }
            catch (error) {
                return err(platformError("WRITE_FAILED", "Tauri file saving failed. Verify dialog and file-system permissions.", error));
            }
        },
    };
}
export function createTauriPreferencesAdapter(options) {
    const fileName = options.fileName ?? `${safeFilename(options.namespace)}-preferences.json`;
    const prefix = `${options.namespace}:`;
    let storePromise;
    const getStore = () => {
        storePromise ??= import("@tauri-apps/plugin-store")
            .then(({ load }) => load(fileName, { autoSave: options.autoSaveMs ?? 100 }));
        return storePromise;
    };
    return {
        async get(key) {
            try {
                const store = await getStore();
                const value = await store.get(prefix + key);
                return ok(value ?? null);
            }
            catch (error) {
                return err(platformError("READ_FAILED", `Could not read Tauri preference ${key}.`, error));
            }
        },
        async set(key, record) {
            try {
                const store = await getStore();
                await store.set(prefix + key, record);
                await store.save();
                return ok(undefined);
            }
            catch (error) {
                return err(platformError("WRITE_FAILED", `Could not write Tauri preference ${key}.`, error));
            }
        },
        async remove(key) {
            try {
                const store = await getStore();
                await store.delete(prefix + key);
                await store.save();
                return ok(undefined);
            }
            catch (error) {
                return err(platformError("WRITE_FAILED", `Could not remove Tauri preference ${key}.`, error));
            }
        },
    };
}
export function createTauriPlatform(options) {
    return {
        kind: "tauri",
        capabilities: {
            clipboardRead: true,
            clipboardWrite: true,
            filePick: true,
            fileSave: true,
            persistentPreferences: true,
        },
        clipboard: createTauriClipboardAdapter(),
        files: createTauriFileAdapter(),
        preferences: createTauriPreferencesAdapter({
            namespace: options.namespace,
            ...(options.preferenceFileName === undefined ? {} : { fileName: options.preferenceFileName }),
        }),
    };
}
export async function resolveTauriAppDataPath() {
    try {
        const { appDataDir } = await import("@tauri-apps/api/path");
        return ok(await appDataDir());
    }
    catch (error) {
        return err(platformError("UNAVAILABLE", "Tauri application-data path is unavailable.", error));
    }
}
