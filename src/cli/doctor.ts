import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { getDb } from "../db/index";
import { DASHBOARD_PORT, MCP_PORT, dbPath, orbitHome } from "../paths";
import { clientTargets, findProjectRoot, SERVER_KEY } from "./installer";
import { serviceState, SERVICES } from "./service";

/** ok: true passes, false fails, null is information only. */
export interface Check {
  ok: boolean | null;
  name: string;
  detail: string;
  fix?: string;
}

const INIT = "npm run orbit -- init";

export function clientChecks(home = homedir()): Check[] {
  return clientTargets(home).map((t): Check => {
    if (!t.detected) return { ok: null, name: t.name, detail: "not installed" };
    let entry: { command?: string; args?: string[] } | undefined;
    try {
      entry = existsSync(t.configPath) ? JSON.parse(readFileSync(t.configPath, "utf8")).mcpServers?.[SERVER_KEY] : undefined;
    } catch {
      return { ok: false, name: t.name, detail: `can't read ${t.configPath}`, fix: "Fix the JSON in that file, then run init" };
    }
    if (!entry) return { ok: false, name: t.name, detail: "not connected", fix: INIT };
    const server = entry.args?.find((a) => /[\\/]mcp[\\/]server\.(js|ts)$/.test(a));
    if (!entry.command || !server) return { ok: null, name: t.name, detail: `uses a different "${SERVER_KEY}" server` };
    if (!existsSync(entry.command)) return { ok: false, name: t.name, detail: `Node is gone from ${entry.command}`, fix: INIT };
    if (!existsSync(server)) return { ok: false, name: t.name, detail: `server file is missing: ${server}`, fix: `npm run build, then ${INIT}` };
    return { ok: true, name: t.name, detail: "connected (restart the app if you just ran init)" };
  });
}

async function up(url: string): Promise<boolean> {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(1500) })).ok;
  } catch {
    return false;
  }
}

export async function runDoctor(home = homedir()): Promise<Check[]> {
  const checks: Check[] = [];
  const major = Number(process.versions.node.split(".")[0]);
  checks.push(major >= 22 ? { ok: true, name: "Node.js", detail: process.versions.node } : { ok: false, name: "Node.js", detail: process.versions.node, fix: "Install Node 22 or later from nodejs.org" });

  const root = findProjectRoot();
  const built = existsSync(join(root, "dist", "mcp", "server.js")) && existsSync(join(root, ".next", "BUILD_ID"));
  checks.push(built ? { ok: true, name: "Build", detail: root } : { ok: false, name: "Build", detail: "not built", fix: "npm run build" });

  try {
    const n = (getDb().prepare("SELECT COUNT(*) AS n FROM projects").get() as { n: number }).n;
    checks.push({ ok: true, name: "Database", detail: `${dbPath()} (${n} project${n === 1 ? "" : "s"})` });
  } catch (error) {
    checks.push({ ok: false, name: "Database", detail: (error as Error).message, fix: "Check that ~/.local-orbit is writable" });
  }

  checks.push(...clientChecks(home));
  checks.push({ ok: null, name: "Gemini app", detail: "connect it in the app: Customize > Connectors (see README)" });

  const start = process.platform === "darwin" ? "npm run orbit -- service install" : "npm run start";
  checks.push((await up(`http://127.0.0.1:${MCP_PORT}/health`)) ? { ok: true, name: "MCP server", detail: `port ${MCP_PORT}` } : { ok: null, name: "MCP server", detail: "not running (only needed for n8n and web connectors)", fix: start });
  checks.push((await up(`http://127.0.0.1:${DASHBOARD_PORT}/api/projects`)) ? { ok: true, name: "Dashboard", detail: `http://localhost:${DASHBOARD_PORT}` } : { ok: null, name: "Dashboard", detail: "not running", fix: start });
  if (process.platform === "darwin") {
    const states = SERVICES.map((s) => ({ label: s.label, state: serviceState(s.label) }));
    const crashing = states.find((s) => s.state === "crashing");
    // A crashing login item usually means something else holds its port, which would also make the server checks above pass.
    checks.push(
      crashing
        ? { ok: false, name: "Start at login", detail: `${crashing.label} keeps stopping`, fix: `Read ${join(orbitHome(), "logs", `${crashing.label}.log`)}. If it says the port is in use, stop the other copy (for example a terminal running npm run start)` }
        : states.every((s) => s.state === "running")
          ? { ok: true, name: "Start at login", detail: "on" }
          : { ok: null, name: "Start at login", detail: "off", fix: "npm run orbit -- service install" },
    );
  }
  return checks;
}

export function printChecks(checks: Check[]): number {
  for (const c of checks) {
    console.log(`  ${c.ok === true ? "✓" : c.ok === false ? "✗" : "–"} ${c.name.padEnd(15)} ${c.detail}`);
    if (c.fix && c.ok !== true) console.log(`    ${"".padEnd(15)} fix: ${c.fix}`);
  }
  const failed = checks.filter((c) => c.ok === false).length;
  console.log(failed ? `\n${failed} problem${failed === 1 ? "" : "s"} found.` : "\nEverything needed is working.");
  return failed ? 1 : 0;
}
