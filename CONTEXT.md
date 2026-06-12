# claude-secrets

Secure hand-off of secrets from a human to a Claude Code session: the agent asks, the human enters the value in a local dialog, and the value reaches commands without ever entering the model's context.

The Claude Code sibling of [pi-secrets](https://github.com/liamvinberg/pi-secrets): same design language and rules, different harness glue.

## Language

**Secret**:
A sensitive value (API key, token, password) owned by the human. Exists only in the plugin server's memory and Bash command environments, never in model context, chat, or transcripts.
_Avoid_: credential, key

**Secret Name**:
The UPPER_SNAKE_CASE environment-variable identifier (e.g. `STRIPE_API_KEY`) the model uses to refer to a Secret. The only secret-related token that may appear in context.
_Avoid_: key, variable

**Capture**:
The human entering a Secret into the elicitation dialog in response to a `request_secret` call.
_Avoid_: input, entry

**Inherited Secret**:
A value already present in the environment Claude Code was launched with. Becomes tracked (and redacted) only after the human confirms reuse.

**Reuse**:
Answering a `request_secret` call from an already-tracked Secret instead of prompting. Silent for Captured Secrets; requires confirmation for Inherited Secrets.

**Decline**:
The human refusing a request (declining or cancelling the dialog). Surfaces to the model as a tool error instructing it not to re-ask.

**Delivery**:
Materializing Captured Secrets as environment variables in each Bash tool command: the eval line in `CLAUDE_ENV_FILE` asks the Session Socket at command start. Inherited Secrets reach Bash through normal environment inheritance and are never re-exported.

**Session Socket**:
The unix domain socket (`~/.claude-secrets/run/<session>.sock`) through which the plugin server serves Secret values from memory to Delivery and Redaction. Dies with the session; nothing persists to disk.

**Redaction**:
Replacing a Secret's value (and its base64/URL-encoded variants) with `[REDACTED:NAME]` in tool output before it reaches the model, via the PostToolUse hook. A backstop against accidents, not a security boundary.
_Avoid_: masking (that's the visual hiding the capture dialog does **not** do — see ADR-0001)
