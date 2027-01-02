import js from "@eslint/js";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import react from "eslint-plugin-react";
import prettier from "eslint-config-prettier";
import tseslint from "typescript-eslint";
import { defineConfig, globalIgnores } from "eslint/config";

// One config for the whole monorepo so every package is held to the same bar.
export default defineConfig([
  globalIgnores([
    "**/dist/**",
    "**/node_modules/**",
    "**/coverage/**",
    "**/test-results/**",
    "**/playwright-report/**",
    "postman/**",
    "scratch/**",
  ]),
  js.configs.recommended,
  {
    // Catch blocks may omit the binding (`catch {}`), so an unused `err` is a real smell.
    rules: {
      "no-unused-vars": [
        "error",
        { caughtErrors: "all", varsIgnorePattern: "^_", argsIgnorePattern: "^_" },
      ],
    },
  },
  {
    files: ["client/collab-editor/**/*.{js,jsx}"],
    extends: [reactHooks.configs.flat.recommended, reactRefresh.configs.vite],
    plugins: { react },
    // Core no-unused-vars cannot see <Component /> usage; this rule teaches it.
    rules: {
      "react/jsx-uses-vars": "error",
      // Provider files legitimately export their companion hook; name them so other exports still get flagged.
      "react-refresh/only-export-components": [
        "error",
        {
          allowConstantExport: true,
          allowExportNames: [
            "useAuth",
            "useConfirm",
            "useFolders",
            "useSocket",
            "useTheme",
            "useToast",
          ],
        },
      ],
      // React-Compiler advisory rules: the compiler is not enabled here (see ADR 0002), so they stay visible as warnings.
      "react-hooks/set-state-in-effect": "warn",
      "react-hooks/immutability": "warn",
      "react-hooks/purity": "warn",
      "react-hooks/refs": "warn",
      "react-hooks/preserve-manual-memoization": "warn",
    },
    languageOptions: {
      ecmaVersion: "latest",
      globals: globals.browser,
      parserOptions: { ecmaFeatures: { jsx: true }, sourceType: "module" },
    },
  },
  {
    files: ["server/**/*.js", "docs/00-audit-evidence/**/*.js", "**/*.cjs"],
    languageOptions: { sourceType: "commonjs", globals: globals.node },
  },
  {
    files: ["**/*.ts"],
    extends: [tseslint.configs.strictTypeChecked, tseslint.configs.stylisticTypeChecked],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
  },
  {
    // HTTP response bodies in tests are untyped JSON by nature; strict typing stays on in production code.
    files: ["server/test/**/*.ts"],
    rules: {
      "@typescript-eslint/no-unsafe-member-access": "off",
      "@typescript-eslint/no-unsafe-assignment": "off",
      "@typescript-eslint/no-unsafe-argument": "off",
    },
  },
  {
    // Config and tooling files run in Node, not the browser.
    files: [
      "*.config.{js,mjs,ts}",
      "**/vite.config.js",
      "**/scripts/**/*.mjs",
      "benchmarks/**/*.mjs",
      "e2e/**/*.mjs",
    ],
    languageOptions: { globals: globals.node },
  },
  prettier,
]);
