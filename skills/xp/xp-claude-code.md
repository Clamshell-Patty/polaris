# XP: Claude Code

Part of [XP](xp.md). Flags were checked against `claude --help` for version 2.1.325 on 2026-11-17 (inspected). Live runs are noted where they happened. The CLI updates itself with Desktop (2.1.328 on 2026-11-21).

## Find the command

There are two copies. Use the one inside Claude Desktop. On 2026-11-21 its `--desktop` handover worked. The standalone copy on PATH (`~\.local\bin\claude.exe`) reported on 2026-11-19 that Desktop isn't installed, because Desktop is an MSIX install it doesn't detect. Desktop's copy moves to a new folder with each version:

```powershell
$claude = (Get-ChildItem "$env:LOCALAPPDATA\Claude-Data\*\claude-code\*\*\claude.exe" | Sort-Object LastWriteTime -Descending | Select-Object -First 1).FullName
```

## Who am I (for a Claude agent)

| Fact | Where it comes from |
|---|---|
| Model | The model ID in your system prompt |
| Session ID | `$env:CLAUDE_CODE_SESSION_ID` (exercised 2026-11-17) |
| Launched by another agent | `$env:CLAUDE_CODE_CHILD_SESSION` is `1` |
| Effort, variant | Usually not visible to you: write `unknown`. The owner sees them with `/status`. |

Your system prompt says you are Claude Code. Any `CODEX_*` variables in a Claude session were inherited from a parent Codex process. They are not your identity.

## Ask Claude (the standard route)

Run it one-shot with a session ID you choose, wait for the answer, then hand the session to Claude Desktop so the owner can see and continue it. Run from the project folder:

```powershell
$id = [guid]::NewGuid().ToString()
$answer = & $claude -p --session-id $id --model <opus|sonnet> --effort <low|medium|high> --permission-mode <plan|auto> -n "<project> <WO> <purpose> <date>" "<XP assignment>"
Start-Process $claude -ArgumentList '--desktop','--resume',$id -WorkingDirectory '<project>' -Wait
```

- **The answer** is the command's output. Record `$id` in the work order.
- `--permission-mode plan` for a review that must not change files, `auto` when Claude may edit. `-p` skips the workspace trust prompt, so use it only in project folders you trust.
- **Handing over:** `--desktop` must run in its own console (that's what `Start-Process` gives it). With captured output it refuses: "can't run non-interactively". Exercised 2026-11-21 (CLI 2.1.328): the session showed in Claude Desktop's list under its project, with its `-n` name (owner-checked).
- **Don't start watched sessions in a terminal.** An interactive terminal session belongs to that terminal, and on 2026-11-18 one was lost when its window closed. One-shot, then Desktop.

## Send a follow-up to the same Claude session

```powershell
& $claude -p --resume <session-id> "<message>"
```

- Always pass the full UUID. `--resume` also accepts a name or opens a picker, so never pass a name or leave the ID out.
- Never use `-c` / `--continue`: it picks the most recent session in the folder.
- Unknown: what `--resume` does to a session that is open somewhere else right now. Avoid that until it has been tried.

## Return a result from Claude to another harness

- If the requester is waiting, your final reply is the delivery.
- Codex: see "Send a result into a Codex thread" in [Codex](xp-codex.md). Claude has no tool for messaging a Codex Desktop task.
- Claude Desktop's own session tools reach other Claude sessions only.
