# SITREP progress reports and sounds

**What it is:** SITREP writes one short public progress line before a model's tool calls in DSH, and plays optional sounds for tool starts, approvals and completed replies.

## Progress reports

- Before tools run, the model is asked for one brief public sentence describing the next action. SITREP adds a deterministic report built from the tool names and recognized file names (`report.mjs`, `tool-labels.mjs`). No extra model call is made.
- Reports are display-only plugin records in the session, outside the model's history. Settings → Polaris has **Enable SITREP**, the report mode (`auto` or `minimal`) and the maximum length.
- Speech is optional. When the voice module is not installed, SITREP reports in text only.

## Per-tool controls

Control `/tools` lists each tool ID with:

- **Enable SitRep reporting.** Off suppresses that tool's text, speech and start sound; the tool itself runs normally.
- A report-text override with optional `{tool}`, `{function}` and `{file}` placeholders. Blank keeps the automatic report.
- A file-name switch, and a start sound: None, Tone or an uploaded audio file.
- **Save row**, **Preview**, **Reset row** (removes overrides) and **Delete tool row** (hides the row until detection finds the tool again).

**Detect available tools** reads DSH's tool schemas for the global list and loaded agents, and saves the combined list. It is manual: no model request, polling or automatic discovery. Open the relevant preset's session first. Extra tool labels for private connections come from `extraToolLabels` and `extraToolFunctions` in `.private/config/local.json`.

## Sound library

- Settings and uploaded audio share one revision-protected `library.json` in the configured SITREP state folder (`speech.storage.stateDir` in `config/services.json`, from the private `sitrepStateDir` setting).
- Uploads are at most 5 MiB; up to 100 tool files. An assigned file cannot be removed. Per-tool defaults are silent.
- **New sound**, **Rename**, **Duplicate**, **Delete** and **Edit** manage note presets. Edit opens `/sound-editor?id=<ID>` in the default browser: a piano-roll editor for C2–B6, up to 32 quarter-note beats, 30–300 BPM and a simple waveform. Save writes the note recipe through Control; no WAV generation or network access.
- One shared renderer in the designated DSH playback tab plays every notification. Each sound stops at 16 seconds, and a new notification stops the previous one. Loading or replacing history never plays audio.

## Event hook contract

`notificationEvents` is an opt-in SITREP setting; the default `[]` does nothing. Each rule has `id`, `enabled`, `type` (`pwsh`, `edit`, `read`, `read_image`, `other`), `phase` (`start`, `done`, `error`) and `play: {kind: 'sound' | 'file' | 'folder', source}`. `installToolEvents(ctx, rules, playback)` publishes the local Cordis event `sitrep/notification` with the rule ID, type, phase, session ID, call ID, tool name and playback specification. It never includes arguments, file contents or results. A playback error cannot fail a tool.

## Check it works

```powershell
node Polaris-DSH/SITREP/report.test.mjs
node Polaris-DSH/SITREP/tool-settings.test.mjs
node Polaris-DSH/SITREP/presets.test.mjs
```

The tests need the DSH packages available.

## Third-party code

`control/vendor/webaudio-pianoroll/`: g200kg/webaudio-pianoroll (Apache-2.0), unmodified, with its licence.
