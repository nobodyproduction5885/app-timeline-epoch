import globals from "globals";
import { reactConfig } from "@nobodyworld/eslint-config/react";

export default [
  { ignores: ["dist/**", "vendor/**", "src-tauri/target/**", "src-tauri/gen/**"] },
  ...reactConfig,
  {
    files: ["tools/**/*.{js,mjs,cjs,ts}", "qualification/discovery/edition2/*.mjs"],
    languageOptions: { globals: globals.node },
    rules: { "no-console": "off" },
  },
];
