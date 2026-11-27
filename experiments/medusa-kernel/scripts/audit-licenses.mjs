import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const lock = JSON.parse(readFileSync(new URL("../package-lock.json", import.meta.url), "utf8"));
const entries = Object.entries(lock.packages || {}).filter(([key]) => key.includes("node_modules/"));
const counts = {};
const manual = [];
const forbidden = [];
for (const [location, pkg] of entries) {
  const name = location.split("node_modules/").pop();
  const license = pkg.license || "UNDECLARED";
  counts[license] = (counts[license] || 0) + 1;
  if (/\b(?:AGPL|GPL|SSPL|BUSL)\b/i.test(license)) {
    forbidden.push({ name, version: pkg.version, license });
  }
  if (license === "UNDECLARED" || license === "SEE LICENSE IN LICENSE") {
    const root = join(process.cwd(), location);
    const candidates = ["LICENSE", "LICENSE.md", "LICENSE.txt", "COPYING"];
    const evidence = candidates.find((filename) => existsSync(join(root, filename)));
    let note = "No installed license text found";
    if (evidence) {
      const text = readFileSync(join(root, evidence), "utf8");
      note = /Enterprise Edition materials|proprietary|commercial agreement/i.test(text)
        ? "MIXED CORE/PROPRIETARY MATERIALS; require path-by-path review"
        : /MIT License/i.test(text)
          ? "MIT text present; metadata still requires manual verification"
          : "License file exists but classification is not automatic";
    }
    manual.push({ name, version: pkg.version, declaration: license, file: evidence || null, note });
  }
}
console.log("[license-audit] locked package count:", entries.length);
console.log("[license-audit] metadata classes:", JSON.stringify(counts));
console.log("[license-audit] manual review:", JSON.stringify(manual, null, 2));
console.log("[license-audit] restricted/copyleft detected:", JSON.stringify(forbidden));
console.log("[license-audit] RESULT: inventory only; NOT commercial or source-file clearance.");
if (forbidden.length) process.exitCode = 2;
