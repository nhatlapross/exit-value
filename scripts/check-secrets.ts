/**
 * Fails if any secret from .env appears in the client bundle (.next/static), the tracked files,
 * or the git history. Run after `npm run build`: npm run check-secrets
 */
import { execSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const NAMES = ["COINGECKO_API_KEY", "JUPITER_API_KEY", "SOLANA_RPC_URL"];
const secrets = NAMES.map((n) => [n, process.env[n] ?? ""] as const).filter(([n, v]) => v.length > 8 && !(n === "SOLANA_RPC_URL" && !/[?&](api[-_]?key|key)=|\/[0-9a-f-]{20,}/i.test(v)));

let leaks = 0;
const report = (where: string, name: string) => {
  leaks++;
  console.error(`LEAK: ${name} found in ${where}`);
};

function walk(dir: string, cb: (p: string) => void) {
  for (const f of readdirSync(dir)) {
    const p = path.join(dir, f);
    if (statSync(p).isDirectory()) walk(p, cb);
    else cb(p);
  }
}

let files = 0;
try {
  walk(".next/static", (p) => {
    files++;
    const s = readFileSync(p, "utf8");
    for (const [n, v] of secrets) if (s.includes(v)) report(p, n);
  });
} catch {
  console.warn("No .next/static found; run `npm run build` first to check the client bundle.");
}

const tracked = execSync("git ls-files", { encoding: "utf8" }).split("\n").filter(Boolean);
for (const f of tracked) {
  let s: string;
  try {
    s = readFileSync(f, "utf8");
  } catch {
    continue;
  }
  for (const [n, v] of secrets) if (s.includes(v)) report(f, n);
}

const history = execSync("git log -p --all", { encoding: "utf8", maxBuffer: 512 * 1024 * 1024 });
for (const [n, v] of secrets) if (history.includes(v)) report("git history", n);

console.log(`Checked ${secrets.length} secret(s) against ${files} client bundle files, ${tracked.length} tracked files and git history.`);
if (leaks) process.exit(1);
console.log("No secrets found.");
