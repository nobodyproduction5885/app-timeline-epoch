import hooks from "eslint-plugin-react-hooks";
import { baseConfig } from "./base.mjs";

export const reactConfig = [
  ...baseConfig,
  {
    files: ["**/*.{tsx,jsx}"],
    plugins: {
      "react-hooks": hooks,
    },
    rules: {
      ...hooks.configs.flat.recommended.rules,
      "react-hooks/exhaustive-deps": "error",
    },
  },
];
