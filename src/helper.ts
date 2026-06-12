/**
 * Delivery helper, invoked per Bash command by the eval line that
 * session-start.ts plants in CLAUDE_ENV_FILE:
 *
 *   eval "$(node '<plugin>/dist/helper.mjs' env 2>/dev/null || true)"
 *
 * `env` prints `export NAME='value'` for every captured secret (its stdout is
 * eval'd by the Bash tool shell, so values never enter the model context or
 * touch disk). Inherited secrets are skipped: they already reach Bash through
 * normal environment inheritance. `list` prints names/sources/lengths only.
 * Any failure exits 0 with no output so a missing server never breaks Bash.
 */
import { discoverState } from "./ipc.js";

const shellQuote = (value: string) => `'${value.replace(/'/g, "'\\''")}'`;

const command = process.argv[2] ?? "env";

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
			console.log(`${secret.name} · ${secret.source} · ${secret.length} chars`);
		}
	}
} catch {
	// Silent: delivery is best-effort, never break the user's shell.
}
process.exit(0);
