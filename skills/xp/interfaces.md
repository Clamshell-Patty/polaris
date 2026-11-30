# Provider and harness interfaces

An example inventory for XP. Keep your own copy up to date: which accounts and harnesses you can reach, which models each offers, and how work gets there. How to call each one is in the [XP harness pages](xp.md#harness-pages).

| Provider | Harness interface | Models (examples) | How work reaches it | Notes |
|---|---|---|---|---|
| OpenAI | Codex Desktop + CLI | GPT models listed by the CLI | `codex exec`, then `codex://threads/<id>` to show it in the app | Keep the CLI current; old versions refuse new models |
| Google | Antigravity CLI `agy` | Gemini models (`agy models`), plus some Claude and open models | `agy -p … --output-format json`; `--remote-control` lets the owner watch | Separate quotas per model family; a quota error says when it resets |
| Anthropic | Claude Code Desktop + CLI | Claude models | `claude -p --session-id <uuid>`, then hand over to Desktop | The CLI ships inside Desktop |
| Local | Polaris local worker | Whatever the local model server has loaded | `node lifecycle/local-worker.mjs run` | Plain text jobs only, with small limits |
| Local | DSH Web session | The same local model, with DSH tools, persona and memory | DSH API on loopback, signed in through Polaris's pairing modules | Needs the owner's permission per job |

When assigning work, name the interface, the question and the evidence the recipient needs.
