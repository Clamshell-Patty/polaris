# XP: Antigravity (Gemini)

Part of [XP](xp.md). Full XP member from Mk2ReV0B (2026-11-21). CLI `agy` 1.5.10 is at `$env:LOCALAPPDATA\agy\bin\agy.exe`. Live XP tests ran 2026-11-21 (exercised).

## Models

`agy models` lists what this account can use right now. The model ID includes the effort level (`gemini-4-neon-low` … `-xhigh`).

| Family | Size and notes (owner-reported 2026-11-21) |
|---|---|
| Hydrogen | Smallest. Cheap, quick jobs. |
| Neon | Current main model. It replaced Argon on the web. |
| Argon | Still in the CLI, with its own usage quota |
| Carbon | Largest. Not in `agy models` on 2026-11-21. |
| Gemini 3.8 Flash, Claude Opus/Sonnet 5.5, GPT-OSS 120B | Also offered through Antigravity. Prefer the native harness for Claude. |

The names are not in size order. Check this table, not the element names.

## Who am I (for a Gemini agent)

Gemini, unlike Codex, is told who it is (exercised 2026-11-21):

| Fact | Where it comes from |
|---|---|
| Harness | System prompt (Antigravity CLI). `ANTIGRAVITY_AGENT` is set. |
| Model, effort | System prompt (model selection, for example "Gemini 4 Neon (Low)", and the effort level) |
| Conversation ID | System prompt, and `$env:ANTIGRAVITY_CONVERSATION_ID` |

Ignore `CLAUDE_*` / `CODEX_*` variables: they were inherited from whoever started you.

## Ask Gemini and wait

```powershell
$r = agy -p "<XP assignment>" --model gemini-4-neon-low --output-format json | ConvertFrom-Json
$r.status; $r.conversation_id; $r.response
```

- The JSON has `conversation_id`, `status` (`SUCCESS` / `ERROR`), `response` and `duration_seconds`. Record the ID.
- Each call takes about 20–90 s, even for one word, because the system prompt is about 25K tokens.
- **Review only:** say "change no files" in the assignment. **Don't use `--mode plan`.** In print mode it writes an implementation plan and waits for approval instead of answering. It also failed once with "backend returned an empty conversation id" (exercised).

## Follow-up to the same conversation

```powershell
agy -p "<message>" --conversation <conversation-id> --output-format json
```

It keeps the same ID and remembers earlier turns (exercised). This is how a result is returned to a Gemini conversation. Never use `-c` / `--continue`: it picks the most recent conversation.

## Let the owner watch and steer

```powershell
Start-Process pwsh -WorkingDirectory '<project>' -ArgumentList '-NoExit','-Command',"agy --conversation <id> --remote-control --model <model> -i '<message>'"
```

- With `--remote-control`, the owner can follow the session at https://antigravity.google.com on phone or desktop: live output, diffs, approvals, extra instructions.
- **It works only while that terminal stays open.** The saved conversation can be resumed later.
- Start a new session the same way without `--conversation`, then `/rename <project> <WO> <purpose> <date>` inside it.
- On start it prints its own link, `https://antigravity.google.com/r/<instance>?p=c%2F<conversation-id>` (exercised 2026-11-21, owner saw it). Hand that link to the owner. `/remote-control` turns it on inside a running session.
- **Desktop app: CLI sessions don't show there** (owner-checked 2026-11-21). The `antigravity://c/<id>` link didn't open the conversation either. That's how it is. The owner follows CLI sessions through the Remote Control link or at antigravity.google.com, where they do show.
- `agy remote-control start` (an always-on background service) exists. Don't set it up for XP: it is a permanent service.

## Don't

- Use `--remote-agent`. It runs on Google's servers and can't see local files.
- Use `--dangerously-skip-permissions` unless the owner asks.
- Copy Antigravity's own plan or walkthrough into a project. Put the result and the file paths in the reply.
