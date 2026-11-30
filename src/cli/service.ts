import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DASHBOARD_PORT, orbitHome } from "../paths";
import { findProjectRoot } from "./installer";

// Two macOS login items: launchd starts each at login and restarts it if it exits.
export const SERVICES = [
  { label: "com.localorbit.mcp", args: (root: string) => [join(root, "dist", "mcp", "server.js"), "--http"] },
  {
    label: "com.localorbit.dashboard",
    args: (root: string) => [join(root, "node_modules", "next", "dist", "bin", "next"), "start", "-H", "127.0.0.1", "-p", String(DASHBOARD_PORT)],
  },
];

export const plistPath = (home: string, label: string) => join(home, "Library", "LaunchAgents", `${label}.plist`);

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function plist(label: string, programArgs: string[], cwd: string, logDir: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${xml(label)}</string>
  <key>ProgramArguments</key>
  <array>
${programArgs.map((a) => `    <string>${xml(a)}</string>`).join("\n")}
  </array>
  <key>WorkingDirectory</key><string>${xml(cwd)}</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>${xml(join(logDir, `${label}.log`))}</string>
  <key>StandardErrorPath</key><string>${xml(join(logDir, `${label}.log`))}</string>
</dict>
</plist>
`;
}

/** Writes both plists and returns their paths. Node is recorded by absolute path, as init does for the clients. */
export function writeServices(home: string, root: string, node = process.execPath): string[] {
  const logDir = join(orbitHome(), "logs");
  mkdirSync(logDir, { recursive: true });
  mkdirSync(join(home, "Library", "LaunchAgents"), { recursive: true });
  return SERVICES.map((s) => {
    const path = plistPath(home, s.label);
    writeFileSync(path, plist(s.label, [node, ...s.args(root)], root, logDir));
    return path;
  });
}

/** "running", "crashing" (registered with launchd but not up), or "off" (not registered). */
export function serviceState(label: string): "running" | "crashing" | "off" {
  try {
    const out = execFileSync("launchctl", ["print", `gui/${process.getuid?.()}/${label}`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    return /^\s*state = running$/m.test(out) ? "running" : "crashing";
  } catch {
    return "off";
  }
}

const domain = () => `gui/${process.getuid?.()}`;
function bootout(label: string): void {
  try {
    execFileSync("launchctl", ["bootout", `${domain()}/${label}`], { stdio: "ignore" });
  } catch {
    // Not loaded, which is fine.
  }
}

export function service(action: string | undefined, home = homedir()): number {
  if (process.platform !== "darwin") {
    console.log("The background service is macOS only for now. Run `npm run start` to start the servers.");
    return 0;
  }
  const root = findProjectRoot();
  if (action === "install") {
    if (!existsSync(join(root, "dist", "mcp", "server.js")) || !existsSync(join(root, ".next", "BUILD_ID"))) {
      console.error("Build first: npm run build");
      return 1;
    }
    for (const [i, path] of writeServices(home, root).entries()) {
      bootout(SERVICES[i]!.label);
      execFileSync("launchctl", ["bootstrap", domain(), path]);
      console.log(`  + ${SERVICES[i]!.label}`);
    }
    console.log(`\nLocal Orbit now starts at login. Logs: ${join(orbitHome(), "logs")}`);
    return 0;
  }
  if (action === "uninstall") {
    for (const s of SERVICES) {
      bootout(s.label);
      rmSync(plistPath(home, s.label), { force: true });
      console.log(`  - ${s.label}`);
    }
    return 0;
  }
  if (action === "status") {
    for (const s of SERVICES) console.log(`  ${serviceState(s.label).padEnd(8)}  ${s.label}`);
    return 0;
  }
  console.error("Usage: orbit-cli service <install|uninstall|status>");
  return 1;
}
