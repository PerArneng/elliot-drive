import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

const restrictedIoGlobals = [
  { name: "fetch", message: "Use an injected edge instead of global fetch." },
  { name: "EventSource", message: "Use an injected edge instead of EventSource." },
  { name: "WebSocket", message: "Use an injected edge instead of WebSocket." },
  { name: "localStorage", message: "Use an injected edge instead of localStorage." },
  { name: "sessionStorage", message: "Use an injected edge instead of sessionStorage." },
];

const restrictedIoSyntax = [
  {
    selector: "MemberExpression[object.name='Date'][property.name='now']",
    message: "Use injected Clock edge instead of Date.now().",
  },
  {
    selector: "NewExpression[callee.name='Date'][arguments.length=0]",
    message: "Use injected Clock edge instead of new Date().",
  },
  {
    selector: "MetaProperty[meta.name='import'][property.name='meta']",
    message: "Read import.meta only in main.tsx (composition root).",
  },
];

export default tseslint.config(
  {
    ignores: ["dist/**", "node_modules/**", "public/**"],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["**/*.js", "vite.config.ts"],
    languageOptions: {
      globals: {
        ...globals.node,
      },
    },
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    languageOptions: {
      ecmaVersion: 2022,
      globals: {
        ...globals.browser,
      },
    },
  },
  {
    files: ["src/types/**/*.ts", "src/core/**/*.ts", "src/ui/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-globals": ["error", ...restrictedIoGlobals],
      "no-restricted-syntax": ["error", ...restrictedIoSyntax],
    },
  },
  {
    files: ["src/types/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: ["react", "react-dom", "three"],
          patterns: [
            {
              group: ["../core", "../core/*", "../../core", "../../core/*"],
              message: "types/ must not depend on core/.",
            },
            {
              group: ["../edges", "../edges/*", "../../edges", "../../edges/*"],
              message: "types/ must not depend on edges/.",
            },
            {
              group: ["../ui", "../ui/*", "../../ui", "../../ui/*"],
              message: "types/ must not depend on ui/.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["src/core/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: ["react", "react-dom", "three"],
          patterns: [
            {
              group: ["../edges", "../edges/*", "../../edges", "../../edges/*"],
              message: "core/ must not depend on edges/.",
            },
            {
              group: ["../ui", "../ui/*", "../../ui", "../../ui/*"],
              message: "core/ must not depend on ui/.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["src/ui/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: ["three"],
          patterns: [
            {
              group: ["../edges", "../edges/*", "../../edges", "../../edges/*"],
              message: "ui/ must not import edges/ directly; use EdgesContext.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["src/edges/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: ["react", "react-dom"],
          patterns: [
            {
              group: ["../ui", "../ui/*", "../../ui", "../../ui/*"],
              message: "edges/ must not depend on ui/.",
            },
          ],
        },
      ],
    },
  },
);
