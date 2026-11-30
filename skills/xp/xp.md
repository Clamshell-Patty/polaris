# XP: using other agents

Revision **Mk2ReV0C** (2026-11-28): full DSH sessions with local Qwen tested from Codex and Claude, and returns into a non-waiting Codex chat work. ReV0B (2026-11-21) added Gemini in Antigravity. ReV0A (2026-11-17) was the first release.

This is the XP skill. Every harness has a short `crossplatform` pointer skill that sends you here, so this file is always the current version. It teaches you three things: who you are, how to reach another agent, and where to send the finished result. Everything else is your normal judgment and your harness's normal behavior.

XP is not a program, a queue or a protocol. Nothing checks your messages. Each harness keeps its own sessions, approvals, history and remote access.

## Outgoing tools in DSH

If your DSH has consultation or image extensions (for example `antigravity_consult` or ImageGen Remote `img-gen-remote`), use them from DSH. They are optional and not part of this repository. Do not use extensions you have retired, even as fallbacks.

## When to use it

- The owner asks you to involve another agent, or an approved plan names one.
- You received an XP assignment (it starts with `XP from:`), or you must return one.
- A plain text job (summarise, reformat, sort, draft) or a short-to-medium task suits local Qwen (see [DSH](xp-dsh.md)).

Any other delegation the plan does not name: ask the owner first. Casual questions need no work order and no record.

## 1. Know who you are

Take your identity from your own harness, never from the prompt. A model or session named in a message describes the sender, not you.

**Watch out for inherited variables.** Your system prompt tells you which harness you are in. Use only that harness's variables. A process started by another agent inherits that agent's environment, in both directions. Claude started from Codex sees `CODEX_THREAD_ID`, and Codex started from Claude sees `CLAUDE_CODE_*`. Those belong to the parent. Each harness page lists its own variables and how to check them.

Write anything you cannot see (effort, variant, session ID) as `unknown`. Don't guess.

**Tell DSH who you are.** PPIS treats every DSH session as the owner unless told otherwise. Before your first prompt, set and verify your `/ppis_speaker` value through `commands/execute`, never as chat text ([DSH](xp-dsh.md)). Otherwise your words become the owner's memories.

## 2. Pick the agent

Use the [interface inventory](interfaces.md) for who is reachable, and which models they run. Roles are suggestions. Pick for the job:

| Agent | Observed strengths | Observed weaknesses |
|---|---|---|
| GPT in Codex | Planning, drafting | File management (owner, 2026-11-17) |
| Claude Code | Review, file organisation, UI | |
| Local Qwen, Polaris worker | Free, private, always on. Fast plain jobs: summarise, reformat, sort, draft (about 3 s). | 8,000 characters and 4 jobs per hour. No tools. Temporary route. |
| Local Qwen in a DSH session | Free and private, with DSH tools. Found XP by itself, checked its findings against the files, wrote and verified a file, and returned a result into a Codex chat by itself (2026-11-28). 23–111 s. | 256K context, so XP messages are capped at 128K. Can state things that aren't true, for example that a speaker command was applied (2026-11-28): check its claims. Its speaker must be set and verified first. |
| Gemini in Antigravity | Knows its own identity. Followed XP unprompted. Careful reviewer: it caught stale dates and a missing section (2026-11-21). The owner watches it on phone or web through Remote Control. | Slow start: 20–90 s even for one word. Model names don't follow size: see [models](xp-antigravity.md#models). |
| GPT in Codex: quirks | | Doesn't know its own model. CLI sessions are invisible in the app until opened by link. See the [Codex quirks](xp-codex.md#codex-quirks-all-seen-2026-11-17). |

Add a row or a cell only after you have seen it happen, with a date. The aim is that the pair does better than either agent alone. Hand an agent the part it is good at, and keep the part it is bad at.

## 3. Send the assignment

Write four header lines, then the task in plain words.

```text
XP from: <harness> / <model> / <your session ID>
Work: <project> · <work order path, or "quick question">
Return to: <harness> / <session ID>   or   this call
Mode: review only | may edit <paths> · Priority: normal | urgent
<The task. Point to files, sections and lines. Say what "done" looks like.>
```

- **Return to** names the session that gets the finished result. It is often you, but it can be another agent. Always give a full session ID, never a title. `this call` means you are waiting for the answer (see below).
- All agents work on the same PC, so point to file paths instead of pasting content. The message limit is **128K tokens**, so that DSH's local Qwen (256K context) has room to work. Treat it as a ceiling, not a target.
- The recipient inherits its harness's normal permissions and the project's `AGENTS.md`. Say in Mode what the recipient may change.

## 4. Run it: wait, or don't

| | Wait (default) | Don't wait |
|---|---|---|
| Use when | Reviews, questions, anything you need before you continue | Long work, or work the owner wants to watch or steer |
| How | The harness's one-shot mode. The answer comes back as the command's output. | The same one-shot start, then the recipient returns the result later by ID |
| Return | Automatic: it is the output | The recipient delivers into the **Return to** session by ID (section 5) |

Waiting is the simplest route because nothing can arrive in the wrong place. Each harness page has the exact commands.

**Let the owner see it.** After a one-shot run, put the session where the owner looks. Never leave a watched session in a terminal: closing the window loses it (2026-11-18).

| Harness | How the owner sees it (all exercised) |
|---|---|
| Codex | `Start-Process "codex://threads/<id>"` opens it in the Codex app |
| Claude | `--desktop --resume <id>` with Desktop's own CLI copy |
| Gemini | Remote Control link or antigravity.google.com (not the desktop app) |
| DSH | It is a DSH Web session already, in `dsh-function-tests` |

Give every new session a name of the form `<project> <WO-NNNN> <purpose> <YYYY-MM-DD>` (the date the work order started). For related work in the same work order, reuse the session you already started instead of opening a new one.

## 5. Return the result

Start the reply with the answer. Then give the **exact paths** of the files you created or changed, and anything you did not do or could not check.

- If the requester is waiting (`Return to: this call`), your final reply is the delivery. You don't need to do anything else.
- Otherwise, deliver into the **Return to** session **by its full ID**, with a short message that points to the result. Never target a session by "most recent", by name, or through a picker. If that session is busy or you are not allowed to message it, write the result into the work order and say so in your own session.
  - **Codex:** `codex queue --thread <UUID> --message "<result + path>"`. It waits until the current turn ends, then arrives as a new message (exercised 2026-11-28, Qwen in DSH → active Codex chat). Keep the queue receipt, and check delivery after that turn before retrying.
  - **Claude:** `claude -p --resume <UUID> "<message>"`. **Gemini:** `agy -p "<message>" --conversation <id>`. **DSH:** `session/prompt` into the session ID.
- Send the result to everyone named in **Return to**. The parent agent reports to the owner. XP adds no extra notifications.
- You may raise the priority if a finding warrants it. Say why.

## 6. Record it

For real work, add one line to the work order (in Evidence):

```text
YYYY-MM-DD XP <from session> → <to harness/session>: <question> · <status> · result: <path or "in reply">
```

That is the whole cross-agent record. The harness keeps the detailed history.

## 7. Owner's standing preferences

- An approved plan authorises the delegations it names. Ask before an unplanned one, except short plain-text jobs for the Polaris local worker. A full DSH session always needs the owner's OK for that job.
- A recommended model or a listed fallback needs no extra approval. Any other model does. If the assigned model hits its usage limit, report it. Don't switch silently.
- A job that includes fixes gets at most three automatic fix/review cycles, then report what is unresolved. A review-only job returns findings and changes nothing.
- If XP and a project's `AGENTS.md` conflict in a way that matters, ask the owner.
- Use the documented launch with remote access on, so the owner can follow from their phone. Don't check the phone or try to work around app display bugs.

## 8. Improve this guide

When a command fails, or a trick works, put it in your normal report as a proposed edit to the relevant page below. The owner approves changes to this guide, the harness pages and the inventory. Keep each harness page to about one screen.

## Harness pages

- [Claude Code](xp-claude-code.md)
- [Codex](xp-codex.md)
- [Antigravity](xp-antigravity.md)
- [DSH (local Qwen)](xp-dsh.md)
- [Installing the pointer skill](install-xp-pointer.md)
