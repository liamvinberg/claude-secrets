/**
 * claude-secrets MCP server: request_secret / secrets_list / secrets_clear.
 *
 * Spawned by Claude Code via the plugin's .mcp.json and lives for one session.
 * Captured values stay in this process's memory and are served over the
 * session socket (ipc.ts) to the delivery helper and the redaction hook;
 * the model only ever sees names, sources, and lengths.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { rmSync } from "node:fs";
import { z } from "zod";
import { startIpcServer, type WireSecret } from "./ipc.js";
import { SecretStore, SHORT_SECRET_LENGTH, validateName, validateValue } from "./secrets.js";

const store = new SecretStore();
const sessionId = process.env.CLAUDE_CODE_SESSION_ID ?? `pid-${process.pid}`;

const dump = (): WireSecret[] =>
	store.list().map((r) => ({ name: r.name, source: r.source, length: r.length, value: store.value(r.name) ?? "" }));

const ipc = startIpcServer(sessionId, dump);

// Injected into the system prompt of every session (the MCP `instructions`
// field) — the equivalent of pi-secrets' promptGuidelines.
const INSTRUCTIONS = [
	"When a task needs an API key, token, password, or any credential only the user can provide, call request_secret.",
	"Never ask the user to paste a secret into the chat.",
	"After request_secret succeeds, use the secret strictly by reference via its environment variable in Bash (e.g. $STRIPE_API_KEY); never print, echo, or log its value.",
	"Any output containing a tracked value is redacted to [REDACTED:NAME] before you see it.",
].join(" ");

const mcp = new McpServer({ name: "claude-secrets", version: "0.1.0" }, { instructions: INSTRUCTIONS });

const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });

const usageText = (name: string, length: number, how: string) =>
	[
		`Secret ${name} ${how} (${length} chars). It is available as $${name} in Bash commands.`,
		`- Use it only by reference, e.g. curl -H "Authorization: Bearer $${name}"`,
		`- To place it in a file: echo "${name}=$${name}" >> .env`,
		`- Never print, echo, or log the value; any output containing it is redacted to [REDACTED:${name}] before you see it.`,
	].join("\n");

const declinedError = (name: string) =>
	new Error(`User declined to provide ${name}. Do not request it again unless the user asks you to.`);

const canElicit = () => Boolean(mcp.server.getClientCapabilities()?.elicitation);

mcp.registerTool(
	"request_secret",
	{
		title: "Request Secret",
		description:
			"Ask the user for a secret (API key, token, password) via a local input dialog. " +
			"The value never enters the conversation: it becomes available as an environment variable in subsequent Bash commands, " +
			"and the tool result only reports the name and length. " +
			"Use this when a task needs a credential only the user can provide; never ask the user to paste secrets into the chat.",
		inputSchema: {
			name: z.string().describe("UPPER_SNAKE_CASE environment variable name for the secret, e.g. STRIPE_API_KEY"),
			reason: z.string().describe("One sentence shown to the user: what the secret is and why it is needed"),
		},
	},
	async ({ name: rawName, reason }) => {
		const name = rawName.trim();
		const invalid = validateName(name);
		if (invalid) throw new Error(invalid);

		// Already tracked this session → silent reuse.
		const existing = store.record(name);
		if (existing) {
			return text(usageText(name, existing.length, "is already available"));
		}

		// Present in the environment Claude Code was launched with → confirm
		// interactively; reuse silently when no dialog is available (the model
		// could already read the environment there; tracking it at least brings
		// the value under redaction).
		const inherited = process.env[name];
		if (inherited) {
			if (canElicit()) {
				const result = await mcp.server.elicitInput({
					message: `The agent wants ${name} from your shell environment.\nReason: ${reason}\nAllowing also enables redaction of its value in tool output.`,
					requestedSchema: {
						type: "object",
						properties: {
							share: {
								type: "boolean",
								title: `Share $${name} with the agent?`,
								description: "The value itself stays out of the model's context either way.",
							},
						},
						required: ["share"],
					},
				});
				if (result.action !== "accept" || result.content?.["share"] !== true) throw declinedError(name);
			}
			store.add(name, inherited, "inherited");
			return text(usageText(name, inherited.length, "reused from your environment"));
		}

		// Capture via elicitation dialog.
		if (!canElicit()) {
			throw new Error(
				`No interactive dialog available to capture ${name} (this client does not support elicitation). ` +
					`Ask the user to export ${name} before launching Claude Code, or to run interactively.`,
			);
		}

		const result = await mcp.server.elicitInput({
			message: `The agent requests secret ${name}.\nReason: ${reason}\nThe value goes to the plugin's local process, not into the conversation; the agent only learns the name and length.`,
			requestedSchema: {
				type: "object",
				properties: {
					value: {
						type: "string",
						title: `Value for ${name}`,
						description: "Paste the secret (single line). Heads-up: the input field is not masked on screen.",
					},
				},
				required: ["value"],
			},
		});
		if (result.action !== "accept" || typeof result.content?.["value"] !== "string") throw declinedError(name);

		const value = result.content["value"].trim();
		const badValue = validateValue(name, value);
		if (badValue) throw new Error(badValue);

		store.add(name, value, "captured");
		const warning =
			value.length < SHORT_SECRET_LENGTH
				? `\nNote for the user: ${name} is only ${value.length} chars; redaction may over-match short strings.`
				: "";
		return text(usageText(name, value.length, "captured") + warning);
	},
);

mcp.registerTool(
	"secrets_list",
	{
		title: "List Secrets",
		description:
			"List the secrets currently held by claude-secrets for this session: name, source, and length only — never values.",
		inputSchema: {},
	},
	async () => {
		const records = store.list();
		if (records.length === 0) return text("No secrets held this session.");
		return text(records.map((r) => `${r.name} · ${r.source} · ${r.length} chars`).join("\n"));
	},
);

mcp.registerTool(
	"secrets_clear",
	{
		title: "Clear Secrets",
		description:
			'Clear a secret by name, or "ALL" to clear everything. Clearing a captured secret removes it from Bash delivery and stops redaction; clearing an inherited one only stops tracking/redaction.',
		inputSchema: {
			name: z.string().describe('Secret name to clear, or "ALL"'),
		},
	},
	async ({ name }) => {
		const target = name.trim().toUpperCase();
		if (target === "ALL") {
			const count = store.list().length;
			for (const record of store.list()) store.remove(record.name);
			return text(count ? `Cleared ${count} secret(s).` : "No secrets held.");
		}
		const record = store.record(target);
		if (!record) return text(`No secret named ${target}.`);
		store.remove(target);
		return text(
			record.source === "captured"
				? `${target} cleared; $${target} disappears from subsequent Bash commands.`
				: `${target} is no longer tracked; the environment variable itself is untouched.`,
		);
	},
);

let exiting = false;
const shutdown = () => {
	if (exiting) return;
	exiting = true;
	try {
		ipc.server.close();
	} catch {}
	rmSync(ipc.path, { force: true });
	process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
process.stdin.on("close", shutdown);
process.on("exit", () => {
	rmSync(ipc.path, { force: true });
});

await mcp.connect(new StdioServerTransport());
