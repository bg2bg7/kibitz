import js from "@eslint/js";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";

const ALL_APP_NAMES = ["kibitz", "id", "lecture", "scribe", "arbiter", "hall", "seconds", "praxis"];

const DOM_GLOBALS = [
  { name: "window", message: "Pure isomorphic package must not access DOM global 'window'." },
  { name: "document", message: "Pure isomorphic package must not access DOM global 'document'." },
  { name: "navigator", message: "Pure isomorphic package must not access DOM global 'navigator'." },
  {
    name: "localStorage",
    message: "Pure isomorphic package must not access browser global 'localStorage'.",
  },
  {
    name: "sessionStorage",
    message: "Pure isomorphic package must not access browser global 'sessionStorage'.",
  },
  {
    name: "HTMLElement",
    message: "Pure isomorphic package must not reference DOM type/global 'HTMLElement'.",
  },
  { name: "Audio", message: "Pure isomorphic package must not access browser global 'Audio'." },
];

const ANALYTICS_PATTERNS = [
  "*analytics*",
  "*telemetry*",
  "*posthog*",
  "*sentry*",
  "@sentry/*",
  "*mixpanel*",
  "*amplitude*",
  "*segment*",
  "*plausible*",
];

function crossAppPatternsFor(appName) {
  const otherApps = ALL_APP_NAMES.filter((name) => name !== appName);
  return {
    group: otherApps.flatMap((other) => [
      `@suite/${other}`,
      `@suite/${other}/*`,
      `**/apps/${other}/**`,
      `../${other}`,
      `../${other}/**`,
      `../../${other}`,
      `../../${other}/**`,
      `../../../${other}`,
      `../../../${other}/**`,
      `../../apps/${other}`,
      `../../apps/${other}/**`,
    ]),
    message: `Cross-app imports are forbidden (apps/${appName} cannot import from sibling apps). Move shared code into packages/*.`,
  };
}

const SERVER_ONLY_IN_WEB_PATTERN = {
  group: ["@suite/db", "@suite/db/*", "@suite/server-kit", "@suite/server-kit/*"],
  message: "Frontend web bundles must never import @suite/db or @suite/server-kit.",
};

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/dist-server/**",
      "**/dist-web/**",
      "**/dev-dist/**",
      "**/.turbo/**",
      "**/coverage/**",
    ],
  },

  js.configs.recommended,
  ...tseslint.configs.recommended,

  {
    name: "kibitz/base-ts",
    files: ["**/*.{ts,tsx,mts,cts}"],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: "module",
    },
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "@typescript-eslint/consistent-type-imports": [
        "error",
        { prefer: "type-imports", fixStyle: "inline-type-imports" },
      ],
    },
  },

  {
    name: "kibitz/node-scripts-and-servers",
    files: [
      "scripts/**/*.{js,mjs,ts}",
      "eslint.config.mjs",
      "apps/*/src/server/**/*.{ts,mts}",
      "packages/db/**/*.{ts,mts}",
    ],
    languageOptions: {
      globals: {
        ...globals.node,
      },
    },
  },

  {
    name: "kibitz/react-frontend",
    files: [
      "apps/kibitz/src/**/*.{ts,tsx}",
      "apps/arbiter/src/web/**/*.{ts,tsx}",
      "apps/seconds/src/web/**/*.{ts,tsx}",
      "apps/scribe/src/**/*.{ts,tsx}",
      "apps/*/src/web/**/*.{ts,tsx}",
      "packages/board-ui/src/**/*.{ts,tsx}",
      "packages/ui/src/**/*.{ts,tsx}",
    ],
    languageOptions: {
      globals: {
        ...globals.browser,
      },
    },
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "react-refresh/only-export-components": ["warn", { allowConstantExport: true }],
    },
  },

  // ---------------------------------------------------------------------------
  // HARD ARCHITECTURAL BOUNDARY 0: Static Suite Homepage (apps/kibitz)
  // Must remain lightweight, auth-free, DB-free, telemetry-free, and isolated.
  // ---------------------------------------------------------------------------
  {
    name: "kibitz/boundary-homepage-kibitz",
    files: ["apps/kibitz/**/*.{ts,tsx,js,jsx,mjs,cjs}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@suite/auth-core", "@suite/auth-core/*"],
              message:
                "apps/kibitz homepage must remain auth-free and never import @suite/auth-core.",
            },
            {
              group: ["@suite/db", "@suite/db/*"],
              message: "apps/kibitz homepage is a static SPA and must never import @suite/db.",
            },
            {
              group: ["@suite/server-kit", "@suite/server-kit/*"],
              message:
                "apps/kibitz homepage is a static SPA and must never import @suite/server-kit.",
            },
            {
              group: ANALYTICS_PATTERNS,
              message: "apps/kibitz homepage must never bundle analytics or telemetry.",
            },
            crossAppPatternsFor("kibitz"),
          ],
        },
      ],
    },
  },

  // ---------------------------------------------------------------------------
  // HARD ARCHITECTURAL BOUNDARY 1: Hybrid Arbiter Service
  // Server code may use @suite/auth-core and @suite/db; web and shared code may never import @suite/db.
  // ---------------------------------------------------------------------------
  {
    name: "kibitz/boundary-arbiter-server",
    files: ["apps/arbiter/**/*.{ts,tsx,js,jsx,mjs,cjs}"],
    ignores: ["apps/arbiter/src/web/**"],
    rules: {
      "no-restricted-imports": ["error", { patterns: [crossAppPatternsFor("arbiter")] }],
    },
  },
  {
    name: "kibitz/boundary-arbiter-shared",
    files: ["apps/arbiter/src/shared/**/*.{ts,tsx,js,jsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@suite/db", "@suite/db/*"],
              message:
                "Arbiter shared code is isomorphic and must never import @suite/db; only src/server/** may.",
            },
            {
              group: ["@suite/server-kit", "@suite/server-kit/*"],
              message:
                "Arbiter shared code is isomorphic and must never import @suite/server-kit; only src/server/** may.",
            },
            crossAppPatternsFor("arbiter"),
          ],
        },
      ],
    },
  },
  {
    name: "kibitz/boundary-arbiter-web",
    files: ["apps/arbiter/src/web/**/*.{ts,tsx,js,jsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [SERVER_ONLY_IN_WEB_PATTERN, crossAppPatternsFor("arbiter")],
        },
      ],
    },
  },

  // ---------------------------------------------------------------------------
  // HARD ARCHITECTURAL BOUNDARY 2: Hybrid Seconds Service
  // Server code may use @suite/auth-core and @suite/db; web code may never import @suite/db.
  // ---------------------------------------------------------------------------
  {
    name: "kibitz/boundary-seconds",
    files: ["apps/seconds/**/*.{ts,tsx,js,jsx,mjs,cjs}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [crossAppPatternsFor("seconds")],
        },
      ],
    },
  },
  {
    name: "kibitz/boundary-seconds-web",
    files: [
      "apps/seconds/src/web/**/*.{ts,tsx,js,jsx}",
      "apps/seconds/src/shared/**/*.{ts,tsx,js,jsx}",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [SERVER_ONLY_IN_WEB_PATTERN, crossAppPatternsFor("seconds")],
        },
      ],
    },
  },

  // ---------------------------------------------------------------------------
  // HARD ARCHITECTURAL BOUNDARY 3: Client-First Scribe Isolation
  // Only apps/scribe/src/publish/** may import @suite/auth-core; never @suite/db.
  // ---------------------------------------------------------------------------
  {
    name: "kibitz/boundary-scribe-local-first",
    files: ["apps/scribe/**/*.{ts,tsx,js,jsx,mjs,cjs}"],
    ignores: ["apps/scribe/src/publish/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@suite/auth-core", "@suite/auth-core/*"],
              message:
                "Scribe local authoring must remain backend/auth-free. Only apps/scribe/src/publish/** may import @suite/auth-core.",
            },
            {
              group: ["@suite/db", "@suite/db/*"],
              message: "apps/scribe is a client SPA and must never import @suite/db.",
            },
            {
              group: ["@suite/server-kit", "@suite/server-kit/*"],
              message: "apps/scribe is a client SPA and must never import @suite/server-kit.",
            },
            crossAppPatternsFor("scribe"),
          ],
        },
      ],
    },
  },
  {
    name: "kibitz/boundary-scribe-publish",
    files: ["apps/scribe/src/publish/**/*.{ts,tsx,js,jsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@suite/db", "@suite/db/*"],
              message: "apps/scribe/src/publish must call HTTP APIs and never import @suite/db.",
            },
            {
              group: ["@suite/server-kit", "@suite/server-kit/*"],
              message:
                "apps/scribe/src/publish must call HTTP APIs and never import @suite/server-kit.",
            },
            crossAppPatternsFor("scribe"),
          ],
        },
      ],
    },
  },

  // ---------------------------------------------------------------------------
  // HARD ARCHITECTURAL BOUNDARY 4: Hybrid Services (id, lecture, hall, praxis)
  // Server code: no cross-app imports. Web/shared code: no cross-app imports & no @suite/db or @suite/server-kit.
  // ---------------------------------------------------------------------------
  ...["id", "lecture", "hall", "praxis"].flatMap((appName) => [
    {
      name: `kibitz/boundary-hybrid-server-${appName}`,
      files: [`apps/${appName}/**/*.{ts,tsx,js,jsx,mjs,cjs}`],
      ignores: [`apps/${appName}/src/web/**`, `apps/${appName}/src/shared/**`],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            patterns: [crossAppPatternsFor(appName)],
          },
        ],
      },
    },
    {
      name: `kibitz/boundary-hybrid-web-${appName}`,
      files: [
        `apps/${appName}/src/web/**/*.{ts,tsx,js,jsx}`,
        `apps/${appName}/src/shared/**/*.{ts,tsx,js,jsx}`,
      ],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            patterns: [SERVER_ONLY_IN_WEB_PATTERN, crossAppPatternsFor(appName)],
          },
        ],
      },
    },
  ]),

  // ---------------------------------------------------------------------------
  // HARD ARCHITECTURAL BOUNDARY 4b: UI packages are browser-only
  // @suite/ui and @suite/board-ui must never pull server-only code.
  // ---------------------------------------------------------------------------
  {
    name: "kibitz/boundary-ui-server-only",
    files: [
      "packages/ui/**/*.{ts,tsx,js,jsx,mjs,cjs}",
      "packages/board-ui/**/*.{ts,tsx,js,jsx,mjs,cjs}",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@suite/server-kit", "@suite/server-kit/*"],
              message:
                "UI packages run in the browser and must never import @suite/server-kit.",
            },
          ],
        },
      ],
    },
  },

  // ---------------------------------------------------------------------------
  // HARD ARCHITECTURAL BOUNDARY 5: Pure Isomorphic Packages (chess-core, pgna)
  // Zero React, zero DOM globals, zero @suite/db, zero @suite/auth-core.
  // ---------------------------------------------------------------------------
  {
    name: "kibitz/boundary-pure-isomorphic-packages",
    files: [
      "packages/chess-core/**/*.{ts,tsx,js,jsx,mjs,cjs}",
      "packages/pgna/**/*.{ts,tsx,js,jsx,mjs,cjs}",
    ],
    rules: {
      "no-restricted-globals": ["error", ...DOM_GLOBALS],
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["react", "react/*", "react-dom", "react-dom/*"],
              message:
                "PURE PACKAGE VIOLATION: @suite/chess-core and @suite/pgna must have zero React dependencies.",
            },
            {
              group: ["@suite/db", "@suite/db/*"],
              message:
                "PURE PACKAGE VIOLATION: @suite/chess-core and @suite/pgna must never import @suite/db.",
            },
            {
              group: ["@suite/auth-core", "@suite/auth-core/*"],
              message:
                "PURE PACKAGE VIOLATION: @suite/chess-core and @suite/pgna must never import @suite/auth-core.",
            },
            {
              group: ["@suite/ui", "@suite/ui/*", "@suite/board-ui", "@suite/board-ui/*"],
              message:
                "PURE PACKAGE VIOLATION: @suite/chess-core and @suite/pgna must never import UI packages.",
            },
          ],
        },
      ],
    },
  },
);
