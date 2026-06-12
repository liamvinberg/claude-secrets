---
description: "List or clear secrets held by claude-secrets (usage: /secrets [clear <NAME|all>])"
---
The user ran `/secrets` with arguments: "$ARGUMENTS"

- No arguments: call the claude-secrets `secrets_list` tool and relay the result compactly (one line per secret: name · source · length). No extra commentary.
- `clear <NAME>`: call the `secrets_clear` tool with that name.
- `clear all`: call the `secrets_clear` tool with "ALL".

Never attempt to print or reconstruct secret values; you only ever have names and lengths.
