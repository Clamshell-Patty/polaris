# XP: Codex

Part of [XP](xp.md). The first live XP test ran 2026-11-17 (Claude → Codex, wait mode, exercised).

## Find the command

Plain `codex`, from `$env:LOCALAPPDATA\Programs\OpenAI\Codex\bin\codex.exe`.

- **Keep it current.** An old CLI can't run the newest models. On 2026-11-17, version 0.163.0 refused `gpt-6.2-astra` (an unsupported-model error). After `codex update` to 0.170.0, it worked (exercised).
- If a model is refused, ask the owner to update. Don't switch models.
- Don't use the CLI inside Desktop's app folder (`WindowsApps\OpenAI.Codex_*`). It fails in a terminal with a "package" error (owner-reported).

## Who am I (for a Codex agent)

Your system prompt says you are in Codex. Use only Codex's own variables. Ignore any `CLAUDE_CODE_*` variables: they were inherited if Claude started you.

Codex doesn't tell the model which model it is, so look it up:

```powershell
$id = $env:CODEX_THREAD_ID
$home_ = if ($env:CODEX_HOME) { $env:CODEX_HOME } else { "$HOME\.codex" }
$f = if ($id) { Get-ChildItem "$home_\sessions" -Recurse -Filter "*$id.jsonl" | Select-Object -First 1 }
if ($f) { (Select-String -Path $f.FullName -Pattern '"type":"turn_context"' | Select-Object -Last 1).Line | ConvertFrom-Json | ForEach-Object { $_.payload | Select-Object model, effort } } else { 'unknown' }
```

- The first line of that file (`session_meta`) has the same `id`. Its `originator` is `Codex Desktop`, `codex-tui` (interactive CLI) or `codex_exec`. If the ID is missing or doesn't match, write `unknown`.
- If a reroute event for the current turn names another model, that one wins. Variant: `unknown`.
- Exercised 2026-11-17: a Desktop thread gave `gpt-6.2-astra` / `low`, and an exec thread gave `gpt-6.2-astra` / `xhigh`.

## Ask Codex (the standard route)

Run it headless, wait for the answer, then open the thread in the owner's Codex app.

```powershell
$out = '' | codex exec -C '<project>' --skip-git-repo-check -s read-only -c model_reasoning_effort="<low|medium|high>" --json "<XP assignment>"
$thread = ($out[0] | ConvertFrom-Json).thread_id
$answer = ($out | ForEach-Object { $_ | ConvertFrom-Json } | Where-Object { $_.item.type -eq 'agent_message' } | Select-Object -Last 1).item.text
Start-Process "codex://threads/$thread"
```

Exercised 2026-11-17 at low effort: it returned the thread ID and the answer.

- **The answer** is the last `agent_message` in `$out`. Add `-o '<file>'` to also save it to a file.
- **The first output line** is `{"type":"thread.started","thread_id":"<id>"}`. Record that ID in the work order (exercised).
- **Opening the thread** with `codex://threads/<id>` puts it in the owner's Codex app, where they can read and continue it (owner-checked 2026-11-17). Do this for every thread you start, so the owner can follow it.
- **Effort:** set it every time. A high default (such as `xhigh`) is far too much for tests and small questions.
- `-s read-only` for a review, `-s workspace-write` when Codex may edit. Add `-m <model>` only when the plan names a model.

## Codex quirks (all seen 2026-11-17)

| Quirk | What to do |
|---|---|
| The model is not told which model it is | Look it up (Who am I, above) |
| An old CLI refuses new models | Ask the owner to run `codex update` |
| The CLI inside Desktop's app folder fails in a terminal ("package" error) | Use plain `codex` |
| `exec` waits for stdin when nothing is piped | Pipe `''` in |
| `exec` refuses folders that aren't git repositories | Add `--skip-git-repo-check` |
| Sessions started from the CLI don't appear in the app by themselves | Open `codex://threads/<id>` |
| An interactive terminal session holds its thread. The app shows it read-only ("open in another app") until the terminal closes. | Don't use interactive terminals for XP. Use `exec` and then the link. |
| Both `resume` and `queue` also accept a session name | Always pass the full UUID |

## Send a result into a Codex thread

| Situation | Route |
|---|---|
| Codex is waiting on your command | Your final output is the delivery. |
| An existing thread, and the owner authorised the return | `codex queue --thread <UUID> --message "<short result + path>"` (exercised from DSH CMPS, 2026-11-28). Keep the receipt and verify the target UUID. |
| The thread is idle | `codex exec resume <UUID> "<short result + path>"` starts a new turn in it (inspected). |
| A Codex Desktop task, sent from another Codex agent | The native send-to-thread tool, which needs the owner's direct OK for that specific task (reported). |
| None of these work | Write the result in the work order and say so in your own session. |

- Pass the full UUID. Both commands also accept a session name, so never pass a name, and never use `--last`.
- In the exercised Desktop run, the queue accepted the message mid-turn and the return appeared as a separate incoming message after that turn ended. See [DSH permissions before dispatch](xp-dsh.md#2-full-dsh-session-needs-the-owner) for calls from Qwen.

## Don't

- Use `--dangerously-bypass-approvals-and-sandbox` unless the owner asks.
- Write summary or report files to a project root. The summary goes in the reply and the work order.
