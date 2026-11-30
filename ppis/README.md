# PPIS

**What it is:** PPIS (Persistent Personal Intelligence System) is Polaris's long-term memory. It stores scoped memory documents in MongoDB through the Asuna library, recalls the relevant parts for each DSH turn, and adds them to the prompt as plain text blocks.

## Runs as

Three loopback services, started hidden by Polaris (Console → PPIS, or **Start Polaris**):

| Service | Command | Address | Purpose |
|---|---|---|---|
| Memory | `Start-Memory.cmd` | `127.0.0.1:3092` | Authenticated memory API: documents, recall, previews, approved commits, dreams |
| Assembly | `Start-Assembly.cmd` | `127.0.0.1:3093` | Scoped recall and bounded prompt blocks for each turn |
| Inspector | `Start-Inspector.cmd` | `127.0.0.1:3094` | Owner browser UI: read, preview, approve or discard edits; revision history |

All three use the PPIS runtime in `.private/ppis/runtime` (a Python virtual environment plus Asuna), selected by `Runtime.ps1`. Requests need the bearer token in `.private/ppis/service-token`. Inspector opens a private login link; never share it. `Restart-PPIS.cmd` restarts Memory and Assembly.

## Depends on

- MongoDB with Atlas Search (vector search), started from `platform/mongo/compose.yaml`. PPIS uses the `polaris_owner` database through the `qualification` account, which has only `readWrite` on that database. A separate `polaris_setup` account holds the administrator role; `platform/mongo/accounts.py` creates and manages both without printing passwords.
- The local embedding service (`embeddings` in `config/services.json`).
- DSH with the Polaris-DSH plugin (`Polaris-DSH/PPIS.mjs`, `PPISPrivacy.mjs`), which calls Assembly on each turn and exposes the memory tools.

## Turn flow

DSH resolves the selected model and CMPS persona. PPIS checks that the model route is allowed for private memory, reads the scoped current documents, and assembles critical, personal, work and conversation blocks within fixed character allowances. DSH appends those blocks to its normal prompt and runs the same model with its normal tools and approvals. No second model is involved.

- **Private memory needs a verified local model.** Private recall, injection and storage refuse unknown or non-loopback providers (`PPISPrivacy`).
- **Scopes:** owner, project, conversation and public. Old conversation identifiers without a verified mapping are not recalled.
- **Writes are proposals.** Creating or correcting memory goes through DSH's native approval, then an Asuna document commit. Mission Critical changes need individual approval.
- **Recall** combines word matching with vector search over the existing embeddings. Cross-language searches can add a `queryTranslation`.

## Tools and commands in DSH

| Tool or command | What it does |
|---|---|
| `ppis_memory` | Search, get, create, revise, forget and set scope of memory entries |
| `ppis_draft` | "Draft my answer": a copyable answer plus a private explanation; reply `used`, `edited` or `rejected` |
| `ppis_question` | Waiting questions from agents: list, read, draft, approve or reject |
| `ppis_dream` / `/ppis_dream` | Owner-started learning pass: `start`, `status`, `undo`, `put-back`, `feed`, `help` |
| `/ppis_speaker` | Records who is speaking in a session (owner or a named test agent) |

QQ chats, test sessions, child sessions and non-local models cannot use the private tools.

## Public memory

QQ group and private chats receive only entries marked `public`, and can create, revise and forget public entries (300 characters per write, 20 writes per hour per chat, with a simple filter for phone numbers, IP addresses, paths and time zones). Forget hides an entry and keeps its revision history. In a private DSH chat, create a public entry with public scope, or use Inspector's **Make public** / **Move to owner memory**. Dreams skip public entries.

## Private settings

All switches live in ignored files under `.private/ppis/`. A missing or malformed file means off.

| File | Keys |
|---|---|
| `learning-settings.json` | `enabled` (master), `publicMemory`, `recallByKind`, `guessFirst`, `draftAnswer`, `waitingQuestions`, `previewBudget` (0–500), `learnedBudget` (0–3000), `moodDiaryBudget` (0–900), `correctionBudget` (0–2000), `peopleFactsBudget` (0–1400) |
| `trust-settings.json` | Trust controls per area (Off / Ask / Say first); shown at `/trust` in Control. Extra locked areas come from `lockedTrustAreas` in `.private/config/local.json` |
| `time-awareness.json` | `enabled`: gives private owner turns the local date, time and session age |
| `notebook-settings.json`, `notebook-scopes.json` | Read-only access to an imported notebook, mapped to owner, project or conversation scopes |

The memory-writing language comes from `memoryLanguages` in `.private/config/local.json`. Restart DSH after changing a switch that adds or removes a tool.

## Learning pilot

`ppis/learning-pilot/` holds offline measurement tools: a decision questionnaire, baseline and comparison runs, guess and draft scoring, and an allowance (overflow) report. They read and write only private folders under `.private/learning-pilot/`, refuse to overwrite existing output, and never print answer text.

## Owns

The `polaris_owner` database content, `.private/ppis/` and `.private/learning-pilot/`. Nothing else writes these.

## Check it works

- Polaris Console → PPIS → **Check status**, or the Memory card in the desktop app.
- Python checks with synthetic data, from the repository root:

```powershell
. .\ppis\Runtime.ps1
$env:PYTHONPATH = $ppisLibrary
$env:ASUNA_UNIT_RUN = '1'
& $ppisPython -B -m unittest discover -s ppis/memory -p 'test_*.py'
```

- Plugin checks: `node Polaris-DSH/PPIS/<name>.test.mjs` with the DSH packages available.

## Known limits

- Assembly refreshes on each model step; a delivery receipt means the step started, not that the model followed the memory.
- Classification of guesses and memory kinds is reported by the model and can be wrong.
- Learning features measure and suggest; nothing acts on its own.

## History

See [CHANGELOG.md](../CHANGELOG.md).
