#!/bin/sh
# PostToolUse entry. $1 = plugin root.
# Fast path: no live claude-secrets socket means nothing to redact — skip the
# node startup entirely so the hook costs ~5ms on every tool call until a
# secret is actually held.
root="$1"
for sock in "$HOME/.claude-secrets/run"/*.sock; do
	[ -e "$sock" ] || exit 0
	exec node "$root/dist/hook-redact.mjs"
done
exit 0
