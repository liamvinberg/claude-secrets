# The model is trusted-but-verified, not adversarial

The threat this plugin addresses is accidental disclosure (a secret pasted into chat, echoed by a command, or persisted into transcripts), not a malicious model deliberately exfiltrating values it can already reach through Bash. The model is instructed to use secrets only by `$NAME` reference; redaction of tool output (exact value plus base64/URL-encoded variants) is a backstop against accidents, not a security boundary. Carried over from pi-secrets ADR-0002.

## Consequences

- A hostile model could still move a transformed value (hex re-encoding, a JWT signed with the secret, `curl` to an external host). Defending against that requires sandboxing the execution environment and is explicitly out of scope here.
- Redaction gaps (novel encodings, sub-string leaks) are accepted and documented rather than chased, matching the posture of GitHub Actions' `::add-mask::`.
- Claude Code-specific gaps: output of user-typed `!` commands bypasses hooks entirely and cannot be redacted (pi covers this; Claude Code has no hook point for it), and whether the pre-redaction tool output is persisted in the session transcript on disk is unverified — treat `~/.claude/projects/**/*.jsonl` as potentially sensitive.
