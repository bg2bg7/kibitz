#!/usr/bin/env node
/**
 * Safe development launcher.
 *
 * Turbo cannot reliably reap every grandchild spawned by `pnpm run` ->
 * `tsx watch` / `vite`. The leftovers keep the fixed suite ports bound, and
 * because every Vite config uses `strictPort`, the next `pnpm dev` fails with
 * EADDRINUSE instead of choosing another port.
 *
 * This wrapper:
 *   1. finds listeners on all known dev ports;
 *   2. kills a listener only when its command line, cwd, and port identify it
 *      as this repository's dev tooling;
 *   3. starts `turbo run dev` with inherited stdio (TUI preserved);
 *   4. on SIGINT/SIGTERM, terminates the whole process tree, not just Turbo.
 */

import { execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync, readdirSync, readlinkSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const TURBO_BIN = path.join(REPO_ROOT, "node_modules", ".bin", "turbo");
const SIGNAL_EXIT_CODES = { SIGHUP: 129, SIGINT: 130, SIGTERM: 143 };

const APPS = [
  { name: "kibitz", webPort: 5170 },
  { name: "id", webPort: 5171, apiPort: 4001, apiPortEnv: "ID_SERVER_PORT" },
  { name: "lecture", webPort: 5172, apiPort: 4002, apiPortEnv: "LECTURE_SERVER_PORT" },
  { name: "hall", webPort: 5173, apiPort: 4003, apiPortEnv: "HALL_SERVER_PORT" },
  { name: "scribe", webPort: 5174 },
  { name: "arbiter", webPort: 5175, apiPort: 4005, apiPortEnv: "ARBITER_SERVER_PORT" },
  { name: "seconds", webPort: 5176, apiPort: 4004, apiPortEnv: "SECONDS_SERVER_PORT" },
  { name: "praxis", webPort: 5177, apiPort: 4006, apiPortEnv: "PRAXIS_SERVER_PORT" },
];

const dotenv = readDotEnv(path.join(REPO_ROOT, ".env"));
const targets = APPS.flatMap((app) => {
  const entries = [{ port: app.webPort, app: app.name, kind: "web", label: `${app.name} web` }];
  if (app.apiPort && app.apiPortEnv) {
    entries.push({
      port: resolvePort(app.apiPortEnv, app.apiPort),
      app: app.name,
      kind: "server",
      label: `${app.name} API`,
    });
  }
  return entries;
});

function readDotEnv(filePath) {
  const values = new Map();
  if (!existsSync(filePath)) {
    return values;
  }
  for (const rawLine of readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }
    const separator = line.indexOf("=");
    if (separator === -1) {
      continue;
    }
    const key = line.slice(0, separator).trim();
    let value = line.slice(separator + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    values.set(key, value);
  }
  return values;
}

function resolvePort(key, fallback) {
  const raw = process.env[key] ?? dotenv.get(key) ?? String(fallback);
  const port = Number(raw);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`[dev] Invalid ${key} value: ${JSON.stringify(raw)}`);
  }
  return port;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function isWithin(parent, child) {
  const relative = path.relative(parent, child);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

function readProcessInfo(pid) {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    // Skip "pid (comm)" because comm may contain spaces or parentheses.
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    const cmdline = readFileSync(`/proc/${pid}/cmdline`, "utf8")
      .split("\0")
      .filter(Boolean)
      .join(" ");
    let cwd = null;
    try {
      cwd = readlinkSync(`/proc/${pid}/cwd`);
    } catch {
      // Permission denied or process exited between reads.
    }
    return {
      pid,
      ppid: Number(fields[1]),
      state: fields[0],
      cmdline,
      cwd,
    };
  } catch {
    return null;
  }
}

function listProcesses() {
  const processes = new Map();
  for (const entry of readdirSync("/proc")) {
    if (!/^\d+$/.test(entry)) {
      continue;
    }
    const info = readProcessInfo(Number(entry));
    if (info) {
      processes.set(info.pid, info);
    }
  }
  return processes;
}

function ancestors(pid, processes) {
  const result = [];
  const seen = new Set([pid]);
  let current = processes.get(pid);
  while (current && current.ppid > 1 && !seen.has(current.ppid)) {
    seen.add(current.ppid);
    const parent = processes.get(current.ppid) ?? readProcessInfo(current.ppid);
    if (!parent) {
      break;
    }
    result.push(parent);
    current = parent;
  }
  return result;
}

function descendants(rootPid, processes) {
  const children = new Map();
  for (const info of processes.values()) {
    const siblings = children.get(info.ppid) ?? [];
    siblings.push(info.pid);
    children.set(info.ppid, siblings);
  }
  const result = new Set();
  const queue = [rootPid];
  while (queue.length > 0) {
    const current = queue.shift();
    for (const child of children.get(current) ?? []) {
      if (!result.has(child)) {
        result.add(child);
        queue.push(child);
      }
    }
  }
  return result;
}

function listeningPids(port) {
  try {
    const output = execFileSync("lsof", ["-t", "-nP", `-iTCP:${port}`, "-sTCP:LISTEN"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    return [
      ...new Set(
        output
          .split(/\s+/)
          .filter((pid) => /^\d+$/.test(pid))
          .map(Number),
      ),
    ];
  } catch (error) {
    if (error?.status === 1) {
      return [];
    }
    if (error?.code === "ENOENT") {
      throw new Error("[dev] `lsof` is required to inspect dev ports. Install lsof and retry.");
    }
    throw new Error(`[dev] Could not inspect port ${port}: ${error.message}`);
  }
}

function mentionsApp(info, appName) {
  const appDir = path.join(REPO_ROOT, "apps", appName);
  if (info.cwd !== null) {
    return isWithin(appDir, info.cwd);
  }
  return info.cmdline.includes(`${appDir}${path.sep}`);
}

function matchesTarget(info, target) {
  if (!mentionsApp(info, target.app)) {
    return false;
  }
  if (target.kind === "server") {
    return /(?:^|\s)(?:\.\/)?src\/server\/index\.ts(?:\s|$)/.test(info.cmdline);
  }
  return (
    /\bvite(?:\.js)?\b/.test(info.cmdline) &&
    new RegExp(`--port(?:=|\\s+)${target.port}(?:\\s|$)`).test(info.cmdline) &&
    info.cmdline.includes("--strictPort")
  );
}

function isDevSupervisor(info) {
  const inRepo =
    (info.cwd !== null && isWithin(REPO_ROOT, info.cwd)) || info.cmdline.includes(REPO_ROOT);
  if (!inRepo) {
    return false;
  }
  return (
    /(?:^|\s)turbo(?:\.js)?\s+run\s+dev(?:\s|$)/.test(info.cmdline) ||
    /scripts\/dev\.mjs(?:\s|$)/.test(info.cmdline)
  );
}

function isWatchedDevAncestor(info, appName) {
  if (!mentionsApp(info, appName)) {
    return false;
  }
  const isTsxWatch =
    info.cmdline.includes("tsx") &&
    /(?:^|\s)watch\s+(?:\.\/)?src\/server\/index\.ts(?:\s|$)/.test(info.cmdline);
  return isTsxWatch || /pnpm(?:\.cjs)?\s+run\s+\/\^dev:\/(?:\s|$)/.test(info.cmdline);
}

function findStaleListeners() {
  const processes = listProcesses();
  const ownAncestors = new Set(ancestors(process.pid, processes).map((info) => info.pid));
  const stale = new Map();
  const blocked = [];

  for (const target of targets) {
    for (const pid of listeningPids(target.port)) {
      if (pid === process.pid || ownAncestors.has(pid) || stale.has(pid)) {
        continue;
      }
      const info = processes.get(pid) ?? readProcessInfo(pid);
      if (!info) {
        continue;
      }
      if (!matchesTarget(info, target)) {
        blocked.push({ target, info });
        continue;
      }

      const devAncestors = ancestors(pid, processes);
      const activeSupervisor = devAncestors.find(isDevSupervisor);
      if (activeSupervisor) {
        throw new Error(
          `[dev] Port ${target.port} is owned by an active dev session (PID ${activeSupervisor.pid}). ` +
            "Stop that session before starting another one.",
        );
      }

      stale.set(pid, { info, target });
      for (const ancestor of devAncestors) {
        if (isWatchedDevAncestor(ancestor, target.app)) {
          stale.set(ancestor.pid, { info: ancestor, target });
        }
      }
    }
  }

  if (blocked.length > 0) {
    const details = blocked
      .map(
        ({ target, info }) =>
          `  port ${target.port} (${target.label}) -> PID ${info.pid}: ${info.cmdline || "<unknown>"}`,
      )
      .join("\n");
    throw new Error(
      `[dev] Refusing to kill unrelated process(es) on suite dev ports:\n${details}\n` +
        "Free those ports manually, then retry.",
    );
  }

  return stale;
}

function signalPids(pids, signal) {
  for (const pid of pids) {
    try {
      process.kill(pid, signal);
    } catch {
      // Already gone.
    }
  }
}

function portsInUse(ports) {
  return ports.some((port) => listeningPids(port).length > 0);
}

async function stopStaleListeners(stale) {
  const pids = [...stale.keys()];
  const ports = [...new Set([...stale.values()].map(({ target }) => target.port))];

  console.log(`[dev] Stale dev process(es) detected on port(s): ${ports.join(", ")}`);
  for (const { info, target } of stale.values()) {
    console.log(`[dev]   PID ${info.pid} (${target.label}): ${info.cmdline || "<unknown>"}`);
  }

  signalPids(pids, "SIGTERM");
  const deadline = Date.now() + 2500;
  while (Date.now() < deadline && portsInUse(ports)) {
    await delay(100);
  }

  const survivors = pids.filter(isAlive);
  if (survivors.length > 0) {
    signalPids(survivors, "SIGKILL");
    await delay(250);
  }

  const stillInUse = ports.filter((port) => listeningPids(port).length > 0);
  if (stillInUse.length > 0) {
    throw new Error(
      `[dev] Port(s) still in use after cleanup: ${stillInUse.join(", ")}. Stop the owning process manually.`,
    );
  }
  console.log("[dev] Stale dev process(es) cleared.");
}

function matchingListenerPids() {
  const processes = listProcesses();
  const pids = new Set();
  for (const target of targets) {
    for (const pid of listeningPids(target.port)) {
      const info = processes.get(pid) ?? readProcessInfo(pid);
      if (info && matchesTarget(info, target)) {
        pids.add(pid);
      }
    }
  }
  return [...pids];
}

function cleanupTargets(childPid) {
  const processes = listProcesses();
  const pids = new Set();
  const ports = [...new Set(targets.map((target) => target.port))];

  if (childPid && isAlive(childPid)) {
    for (const pid of descendants(childPid, processes)) {
      pids.add(pid);
    }
  }

  for (const target of targets) {
    for (const pid of listeningPids(target.port)) {
      const info = processes.get(pid) ?? readProcessInfo(pid);
      if (info && matchesTarget(info, target)) {
        pids.add(pid);
        for (const ancestor of ancestors(pid, processes)) {
          if (isWatchedDevAncestor(ancestor, target.app)) {
            pids.add(ancestor.pid);
          }
        }
      }
    }
  }

  // Never signal this wrapper or its shell/terminal ancestors.
  pids.delete(process.pid);
  for (const ancestor of ancestors(process.pid, processes)) {
    pids.delete(ancestor.pid);
  }
  return { pids: [...pids], ports };
}

async function terminateTree(childPid) {
  const { pids, ports } = cleanupTargets(childPid);
  if (pids.length === 0 && ports.every((port) => listeningPids(port).length === 0)) {
    return;
  }

  signalPids(pids, "SIGTERM");
  const deadline = Date.now() + 2500;
  while (Date.now() < deadline) {
    if (!portsInUse(ports) && pids.every((pid) => !isAlive(pid))) {
      break;
    }
    await delay(100);
  }

  const survivors = pids.filter(isAlive);
  const remainingListeners = matchingListenerPids();
  const leftovers = [...new Set([...survivors, ...remainingListeners])].filter(
    (pid) => pid !== process.pid,
  );
  if (leftovers.length > 0) {
    signalPids(leftovers, "SIGKILL");
    await delay(150);
  }
}

async function main() {
  const stale = findStaleListeners();
  if (stale.size > 0) {
    await stopStaleListeners(stale);
  }

  if (!existsSync(TURBO_BIN)) {
    throw new Error("[dev] Turbo is not installed. Run `pnpm install` first.");
  }

  const forwardedArgs = process.argv.slice(2);
  if (forwardedArgs[0] === "--") {
    forwardedArgs.shift();
  }

  const child = spawn(TURBO_BIN, ["run", "dev", ...forwardedArgs], {
    cwd: REPO_ROOT,
    env: process.env,
    stdio: "inherit",
  });

  let shuttingDown = false;
  const shutdown = async (signal, exitCode) => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    console.log(`\n[dev] ${signal} received; stopping dev processes...`);
    await terminateTree(child.pid);
    process.exit(exitCode);
  };

  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    process.on(signal, () => {
      void shutdown(signal, SIGNAL_EXIT_CODES[signal]);
    });
  }

  child.on("error", (error) => {
    console.error(`[dev] Failed to start Turbo: ${error.message}`);
    process.exit(1);
  });

  child.on("exit", (code, signal) => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    void (async () => {
      await terminateTree(child.pid);
      if (signal) {
        process.exit(SIGNAL_EXIT_CODES[signal] ?? 1);
      }
      process.exit(code ?? 1);
    })();
  });
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
