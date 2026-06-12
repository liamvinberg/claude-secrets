/**
 * PostToolUse hook: scrub tracked secret values (exact, base64, URL-encoded)
 * from every tool response before it reaches the model, via
 * hookSpecificOutput.updatedToolOutput.
 *
 * Reads the hook payload from stdin, fetches current values from the session
 * socket, and prints a replacement only when something actually matched.
 * Every failure path exits 0 silently: redaction is a backstop, not a gate.
 */
import { discoverState } from "./ipc.js";
import { SecretStore, scrubDeep } from "./secrets.js";

async function readStdin(): Promise<string> {
	let data = "";
	process.stdin.setEncoding("utf8");
	for await (const chunk of process.stdin) {
		data += chunk;
	}
	return data;
}

try {
	const payload = JSON.parse(await readStdin()) as {
		session_id?: string;
		tool_response?: unknown;
	};
	if (payload.tool_response === undefined || payload.tool_response === null) process.exit(0);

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
					updatedToolOutput: scrubbed,
				},
			}),
		);
	}
} catch {
	// Malformed payload or unreachable server: pass the output through untouched.
}
process.exit(0);
