import { createBrowserPlatform, type PlatformAdapter } from "@nobodyworld/platform";
import { createTauriPlatform, isTauriHost } from "@nobodyworld/platform-tauri";

let platformPromise: Promise<PlatformAdapter> | undefined;

export function isDesktopHost(): Promise<boolean> {
  return isTauriHost();
}

export function getPlatform(): Promise<PlatformAdapter> {
  platformPromise ??= (async () => {
    if (await isDesktopHost()) {
      return createTauriPlatform({ namespace: "epoch", preferenceFileName: "epoch-preferences.json" });
    }
    return createBrowserPlatform({ namespace: "epoch" });
  })();
  return platformPromise;
}
