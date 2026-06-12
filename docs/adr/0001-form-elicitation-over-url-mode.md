# Capture uses form-mode elicitation, against the MCP spec's advice

The MCP spec (2025-11-25) says servers MUST NOT request sensitive values through form-mode elicitation: the input field is unmasked on screen and the value transits the client process. The compliant alternatives are URL-mode elicitation (a browser page served by this plugin) or a native OS password dialog spawned by the server.

We use form mode anyway. The property this project exists for is **context-confidentiality** — the value must never enter the model's context, chat, or transcripts — and form mode preserves it: the dialog response returns to the server over the MCP transport, not into the conversation. **Display-confidentiality** (masking against shoulder-surfing) was judged worth trading for capture that stays inside the terminal, the closest Claude Code gets to pi-secrets' inline masked prompt. Decided by Liam, 2026-06-12.

## Consequences

- The typed value is visible on screen during capture; the dialog says so.
- The value passes through the Claude Code client process — and through any `Elicitation`/`ElicitationResult` hooks the user has configured — on its way to the server.
- This server knowingly violates the spec's MUST NOT. A URL-mode capture path (localhost page, masked input, password-manager autofill) is the natural escape hatch if that ever bites, and would slot in behind the same `request_secret` tool.
