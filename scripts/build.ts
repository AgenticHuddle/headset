// Compiles the headset into standalone executables (no bun needed at runtime) and writes SHA256SUMS.
// Usage: bun scripts/build.ts [target ...]   (default: every target below; output in dist/)
import { $ } from "bun";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";

const TARGETS: Record<string, string> = {
  "bun-linux-x64": "headset-linux-x64",
  "bun-linux-arm64": "headset-linux-arm64",
  "bun-darwin-x64": "headset-darwin-x64",
  "bun-darwin-arm64": "headset-darwin-arm64",
  "bun-windows-x64": "headset-windows-x64.exe",
};

const requested = process.argv.slice(2);
const targets = requested.length > 0 ? requested : Object.keys(TARGETS);
mkdirSync("dist", { recursive: true });

const sums: string[] = [];
for (const target of targets) {
  const name = TARGETS[target];
  if (!name) throw new Error(`Unknown target ${target}. Known: ${Object.keys(TARGETS).join(", ")}`);
  const outfile = `dist/${name}`;
  await $`bun build src/index.ts --compile --minify --target=${target} --outfile ${outfile}`.quiet();
  const hash = createHash("sha256").update(readFileSync(outfile)).digest("hex");
  sums.push(`${hash}  ${name}`);
  console.log(`built ${outfile}`);
}
writeFileSync("dist/SHA256SUMS", `${sums.join("\n")}\n`);
