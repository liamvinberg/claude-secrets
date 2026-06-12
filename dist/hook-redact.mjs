// dist/hook-redact.mjs — bundled from src/hook-redact.ts by scripts/build.mjs; do not edit.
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

// src/secrets.ts
var MIN_SECRET_LENGTH = 4;
function variantsOf(value) {
  const variants = /* @__PURE__ */ new Set([value]);
  variants.add(Buffer.from(value, "utf8").toString("base64"));
  const uriEncoded = encodeURIComponent(value);
  if (uriEncoded !== value) variants.add(uriEncoded);
  return [...variants];
}
var SecretStore = class {
  records = /* @__PURE__ */ new Map();
  values = /* @__PURE__ */ new Map();
  variants = /* @__PURE__ */ new Map();
  add(name, value, source) {
    this.remove(name);
    const record = { name, source, length: value.length, addedAt: Date.now() };
    this.records.set(name, record);
    this.values.set(name, value);
    for (const variant of variantsOf(value)) {
      if (variant.length >= MIN_SECRET_LENGTH) {
        this.variants.set(variant, name);
      }
    }
    return record;
  }
  remove(name) {
    const value = this.values.get(name);
    if (value === void 0) return false;
    this.records.delete(name);
    this.values.delete(name);
    for (const variant of variantsOf(value)) {
      if (this.variants.get(variant) === name) {
        this.variants.delete(variant);
      }
    }
    return true;
  }
  record(name) {
    return this.records.get(name);
  }
  value(name) {
    return this.values.get(name);
  }
  list() {
    return [...this.records.values()].sort((a, b) => a.name.localeCompare(b.name));
  }
  names() {
    return this.list().map((r) => r.name);
  }
  isEmpty() {
    return this.records.size === 0;
  }
  /** Replace every tracked value (and encoded variant) with [REDACTED:NAME]. Longest variants first so containing strings win. */
  scrub(text) {
    if (!text || this.variants.size === 0) return text;
    let result = text;
    const ordered = [...this.variants.entries()].sort((a, b) => b[0].length - a[0].length);
    for (const [variant, name] of ordered) {
      if (result.includes(variant)) {
        result = result.split(variant).join(`[REDACTED:${name}]`);
      }
    }
    return result;
  }
};
function scrubDeep(store, input, seen = /* @__PURE__ */ new WeakSet()) {
  if (typeof input === "string") return store.scrub(input);
  if (Array.isArray(input)) {
    if (seen.has(input)) return input;
    seen.add(input);
    return input.map((item) => scrubDeep(store, item, seen));
  }
  if (input !== null && typeof input === "object") {
    const proto = Object.getPrototypeOf(input);
    if (proto !== Object.prototype && proto !== null) return input;
    if (seen.has(input)) return input;
    seen.add(input);
    const out = {};
    for (const [key, value] of Object.entries(input)) {
      out[key] = scrubDeep(store, value, seen);
    }
    return out;
  }
  return input;
}

// src/hook-redact.ts
async function readStdin() {
  let data = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) {
    data += chunk;
  }
  return data;
}
try {
  const payload = JSON.parse(await readStdin());
  if (payload.tool_response === void 0 || payload.tool_response === null) process.exit(0);
  const state = await discoverState(process.env.CLAUDE_CODE_SESSION_ID ?? payload.session_id);
  if (!state || state.secrets.length === 0) process.exit(0);
  const store = new SecretStore();
  for (const secret of state.secrets) {
    store.add(secret.name, secret.value, secret.source);
  }
  const scrubbed = scrubDeep(store, payload.tool_response);
  if (JSON.stringify(scrubbed) !== JSON.stringify(payload.tool_response)) {
    process.stdout.write(
      JSON.stringify({
        hookSpecificOutput: {
          hookEventName: "PostToolUse",
          updatedToolOutput: scrubbed
        }
      })
    );
  }
} catch {
}
process.exit(0);
