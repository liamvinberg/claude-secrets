/**
 * End-to-end protocol test: drives the bundled server (dist/server.mjs) over
 * stdio exactly like Claude Code does — MCP initialize with the elicitation
 * capability, tools/call, answering elicitation/create requests — and runs the
 * bundled helper/hooks against it. Requires `npm run build` first (the e2e
 * script does this via `npm run verify`; CI builds before this step).
 */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(fileURLToPath(import.meta.url), "..", "..");
const SECRET = "sk_test_supersecret_12345";
const SESSION = `e2e-${process.pid}`;
const INHERITED_VALUE = "inherited_value_9876";

let home: string;
let server: ChildProcessWithoutNullStreams;
let initResult: any;
let stderr = "";
let buffer = "";
let nextId = 1;
const pending = new Map<number, (msg: { result?: unknown; error?: unknown }) => void>();
let onElicit: (params: { message: string }) => { action: string; content?: Record<string, unknown> } = () => ({
	action: "decline",
});

const childEnv = () => ({ ...process.env, HOME: home, CLAUDE_CODE_SESSION_ID: SESSION });

function send(msg: unknown) {
	server.stdin.write(`${JSON.stringify(msg)}\n`);
}

function request(method: string, params?: unknown): Promise<any> {
	const id = nextId++;
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error(`timeout waiting for ${method}; server stderr: ${stderr}`)), 8000);
		pending.set(id, (msg) => {
			clearTimeout(timer);
			if (msg.error) reject(new Error(JSON.stringify(msg.error)));
			else resolve(msg.result);
		});
		send({ jsonrpc: "2.0", id, method, params });
	});
}

function handleLine(line: string) {
	if (!line.trim()) return;
	const msg = JSON.parse(line);
	if (msg.id !== undefined && (msg.result !== undefined || msg.error !== undefined)) {
		const handler = pending.get(msg.id);
		pending.delete(msg.id);
		handler?.(msg);
	} else if (msg.method === "elicitation/create") {
		send({ jsonrpc: "2.0", id: msg.id, result: onElicit(msg.params) });
	}
}

const callTool = (name: string, args: Record<string, unknown>) =>
	request("tools/call", { name, arguments: args });

const toolText = (result: any): string => result.content?.[0]?.text ?? "";

beforeAll(async () => {
	// Not os.tmpdir(): macOS puts it under /var/folders/<long>, which pushes the
	// socket past the 104-char sun_path limit. /tmp keeps paths short.
	home = mkdtempSync("/tmp/cse2e-");
	server = spawn("node", [join(ROOT, "dist", "server.mjs")], {
		env: { ...childEnv(), E2E_INHERITED: INHERITED_VALUE },
		stdio: ["pipe", "pipe", "pipe"],
	}) as ChildProcessWithoutNullStreams;
	server.stderr.on("data", (chunk) => {
		stderr += chunk.toString("utf8");
	});
	server.stdout.on("data", (chunk) => {
		buffer += chunk.toString("utf8");
		let newline = buffer.indexOf("\n");
		while (newline !== -1) {
			const line = buffer.slice(0, newline);
			buffer = buffer.slice(newline + 1);
			handleLine(line);
			newline = buffer.indexOf("\n");
		}
	});
	initResult = await request("initialize", {
		protocolVersion: "2025-06-18",
		capabilities: { elicitation: {} },
		clientInfo: { name: "e2e-client", version: "0.0.0" },
	});
	send({ jsonrpc: "2.0", method: "notifications/initialized" });
});

afterAll(() => {
	if (server && server.exitCode === null) server.kill("SIGKILL");
	rmSync(home, { recursive: true, force: true });
});

test("server advertises usage instructions for the system prompt", () => {
	expect(initResult.instructions).toContain("request_secret");
	expect(initResult.instructions).toContain("Never ask the user to paste a secret into the chat");
});

test("captures a secret via elicitation; model sees name and length, never the value", async () => {
	let sawMessage = "";
	onElicit = (params) => {
		sawMessage = params.message;
		return { action: "accept", content: { value: SECRET } };
	};
	const result = await callTool("request_secret", { name: "E2E_TOKEN", reason: "e2e capture test" });
	expect(result.isError).toBeFalsy();
	expect(sawMessage).toContain("E2E_TOKEN");
	expect(sawMessage).toContain("e2e capture test");
	const text = toolText(result);
	expect(text).toContain(`Secret E2E_TOKEN captured (${SECRET.length} chars)`);
	expect(text).toContain("$E2E_TOKEN");
	expect(text).not.toContain(SECRET);
});

test("second request reuses silently without prompting", async () => {
	let prompted = false;
	onElicit = () => {
		prompted = true;
		return { action: "decline" };
	};
	const result = await callTool("request_secret", { name: "E2E_TOKEN", reason: "again" });
	expect(prompted).toBe(false);
	expect(toolText(result)).toContain("already available");
});

test("inherited env var requires confirmation and is then tracked", async () => {
	onElicit = () => ({ action: "accept", content: { share: true } });
	const result = await callTool("request_secret", { name: "E2E_INHERITED", reason: "inherited test" });
	expect(toolText(result)).toContain("reused from your environment");
	expect(toolText(result)).toContain(`${INHERITED_VALUE.length} chars`);
});

test("declined capture surfaces a do-not-re-ask error", async () => {
	onElicit = () => ({ action: "decline" });
	const result = await callTool("request_secret", { name: "E2E_DECLINED", reason: "decline test" });
	expect(result.isError).toBe(true);
	expect(toolText(result)).toContain("declined");
	expect(toolText(result)).toContain("Do not request it again");
});

test("delivery helper exports captured secrets only", () => {
	const run = spawnSync("node", [join(ROOT, "dist", "helper.mjs"), "env"], { env: childEnv(), encoding: "utf8" });
	expect(run.status).toBe(0);
	expect(run.stdout).toContain(`export E2E_TOKEN='${SECRET}'`);
	// Inherited values reach Bash via normal env inheritance; the helper must not re-export them.
	expect(run.stdout).not.toContain("E2E_INHERITED");
});

test("session-start plants an idempotent eval line that actually delivers in bash", () => {
	const envFile = join(home, "claude-env.sh");
	const env = { ...childEnv(), CLAUDE_ENV_FILE: envFile };
	const first = spawnSync("node", [join(ROOT, "dist", "session-start.mjs")], { env, encoding: "utf8" });
	expect(first.status).toBe(0);
	expect(first.stdout).toBe(""); // SessionStart stdout becomes model context; must stay silent
	const planted = readFileSync(envFile, "utf8");
	expect(planted).toContain("claude-secrets delivery");
	spawnSync("node", [join(ROOT, "dist", "session-start.mjs")], { env, encoding: "utf8" });
	expect(readFileSync(envFile, "utf8")).toBe(planted);

	// Source it the way Claude Code does before each Bash command.
	const bash = spawnSync("bash", ["-c", `source '${envFile}' && printf '%s' "$E2E_TOKEN"`], {
		env: childEnv(),
		encoding: "utf8",
	});
	expect(bash.stdout).toBe(SECRET);
});

test("redaction hook rewrites tool output containing the value or its variants", () => {
	const base64 = Buffer.from(SECRET, "utf8").toString("base64");
	const payload = {
		session_id: SESSION,
		hook_event_name: "PostToolUse",
		tool_name: "Bash",
		tool_response: { type: "text", text: `plain ${SECRET} and encoded ${base64} end` },
	};
	const run = spawnSync("node", [join(ROOT, "dist", "hook-redact.mjs")], {
		env: childEnv(),
		input: JSON.stringify(payload),
		encoding: "utf8",
	});
	expect(run.status).toBe(0);
	const out = JSON.parse(run.stdout);
	expect(out.hookSpecificOutput.hookEventName).toBe("PostToolUse");
	expect(out.hookSpecificOutput.updatedToolOutput.text).toBe(
		"plain [REDACTED:E2E_TOKEN] and encoded [REDACTED:E2E_TOKEN] end",
	);
});

test("redaction hook stays silent when nothing matches", () => {
	const payload = {
		session_id: SESSION,
		hook_event_name: "PostToolUse",
		tool_name: "Bash",
		tool_response: { type: "text", text: "nothing sensitive here" },
	};
	const run = spawnSync("node", [join(ROOT, "dist", "hook-redact.mjs")], {
		env: childEnv(),
		input: JSON.stringify(payload),
		encoding: "utf8",
	});
	expect(run.status).toBe(0);
	expect(run.stdout).toBe("");
});

test("secrets_list shows names and sources, secrets_clear ALL empties delivery", async () => {
	const list = await callTool("secrets_list", {});
	expect(toolText(list)).toContain(`E2E_TOKEN · captured · ${SECRET.length} chars`);
	expect(toolText(list)).toContain("E2E_INHERITED · inherited");

	const cleared = await callTool("secrets_clear", { name: "all" });
	expect(toolText(cleared)).toContain("Cleared 2 secret(s)");

	const helper = spawnSync("node", [join(ROOT, "dist", "helper.mjs"), "env"], { env: childEnv(), encoding: "utf8" });
	expect(helper.stdout.trim()).toBe("");
});

test("server removes its socket on SIGTERM", async () => {
	const sock = join(home, ".claude-secrets", "run", `${SESSION}.sock`);
	expect(existsSync(sock)).toBe(true);
	server.kill("SIGTERM");
	const deadline = Date.now() + 3000;
	while (existsSync(sock) && Date.now() < deadline) {
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
	expect(existsSync(sock)).toBe(false);
});
