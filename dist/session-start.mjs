// dist/session-start.mjs — bundled from src/session-start.ts by scripts/build.mjs; do not edit.
import { createRequire as __createRequire } from "node:module";
const require = __createRequire(import.meta.url);

// src/session-start.ts
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
var MARKER = "# claude-secrets delivery (managed; do not edit this block)";
try {
  const envFile = process.env.CLAUDE_ENV_FILE;
  if (envFile) {
    const helperPath = join(dirname(fileURLToPath(import.meta.url)), "helper.mjs");
    const quotedPath = `'${helperPath.replace(/'/g, "'\\''")}'`;
    const line = `eval "$(node ${quotedPath} env 2>/dev/null || true)"`;
    const existing = existsSync(envFile) ? readFileSync(envFile, "utf8") : "";
    if (!existing.includes(MARKER)) {
      appendFileSync(envFile, `
${MARKER}
${line}
`);
    }
  }
} catch {
}
process.exit(0);
