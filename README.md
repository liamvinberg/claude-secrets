# claude-secrets

[![CI](https://github.com/liamvinberg/claude-secrets/actions/workflows/ci.yml/badge.svg)](https://github.com/liamvinberg/claude-secrets/actions/workflows/ci.yml)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

A [Claude Code](https://code.claude.com) plugin for handing secrets to the agent without them ever entering the model's context window. The Claude Code sibling of [pi-secrets](https://github.com/liamvinberg/pi-secrets).

When a task needs an API key, token, or password, the model calls the `request_secret` tool. You get a **local dialog** in Claude Code, paste the value, and the model only learns the secret's *name* and *length*. The value becomes an environment variable available to every subsequent Bash command, and a redaction layer scrubs the value from tool output as a backstop.

## Install

```bash
claude plugin marketplace add liamvinberg/claude-secrets
claude plugin install claude-secrets@claude-secrets
```

Or try it for one session from a checkout: `claude --plugin-dir path/to/claude-secrets`

Requires `node` on PATH and Claude Code ≥ 2.1.121 (elicitation dialogs and PostToolUse output rewriting).

## How it works

1. **Capture**: `request_secret({ name, reason })` pops an elicitation dialog. The value goes straight to the plugin's local MCP server process; nothing is written to disk, chat, or transcripts. The input field is *not* masked on screen — a deliberate trade, see [ADR-0001](docs/adr/0001-form-elicitation-over-url-mode.md).
2. **Delivery**: a SessionStart hook plants one eval line in `CLAUDE_ENV_FILE`, which Claude Code sources before every Bash command. The line pulls captured values from the server's memory over a session socket, so `$NAME` works in every subsequent command. Need it in a file? The model runs `echo "NAME=$NAME" >> .env`, still without seeing the value.
3. **Redaction**: a PostToolUse hook scrubs every tool result before it reaches the model: the exact value plus its base64 and URL-encoded variants are replaced with `[REDACTED:NAME]`. If the model runs `echo $NAME`, it sees the redaction marker, not the secret.
4. **Subagents**: subagents share the session's MCP server, hooks, and env file, so delivery and redaction follow them for free (no seeding step as in pi-secrets).

### Reuse rules

| Situation | Behavior |
|---|---|
| Name already captured this session | Silent reuse; the model is told it's available |
| Name in the environment Claude Code started with | Confirm dialog; allowing also registers the value for redaction |
| Name in environment, client without elicitation (e.g. `claude -p`) | Silent reuse + redaction (the model could read the env there anyway) |
| Nothing anywhere, client without elicitation | Tool errors with guidance to export the variable or run interactively |
| You decline or cancel the dialog | Tool errors telling the model not to re-ask |

### Lifetime

Secrets live for the **session's MCP server lifetime**: they vanish when Claude Code exits and nothing persists to disk. After a restart the model simply asks again.

## Commands

- `/secrets`: list held secrets (name · source · length)
- `/secrets clear <NAME|all>`: clearing a *captured* secret also stops env delivery; clearing an *inherited* one only stops tracking/redaction

## Security model (read this)

This is **cooperative, not adversarial** ([ADR-0002](docs/adr/0002-cooperative-security-model.md)) — it protects against *accidental* disclosure, not a malicious model that can run Bash. Known gaps, accepted by design:

- The capture dialog is unmasked on screen, and the MCP spec advises against form-mode elicitation for secrets; we deviate deliberately ([ADR-0001](docs/adr/0001-form-elicitation-over-url-mode.md)). A URL-mode (browser, masked, autofill-friendly) capture path is the planned escape hatch.
- Output of user-typed `!` commands bypasses Claude Code hooks and is not redacted (pi-secrets covers this; Claude Code has no hook point for it).
- Whether Claude Code persists pre-redaction tool output in transcript files is unverified; treat transcripts as potentially sensitive.
- Transformations beyond exact/base64/URL-encoded are not caught; values of 4–7 chars are accepted with a warning; multi-line secrets (PEM keys, service-account JSON) are rejected — point the agent at a file path instead.
- MCP servers spawned at session start never see secrets captured later ([ADR-0003](docs/adr/0003-session-socket-over-env-file-values.md)).

## vs pi-secrets

Same design — the CONTEXT.md language and the reuse/redaction rules carry over — different harness glue. pi renders a masked prompt inside its own TUI and injects `process.env` directly; Claude Code has no plugin surface for custom TUI widgets, so capture rides the elicitation dialog and delivery rides `CLAUDE_ENV_FILE` plus a memory-backed session socket. The [ADRs](docs/adr/) record what moved and why.

## Development

```bash
npm install
npm run verify        # tsc + unit tests + build + end-to-end MCP protocol test
claude --plugin-dir . # try it live in a Claude Code session
```

`dist/` is committed: Claude Code runs plugins straight from the repo with no install step, so the bundles must be in-tree. CI fails if `dist/` drifts from `src/`.

## License

MIT
