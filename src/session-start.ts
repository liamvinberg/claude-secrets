/**
 * SessionStart hook: plant the delivery line in CLAUDE_ENV_FILE.
 *
 * Claude Code sources CLAUDE_ENV_FILE before every Bash tool command; the
 * eval line below materializes captured secrets as environment variables by
 * asking the session's claude-secrets server at that moment. The file itself
 * only ever contains this static line — never values.
 *
 * SessionStart stdout is added to the model's context, so this hook prints
 * nothing, ever.
 */
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const MARKER = "# claude-secrets delivery (managed; do not edit this block)";

try {
	const envFile = process.env.CLAUDE_ENV_FILE;
	if (envFile) {
		const helperPath = join(dirname(fileURLToPath(import.meta.url)), "helper.mjs");
		const quotedPath = `'${helperPath.replace(/'/g, "'\\''")}'`;
		const line = `eval "$(node ${quotedPath} env 2>/dev/null || true)"`;
		const existing = existsSync(envFile) ? readFileSync(envFile, "utf8") : "";
		if (!existing.includes(MARKER)) {
			appendFileSync(envFile, `\n${MARKER}\n${line}\n`);
		}
	}
} catch {
	// Delivery degrades to "request_secret still works, $NAME doesn't" — never block session start.
}
process.exit(0);
