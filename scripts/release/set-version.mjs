#!/usr/bin/env node
// Stamps a version into every version file of the project.
// Usage: node scripts/release/set-version.mjs <X.Y.Z>
import { readFileSync, writeFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const version = (process.argv[2] || "").replace(/^v/, "");
if (!/^\d+\.\d+\.\d+$/.test(version)) {
  console.error("Usage: set-version.mjs <X.Y.Z>");
  process.exit(1);
}
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const p = (...a) => resolve(root, ...a);

function edit(file, fn) {
  const raw = readFileSync(file, "utf8");
  const out = fn(raw);
  if (out === raw) console.log(`unchanged  ${file}`);
  else { writeFileSync(file, out); console.log(`stamped    ${file}`); }
}
const jsonVersion = (raw) => raw.replace(/("version"\s*:\s*")[^"]+(")/, `$1${version}$2`);

// frontend/package.json (+ lockfile root entries)
edit(p("frontend", "package.json"), jsonVersion);
edit(p("frontend", "package-lock.json"), (raw) => {
  const j = JSON.parse(raw);
  j.version = version;
  if (j.packages && j.packages[""]) j.packages[""].version = version;
  return JSON.stringify(j, null, 2) + (raw.endsWith("\n") ? "\n" : "");
});
// tauri.conf.json
edit(p("src-tauri", "tauri.conf.json"), jsonVersion);
// Cargo.toml: first `version =` inside [package]
edit(p("src-tauri", "Cargo.toml"), (raw) =>
  raw.replace(/(\[package\][^\[]*?\nversion\s*=\s*")[^"]+(")/, `$1${version}$2`));
// Cargo.lock: the phasemix package entry
edit(p("src-tauri", "Cargo.lock"), (raw) =>
  raw.replace(/(name = "phasemix"\r?\nversion = ")[^"]+(")/, `$1${version}$2`));
