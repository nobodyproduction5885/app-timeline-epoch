import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const host = process.env["TAURI_DEV_HOST"];

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: {
    host: host ?? "127.0.0.1",
    port: 3180,
    strictPort: true,
    // Tauri handles Rust changes. Vite must never watch locked Cargo outputs on Windows.
    watch: { ignored: ["**/src-tauri/**"] },
    ...(host ? { hmr: { protocol: "ws" as const, host, port: 3181 } } : {}),
  },
  envPrefix: ["VITE_", "TAURI_"],
  build: {
    target: process.env["TAURI_ENV_PLATFORM"] === "windows" ? "chrome105" : "safari13",
    minify: process.env["TAURI_DEBUG"] ? false : "esbuild",
    sourcemap: Boolean(process.env["TAURI_DEBUG"]),
  },
});
