import { err, ok, serializeError } from "@nobodyworld/contracts";
function platformError(code, message, cause) {
    const serialized = cause === undefined ? undefined : serializeError(cause);
    return {
        name: "PlatformError",
        message,
        code,
        ...(serialized ? { details: { cause: serialized } } : {}),
    };
}
export function createMemoryClipboard(initialValue = "") {
    let value = initialValue;
    return {
        async writeText(next) { value = next; return ok(undefined); },
        async readText() { return ok(value); },
        peek() { return value; },
    };
}
export function createBrowserClipboard(navigatorLike = globalThis.navigator) {
    return {
        async writeText(value) {
            if (!navigatorLike?.clipboard?.writeText)
                return err(platformError("UNAVAILABLE", "Clipboard writing is unavailable."));
            try {
                await navigatorLike.clipboard.writeText(value);
                return ok(undefined);
            }
            catch (error) {
                return err(platformError("PERMISSION_DENIED", "Clipboard writing was denied.", error));
            }
        },
        async readText() {
            if (!navigatorLike?.clipboard?.readText)
                return err(platformError("UNAVAILABLE", "Clipboard reading is unavailable."));
            try {
                return ok(await navigatorLike.clipboard.readText());
            }
            catch (error) {
                return err(platformError("PERMISSION_DENIED", "Clipboard reading was denied.", error));
            }
        },
    };
}
export function createMemoryPreferences(initial = {}) {
    const values = new Map(Object.entries(initial));
    const listeners = new Map();
    const notify = (key) => { for (const listener of listeners.get(key) ?? [])
        listener(); };
    return {
        async get(key) {
            return ok(values.get(key) ?? null);
        },
        async set(key, record) {
            values.set(key, structuredClone(record));
            notify(key);
            return ok(undefined);
        },
        async remove(key) { values.delete(key); notify(key); return ok(undefined); },
        subscribe(key, listener) {
            const set = listeners.get(key) ?? new Set();
            set.add(listener);
            listeners.set(key, set);
            return () => { set.delete(listener); if (set.size === 0)
                listeners.delete(key); };
        },
    };
}
export function createLocalStoragePreferences(options) {
    const storage = options.storage ?? globalThis.localStorage;
    const prefix = `${options.namespace}:`;
    const listeners = new Map();
    const notify = (key) => { for (const listener of listeners.get(key) ?? [])
        listener(); };
    return {
        async get(key) {
            try {
                const raw = storage.getItem(prefix + key);
                if (raw === null)
                    return ok(null);
                const parsed = JSON.parse(raw);
                if (parsed === null ||
                    typeof parsed !== "object" ||
                    !("version" in parsed) ||
                    !Number.isInteger(parsed.version) ||
                    !("value" in parsed)) {
                    return err(platformError("INVALID_DATA", `Preference ${key} is invalid.`));
                }
                return ok(parsed);
            }
            catch (error) {
                return err(platformError("READ_FAILED", `Could not read preference ${key}.`, error));
            }
        },
        async set(key, record) {
            try {
                storage.setItem(prefix + key, JSON.stringify(record));
                notify(key);
                return ok(undefined);
            }
            catch (error) {
                return err(platformError("WRITE_FAILED", `Could not write preference ${key}.`, error));
            }
        },
        async remove(key) {
            try {
                storage.removeItem(prefix + key);
                notify(key);
                return ok(undefined);
            }
            catch (error) {
                return err(platformError("WRITE_FAILED", `Could not remove preference ${key}.`, error));
            }
        },
        subscribe(key, listener) {
            const set = listeners.get(key) ?? new Set();
            set.add(listener);
            listeners.set(key, set);
            return () => { set.delete(listener); if (set.size === 0)
                listeners.delete(key); };
        },
    };
}
export function safeFilename(value, fallback = "download", maxLength = 120) {
    if (!Number.isInteger(maxLength) || maxLength < 1)
        throw new RangeError("maxLength must be a positive integer");
    const cleaned = [...value.normalize("NFKC")]
        .map((character) => character.charCodeAt(0) <= 0x1f || /[<>:"/\\|?*]/.test(character) ? "-" : character)
        .join("")
        .replace(/\s+/g, " ")
        .replace(/[. ]+$/g, "")
        .trim();
    const base = (cleaned || fallback).slice(0, maxLength).trim();
    return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(base) ? `_${base}` : base;
}
export function createBrowserFileAdapter(documentLike = globalThis.document) {
    return {
        async pickTextFile(options = {}) {
            if (!documentLike)
                return err(platformError("UNAVAILABLE", "Browser file selection is unavailable."));
            const maxBytes = options.maxBytes ?? 5_000_000;
            return new Promise((resolve) => {
                const input = documentLike.createElement("input");
                input.type = "file";
                input.hidden = true;
                input.accept = options.filters?.flatMap((filter) => filter.extensions.map((extension) => `.${extension.replace(/^\./, "")}`)).join(",") ?? "text/*,.json,.csv,.md";
                let settled = false;
                const finish = (result) => {
                    if (settled)
                        return;
                    settled = true;
                    input.remove();
                    resolve(result);
                };
                input.addEventListener("cancel", () => finish(ok(null)), { once: true });
                input.addEventListener("change", async () => {
                    const file = input.files?.[0];
                    if (!file) {
                        finish(ok(null));
                        return;
                    }
                    if (file.size > maxBytes) {
                        finish(err(platformError("TOO_LARGE", `File exceeds ${maxBytes} bytes.`)));
                        return;
                    }
                    try {
                        finish(ok({ name: file.name, text: await file.text(), size: file.size }));
                    }
                    catch (error) {
                        finish(err(platformError("READ_FAILED", "Could not read the selected file.", error)));
                    }
                }, { once: true });
                documentLike.body.append(input);
                input.click();
            });
        },
        async saveTextFile(options) {
            if (!documentLike || typeof URL === "undefined")
                return err(platformError("UNAVAILABLE", "Browser download is unavailable."));
            try {
                const name = safeFilename(options.suggestedName);
                const url = URL.createObjectURL(new Blob([options.text], { type: "text/plain;charset=utf-8" }));
                const anchor = documentLike.createElement("a");
                anchor.href = url;
                anchor.download = name;
                anchor.hidden = true;
                documentLike.body.append(anchor);
                anchor.click();
                anchor.remove();
                globalThis.setTimeout(() => URL.revokeObjectURL(url), 0);
                return ok(name);
            }
            catch (error) {
                return err(platformError("WRITE_FAILED", "Could not create the download.", error));
            }
        },
    };
}
export function createBrowserPlatform(options) {
    const hasDocument = typeof document !== "undefined";
    const hasStorage = typeof localStorage !== "undefined";
    const clipboard = createBrowserClipboard();
    const files = createBrowserFileAdapter();
    return {
        kind: "browser",
        capabilities: {
            clipboardRead: Boolean(globalThis.navigator?.clipboard?.readText),
            clipboardWrite: Boolean(globalThis.navigator?.clipboard?.writeText),
            filePick: hasDocument,
            fileSave: hasDocument,
            persistentPreferences: hasStorage,
        },
        clipboard,
        files,
        preferences: hasStorage ? createLocalStoragePreferences({ namespace: options.namespace }) : createMemoryPreferences(),
    };
}
export { platformError };
