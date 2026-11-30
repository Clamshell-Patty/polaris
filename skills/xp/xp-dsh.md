# XP: DSH and local Qwen

Part of [XP](xp.md). The local model runs in Strata, and DSH is the owner's harness around it. Follow any agent rules file you keep in your DSH or Polaris folder.

There are two routes. Use the first unless the job needs DSH's tools or a full session.

**Temporary (owner, 2026-11-18):** route 1 is a stopgap that happened to exist already, with its own limits. It stays until there is a real way for agents to reach DSH. Don't build on it or work around its limits.

## 1. Plain text job: Polaris local worker (temporary default)

Exercised 2026-11-17 for XP: a short document summary came back in 2.9 s.

**No harness.** It is a Node script that calls the configured model service's OpenAI-compatible endpoint directly. The `service` setting picks it: `model-strata` (`127.0.0.1:8080` today) or `model-lmstudio`. DSH is not involved. The model is whichever one that service has loaded (2026-11-18: `qwen3.8-flash-next-uncensored-nvfp4`), with thinking off and temperature 0. Its identity in records: "Polaris local worker / <model id>".

```powershell
Set-Location '<polaris-folder>'
node lifecycle/local-worker.mjs status
'{"task":"summarise","text":"<text>"}' | node lifecycle/local-worker.mjs run
```

- **Tasks:** `summarise`, `reformat`, `sort`, `draft`. The answer comes out on stdout, errors on stderr. Build the JSON with `ConvertTo-Json`, so quotes and newlines are escaped.
- **Limits** (owner-set, in `status`): 8,000 input characters, 4 jobs per hour, 1,024 output tokens, 60 s. These are far below the 128K message cap. Split big jobs, or do them yourself.
- **It checks for you:** whether it is switched on, whether the model is loaded, and whether it is busy (one job at a time). It starts nothing and never retries.
- **It never sees:** memory, persona, tools or owner data. Send only public or caller-approved text, never owner-choice questions or private Polaris material.
- **Quirk:** its built-in instruction can leak into the answer as a closing line about owner choices belonging in Polaris. Drop that line.
- No `/ppis_speaker` is needed, because nothing is written to memory.

## 2. Full DSH session (needs the owner)

Use the running DSH Web service when the task needs native tools, CMPS, or a chat the owner can watch. **Exercised 2026-11-28:** Codex sent an HTML task to local Qwen in a CMPS chat. Qwen wrote and verified the file and returned the result directly to the designated Codex chat.

- `POST http://127.0.0.1:3080/api/<method>` with `{type:'client-request', rpcId, method, payload:{args}}`, the login cookie, and header `Origin: http://127.0.0.1:3080`.
- Check for running work with `session/list` (inspected). For tests, resolve `dsh-function-tests` with `workspace/create`, create the session with the requested preset (`standard` or `cmps`), and confirm folder membership. Set the speaker and permissions below before sending the assignment with `session/prompt` (session creation and prompt exercised).
- The answer is in `%LOCALAPPDATA%\DeepSeekHarness\<dsh-install-name>\sessions\…\<sessionId>…\session.v4.jsonl.zstd`, after `turn/end`.
- **Login uses Polaris's private pairing key.** Use this route only when the owner allows it for that job. Claude Code's auto mode blocked it on 2026-11-17 and allowed it on 2026-11-28, after the owner asked for it directly.
- **Login:** Polaris's own modules do it. Use `loadPairingKey` (`Polaris-DSH/pairing/secure-key.mjs`) and `pairingOrigins`/`proof`/`validProof` (`Polaris-DSH/pairing/protocol.mjs`). Then `/challenge` → `/desktop-link` on the Polaris control port, follow the link (HTTP 303), and keep its cookie. Exercised by Codex and by Claude (2026-11-28, owner-authorised).
- **Slash commands are not prompts.** Run them with `commands/execute {agentId: <sessionId>, line: '/ppis_speaker claude', submittedAttachments: []}`, and check `result.kind === 'success'`. A `/ppis_speaker …` sent through `session/prompt` is only chat text: the speaker stays `owner` and the model may falsely say it was applied (exercised by Claude, 2026-11-28).
- **Set the speaker before the first prompt,** then verify it with `/ppis_speaker status`: `interlocutor` must be your value and `identity_basis` must be `operator-command`. If not, send nothing. Values: `chatgpt` (Codex, exercised), `claude` (exercised 2026-11-28), `gemini` (inspected). Identify yourself in the opening prompt too.
- To choose the model explicitly: `session/selectModel {sessionId, provider: 'strata-local', model}` (used by Codex).

**Permissions before dispatch.** The caller sets the session permissions for the assignment. Run `/permission` to see the effective preset and available choices. Use read-only for a review. For an authorised file edit, confirm the target is in the session workspace, select `/permission workspace-write`, and run `/permission` again to verify (command behavior inspected). A direct return can still need separate approval because the Codex CLI writes queue state outside the project. Use DSH's scoped approval for that command.

**Developer-preview behavior.** In the exercised CMPS run the session began read-only. DSH denied the HTML write, then approved a scoped retry. The return command needed its own approval. If behavior changes after an update, check the effective preset, exact tool error and approval result. Verify the artifact on disk. For a [Codex return](xp-codex.md#send-a-result-into-a-codex-thread), keep the queue receipt and check for the incoming message after the target turn ends before retrying.

**Not usable:** `dsh headless` / `--profile sdk` (the DSH CLI, RC5). Standalone, it uses the cloud provider (`deepseek-flash`), not Strata. It can't take over a named Web session (Codex, 2026-11-28, inspected). A second launcher would also collide with the running one on the Strata relay port (18080).

## Rules DSH already has

- Short-to-medium jobs only. Never interrupt a running workload.
- Put test sessions in the `dsh-function-tests` folder.
- Leave DSH's personalisation, Polaris and CMPS alone.
