// dist/helper.mjs — bundled from src/helper.ts by scripts/build.mjs; do not edit.
import { createRequire as __createRequire } from "node:module";
const require = __createRequire(import.meta.url);

// src/ipc.ts
import { chmodSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { createConnection, createServer } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
function runDir() {
  const dir = join(homedir(), ".claude-secrets", "run");
  mkdirSync(dir, { recursive: true, mode: 448 });
  return dir;
}
var sanitizeId = (id) => id.replace(/[^A-Za-z0-9._-]/g, "_");
function socketPath(sessionId) {
  return join(runDir(), `${sanitizeId(sessionId)}.sock`);
}
function queryState(path, timeoutMs = 800) {
  return new Promise((resolve) => {
    let done = false;
    let data = "";
    const finish = (state) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      conn.destroy();
      resolve(state);
    };
    const timer = setTimeout(() => finish(void 0), timeoutMs);
    const conn = createConnection(path);
    conn.on("data", (chunk) => {
      data += chunk.toString("utf8");
    });
    conn.on("end", () => {
      try {
        const parsed = JSON.parse(data);
        finish(parsed.ok ? parsed : void 0);
      } catch {
        finish(void 0);
      }
    });
    conn.on("error", () => finish(void 0));
  });
}
async function discoverState(preferredSessionId) {
  const preferredPath = preferredSessionId ? socketPath(preferredSessionId) : void 0;
  if (preferredPath) {
    const state = await queryState(preferredPath);
    if (state) return state;
  }
  let candidates;
  try {
    const dir = runDir();
    candidates = readdirSync(dir).filter((f) => f.endsWith(".sock")).map((f) => {
      const path = join(dir, f);
      let mtime = 0;
      try {
        mtime = statSync(path).mtimeMs;
      } catch {
      }
      return { path, mtime };
    }).sort((a, b) => b.mtime - a.mtime);
  } catch {
    return void 0;
  }
  for (const candidate of candidates) {
    if (candidate.path === preferredPath) continue;
    const state = await queryState(candidate.path);
    if (state) return state;
    rmSync(candidate.path, { force: true });
  }
  return void 0;
}

// src/helper.ts
var shellQuote = (value) => `'${value.replace(/'/g, "'\\''")}'`;
var command = process.argv[2] ?? "env";
try {
  const state = await discoverState(process.env.CLAUDE_CODE_SESSION_ID);
  if (!state) {
    if (command === "list") console.log("No claude-secrets server running.");
    process.exit(0);
  }
  if (command === "env") {
    for (const secret of state.secrets) {
      if (secret.source !== "captured") continue;
      console.log(`export ${secret.name}=${shellQuote(secret.value)}`);
    }
  } else if (command === "list") {
    if (state.secrets.length === 0) {
      console.log("No secrets held this session.");
    }
    for (const secret of state.secrets) {
      console.log(`${secret.name} \xB7 ${secret.source} \xB7 ${secret.length} chars`);
    }
  }
} catch {
}
process.exit(0);
