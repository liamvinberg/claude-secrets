/**
 * Session-scoped IPC: the MCP server holds secret values in memory and serves
 * them over a unix domain socket to the delivery helper (helper.ts) and the
 * redaction hook (hook-redact.ts). Zero secret bytes touch disk; the socket
 * disappears with the server process.
 *
 * One-shot protocol: connecting IS the request; the server answers with its
 * full state as one JSON line and closes the connection.
 */
import { chmodSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { createConnection, createServer, type Server } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import type { SecretSource } from "./secrets.js";

export interface WireSecret {
	name: string;
	source: SecretSource;
	length: number;
	value: string;
}

export interface SecretsState {
	ok: true;
	sessionId: string;
	secrets: WireSecret[];
}

export function runDir(): string {
	const dir = join(homedir(), ".claude-secrets", "run");
	mkdirSync(dir, { recursive: true, mode: 0o700 });
	return dir;
}

const sanitizeId = (id: string) => id.replace(/[^A-Za-z0-9._-]/g, "_");

export function socketPath(sessionId: string): string {
	return join(runDir(), `${sanitizeId(sessionId)}.sock`);
}

export function startIpcServer(sessionId: string, dump: () => WireSecret[]): { server: Server; path: string } {
	const path = socketPath(sessionId);
	rmSync(path, { force: true });
	const server = createServer((conn) => {
		conn.on("error", () => {});
		const state: SecretsState = { ok: true, sessionId, secrets: dump() };
		conn.end(`${JSON.stringify(state)}\n`);
	});
	server.on("error", (err) => {
		// stderr is safe for stdio MCP servers; Claude Code surfaces it in MCP logs.
		// Tools keep working without the socket — delivery and redaction degrade.
		console.error(`claude-secrets: session socket unavailable (${err.message}); $NAME delivery and redaction are off`);
	});
	server.listen(path, () => {
		try {
			chmodSync(path, 0o600);
		} catch {
			// runDir is already 0700; socket chmod is belt-and-suspenders.
		}
	});
	return { server, path };
}

export function queryState(path: string, timeoutMs = 800): Promise<SecretsState | undefined> {
	return new Promise((resolve) => {
		let done = false;
		let data = "";
		const finish = (state: SecretsState | undefined) => {
			if (done) return;
			done = true;
			clearTimeout(timer);
			conn.destroy();
			resolve(state);
		};
		const timer = setTimeout(() => finish(undefined), timeoutMs);
		const conn = createConnection(path);
		conn.on("data", (chunk) => {
			data += chunk.toString("utf8");
		});
		conn.on("end", () => {
			try {
				const parsed = JSON.parse(data) as SecretsState;
				finish(parsed.ok ? parsed : undefined);
			} catch {
				finish(undefined);
			}
		});
		conn.on("error", () => finish(undefined));
	});
}

/**
 * Find the live server for this session: exact session-id match first, then
 * any live socket, newest first (covers the session id changing on /clear
 * while the MCP server keeps the id it was spawned with). Dead socket files
 * are swept on the way.
 */
export async function discoverState(preferredSessionId?: string): Promise<SecretsState | undefined> {
	const preferredPath = preferredSessionId ? socketPath(preferredSessionId) : undefined;
	if (preferredPath) {
		const state = await queryState(preferredPath);
		if (state) return state;
	}
	let candidates: { path: string; mtime: number }[];
	try {
		const dir = runDir();
		candidates = readdirSync(dir)
			.filter((f) => f.endsWith(".sock"))
			.map((f) => {
				const path = join(dir, f);
				let mtime = 0;
				try {
					mtime = statSync(path).mtimeMs;
				} catch {}
				return { path, mtime };
			})
			.sort((a, b) => b.mtime - a.mtime);
	} catch {
		return undefined;
	}
	for (const candidate of candidates) {
		if (candidate.path === preferredPath) continue;
		const state = await queryState(candidate.path);
		if (state) return state;
		rmSync(candidate.path, { force: true });
	}
	return undefined;
}
