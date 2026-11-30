# Installing the XP pointer skill

Two ways to install. **Simple:** copy this whole `skills/xp` folder into each harness's skills folder as `crossplatform`; its `SKILL.md` reads `xp.md` next to it. **Shared:** keep one copy of these pages and give every harness the small pointer below, which reads them from `<xp-folder>`. Every harness gets the same small `crossplatform` skill. It only points to [xp.md](xp.md), so it rarely needs changing. If it ever does, change this page first, then copy it again.

## The file

Save the block below as `SKILL.md` in a folder called `crossplatform`. Keep the description under 500 characters (DSH's setup check fails above that).

```markdown
---
name: crossplatform
description: Use other AI agents and harnesses (Codex, Claude Code, Antigravity, DSH with local Qwen) as helpers to review, research, implement or answer, and send their finished results back to the right session. Also use when you receive an XP assignment ("XP from:") or must return one.
---

# XP pointer

Read `<xp-folder>\xp.md` and follow it. That file is the current XP skill; this pointer does not change.

If you cannot read it, tell the owner the path and do not start the handoff.
```

## Where it goes

| Harness | Folder |
|---|---|
| Claude Code | `%USERPROFILE%\.claude\skills\crossplatform\` |
| Codex | `%USERPROFILE%\.codex\skills\crossplatform\` |
| Antigravity | `%USERPROFILE%\.gemini\config\skills\crossplatform\` |
| DSH | `<dsh-folder>\extensions\offline-skills\skills\crossplatform\` |

Replace `<xp-folder>` with the folder that holds these XP pages.

## Steps

1. Back up any existing `crossplatform` folder, then remove it.
2. Create the folder again with only the new `SKILL.md`.
3. Restart the harness. Check that `crossplatform` is in its skill list.
