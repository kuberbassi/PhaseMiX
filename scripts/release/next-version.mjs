#!/usr/bin/env node
// Prints the next version (no "v") from the highest existing vX.Y.Z git tag.
// Usage: node scripts/release/next-version.mjs [patch|minor|major]
import { execSync } from "node:child_process";

const bump = (process.argv[2] || "patch").toLowerCase();
if (!["patch", "minor", "major"].includes(bump)) {
  console.error(`Unknown bump "${bump}" (use patch|minor|major)`);
  process.exit(1);
}

let tags = "";
try {
  tags = execSync("git tag -l v*", { encoding: "utf8" });
} catch {
  tags = "";
}

let best = [0, 0, 0];
for (const t of tags.split(/\r?\n/)) {
  const m = /^v(\d+)\.(\d+)\.(\d+)$/.exec(t.trim());
  if (!m) continue;
  const v = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (v[0] > best[0] || (v[0] === best[0] && (v[1] > best[1] || (v[1] === best[1] && v[2] > best[2])))) best = v;
}

let [maj, min, pat] = best;
if (bump === "major") { maj += 1; min = 0; pat = 0; }
else if (bump === "minor") { min += 1; pat = 0; }
else pat += 1;
console.log(`${maj}.${min}.${pat}`);
