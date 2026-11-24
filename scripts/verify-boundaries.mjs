#!/usr/bin/env node
/**
 * Automated Architectural Boundary & Isolation Verification Script.
 *
 * 1. Audits package.json dependency graphs across apps/* and packages/*.
 * 2. Runs ESLint programmatically against synthetic boundary violations to prove
 *    every guardrail in eslint.config.mjs actively fails lint.
 */

import { readFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");

const errors = [];

async function readPackageJson(relPath) {
  const fullPath = path.join(REPO_ROOT, relPath, "package.json");
  const raw = await readFile(fullPath, "utf8");
  return JSON.parse(raw);
}

function getAllDependencyNames(pkg) {
  return [
    ...Object.keys(pkg.dependencies ?? {}),
    ...Object.keys(pkg.devDependencies ?? {}),
    ...Object.keys(pkg.peerDependencies ?? {}),
    ...Object.keys(pkg.optionalDependencies ?? {}),
  ];
}

async function auditPackageManifests() {
  const rules = [
    {
      workspace: "apps/kibitz",
      forbidden: ["@suite/auth-core", "@suite/db"],
      reason: "Static homepage SPA must remain auth/DB-free",
    },
    {
      workspace: "apps/scribe",
      forbidden: ["@suite/db"],
      reason: "Client-first SPA must not depend on @suite/db",
    },
    {
      workspace: "packages/server-kit",
      forbidden: ["@suite/db"],
      reason: "Shared HTTP security middleware must stay DB-agnostic",
    },
    {
      workspace: "packages/chess-core",
      forbidden: [
        "react",
        "react-dom",
        "@suite/db",
        "@suite/auth-core",
        "@suite/ui",
        "@suite/board-ui",
      ],
      reason: "Pure isomorphic package (zero DOM/React/Auth/DB)",
    },
    {
      workspace: "packages/pgna",
      forbidden: [
        "react",
        "react-dom",
        "@suite/db",
        "@suite/auth-core",
        "@suite/ui",
        "@suite/board-ui",
      ],
      reason: "Pure isomorphic package (zero DOM/React/Auth/DB)",
    },
  ];

  for (const rule of rules) {
    const pkg = await readPackageJson(rule.workspace);
    const deps = getAllDependencyNames(pkg);
    for (const forbiddenDep of rule.forbidden) {
      if (deps.includes(forbiddenDep)) {
        errors.push(
          `[MANIFEST] ${rule.workspace}/package.json lists forbidden dependency "${forbiddenDep}" (${rule.reason}).`,
        );
      }
    }
  }
}

async function verifyEslintGuardrails() {
  const eslint = new ESLint({ cwd: REPO_ROOT });

  const expectedFailures = [
    {
      name: "apps/kibitz homepage importing @suite/db",
      filePath: path.join(REPO_ROOT, "apps/kibitz/src/__boundary_probe__.ts"),
      code: 'import { studies } from "@suite/db";\nexport const s = studies;\n',
      expectedRule: "no-restricted-imports",
    },
    {
      name: "apps/arbiter/src/web importing @suite/db",
      filePath: path.join(REPO_ROOT, "apps/arbiter/src/web/__boundary_probe__.ts"),
      code: 'import { users } from "@suite/db";\nexport const u = users;\n',
      expectedRule: "no-restricted-imports",
    },
    {
      name: "apps/seconds web client importing @suite/db",
      filePath: path.join(REPO_ROOT, "apps/seconds/src/web/__boundary_probe__.ts"),
      code: 'import { createDbClient } from "@suite/db";\nexport const f = createDbClient;\n',
      expectedRule: "no-restricted-imports",
    },
    {
      name: "apps/seconds server importing sibling app apps/lecture",
      filePath: path.join(REPO_ROOT, "apps/seconds/src/server/__boundary_probe__.ts"),
      code: 'import { createLectureApp } from "../../../lecture/src/server/app";\nexport const f = createLectureApp;\n',
      expectedRule: "no-restricted-imports",
    },
    {
      name: "apps/praxis web client importing @suite/db",
      filePath: path.join(REPO_ROOT, "apps/praxis/src/web/__boundary_probe__.ts"),
      code: 'import { praxisAttempts } from "@suite/db";\nexport const t = praxisAttempts;\n',
      expectedRule: "no-restricted-imports",
    },
    {
      name: "apps/scribe local code importing @suite/auth-core outside src/publish",
      filePath: path.join(REPO_ROOT, "apps/scribe/src/local/__boundary_probe__.ts"),
      code: 'import type { SessionPayload } from "@suite/auth-core";\nexport type T = SessionPayload;\n',
      expectedRule: "no-restricted-imports",
    },
    {
      name: "packages/chess-core importing react",
      filePath: path.join(REPO_ROOT, "packages/chess-core/src/__boundary_probe__.ts"),
      code: 'import React from "react";\nexport const r = React;\n',
      expectedRule: "no-restricted-imports",
    },
    {
      name: "packages/chess-core referencing DOM global window",
      filePath: path.join(REPO_ROOT, "packages/chess-core/src/__boundary_probe__.ts"),
      code: "export const w = window.location;\n",
      expectedRule: "no-restricted-globals",
    },
    {
      name: "packages/pgna importing @suite/auth-core",
      filePath: path.join(REPO_ROOT, "packages/pgna/src/__boundary_probe__.ts"),
      code: 'import type { UserRole } from "@suite/auth-core";\nexport type R = UserRole;\n',
      expectedRule: "no-restricted-imports",
    },
    {
      name: "packages/pgna referencing DOM global document",
      filePath: path.join(REPO_ROOT, "packages/pgna/src/__boundary_probe__.ts"),
      code: "export const d = document.title;\n",
      expectedRule: "no-restricted-globals",
    },
    {
      name: "apps/lecture importing sibling app apps/arbiter",
      filePath: path.join(REPO_ROOT, "apps/lecture/src/server/__boundary_probe__.ts"),
      code: 'import something from "../../../arbiter/src/App";\nexport const s = something;\n',
      expectedRule: "no-restricted-imports",
    },
    {
      name: "apps/lecture web client importing @suite/db",
      filePath: path.join(REPO_ROOT, "apps/lecture/src/web/__boundary_probe__.ts"),
      code: 'import { studies } from "@suite/db";\nexport const s = studies;\n',
      expectedRule: "no-restricted-imports",
    },
    {
      name: "apps/lecture web client importing @suite/server-kit",
      filePath: path.join(REPO_ROOT, "apps/lecture/src/web/__boundary_probe__.ts"),
      code: 'import { suiteHttp } from "@suite/server-kit";\nexport const s = suiteHttp;\n',
      expectedRule: "no-restricted-imports",
    },
  ];

  for (const probe of expectedFailures) {
    const [result] = await eslint.lintText(probe.code, { filePath: probe.filePath });
    const matched = result?.messages.some(
      (msg) => msg.ruleId === probe.expectedRule && msg.severity === 2,
    );
    if (!matched) {
      errors.push(
        `[GUARDRAIL] Expected ESLint rule "${probe.expectedRule}" to reject: ${probe.name}`,
      );
    }
  }

  // Positive controls: the former offline-PWA isolation boundary is gone; arbiter is hybrid.
  const allowedImports = [
    {
      name: "apps/arbiter/src/web importing @suite/auth-core",
      filePath: path.join(REPO_ROOT, "apps/arbiter/src/web/__boundary_probe__.ts"),
      code: 'import type { SessionPayload } from "@suite/auth-core";\nexport type T = SessionPayload;\n',
    },
    {
      name: "apps/arbiter/src/server importing @suite/db",
      filePath: path.join(REPO_ROOT, "apps/arbiter/src/server/__boundary_probe__.ts"),
      code: 'import { createDbClient } from "@suite/db";\nexport const f = createDbClient;\n',
    },
    {
      name: "apps/seconds server importing @suite/db",
      filePath: path.join(REPO_ROOT, "apps/seconds/src/server/__boundary_probe__.ts"),
      code: 'import { createDbClient } from "@suite/db";\nexport const f = createDbClient;\n',
    },
    {
      name: "apps/scribe/src/publish/** importing @suite/auth-core",
      filePath: path.join(REPO_ROOT, "apps/scribe/src/publish/__boundary_probe__.ts"),
      code: 'import type { SessionPayload } from "@suite/auth-core";\nexport type PublishSession = SessionPayload;\n',
    },
  ];

  for (const probe of allowedImports) {
    const [result] = await eslint.lintText(probe.code, { filePath: probe.filePath });
    if ((result?.errorCount ?? 0) > 0) {
      errors.push(
        `[GUARDRAIL] ${probe.name} should be allowed, but got errors: ${JSON.stringify(result?.messages)}`,
      );
    }
  }
}

async function auditDeterministicDevPorts() {
  const expectedPorts = {
    kibitz: 5170,
    id: 5171,
    lecture: 5172,
    hall: 5173,
    scribe: 5174,
    arbiter: 5175,
    seconds: 5176,
    praxis: 5177,
  };

  for (const [appName, port] of Object.entries(expectedPorts)) {
    const vitePath = path.join(REPO_ROOT, "apps", appName, "vite.config.ts");
    const viteSrc = await readFile(vitePath, "utf8");
    const serverBlock = /server:\s*\{[^}]*\}/s.exec(viteSrc)?.[0] ?? "";
    if (!new RegExp(`port:\\s*${port}\\b`).test(serverBlock)) {
      errors.push(`[PORTS] apps/${appName}/vite.config.ts must configure server.port = ${port}.`);
    }
    if (!/strictPort:\s*true\b/.test(serverBlock)) {
      errors.push(
        `[PORTS] apps/${appName}/vite.config.ts must set server.strictPort = true so Vite never silently hops onto another app's port.`,
      );
    }

    const pkg = await readPackageJson(path.join("apps", appName));
    const webDevScript = pkg.scripts?.["dev:web"] ?? pkg.scripts?.["dev"] ?? "";
    if (!webDevScript.includes(`--port ${port}`) || !webDevScript.includes("--strictPort")) {
      errors.push(
        `[PORTS] apps/${appName}/package.json Vite dev script must include "--port ${port} --strictPort" (got: "${webDevScript}").`,
      );
    }
  }
}

await auditPackageManifests();
await auditDeterministicDevPorts();
await verifyEslintGuardrails();

if (errors.length > 0) {
  console.error("Boundary verification FAILED:");
  for (const err of errors) {
    console.error(`  - ${err}`);
  }
  process.exit(1);
}

console.log(
  "Boundary verification PASSED: hybrid arbiter server/web split, seconds web, pure package, deterministic port, and cross-app guardrails are active (offline-PWA isolation is no longer enforced).",
);
