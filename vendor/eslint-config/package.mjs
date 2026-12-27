import { baseConfig } from "./base.mjs";

export const packageConfig = [
  ...baseConfig,
  {
    files: ["src/**/*.{ts,tsx,js,jsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            { group: ["**/apps/**", "**/app-*/**"], message: "Packages may not import application code." },
            { group: ["@nobodyworld/*/src/**"], message: "Use a package export, not a source subpath." },
          ],
        },
      ],
    },
  },
];
