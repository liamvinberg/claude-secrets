# Secrets travel via a session socket, not values in CLAUDE_ENV_FILE

Claude Code sources `CLAUDE_ENV_FILE` before every Bash tool command, so the obvious delivery is appending `export NAME=value` there at capture time. That writes secret bytes to disk — exactly what pi-secrets' env-var design (its ADR-0001) avoids. Instead, the SessionStart hook plants one static eval line; values stay in the MCP server's memory and are fetched at each Bash command start over a 0600 unix socket in a 0700 run dir (`~/.claude-secrets/run/<session>.sock`). The same socket feeds the PostToolUse redaction hook its scrub map.

## Consequences

- Nothing persists: a Claude Code restart (or MCP server restart) drops all captured values and the model simply re-asks. Intended UX, matching pi-secrets.
- `/clear` gives Bash and hooks a new session id while the server keeps the one it was spawned with, so consumers resolve exact-match first, then fall back to the newest live socket. With several concurrent sessions plus `/clear`, delivery can briefly resolve to another session's server; accepted as rare and recoverable.
- Any same-user process can query the socket for values — the same trust boundary as pi's `process.env`, which the same user can read via `ps`/`/proc`.
- Per-command cost: one `node` startup (~50ms) for delivery per Bash command while secrets are held, plus the redaction hook per tool call (short-circuited by a `sh` glob check when no server socket exists).
- Unix `sun_path` is capped at ~104 chars on macOS; the run dir lives under `$HOME` to stay well below it. Sandboxed Bash profiles that block unix-socket connects degrade delivery to "tool works, `$NAME` is empty"; the model can then ask the user to export the variable instead.
- MCP servers spawned at session start never see secrets captured later; a tool that needs one must receive it through a Bash command (`--env` flags, files written by reference), same as pi-secrets.
