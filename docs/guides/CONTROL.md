# Polaris Control — Mk3ReV1E

This is the first independent control page. It manages CMPS defaults. Control starts DSH and Strata directly; Stop still uses the existing Launchpad controller. CMPS Mk1ReV0G adds optional session role switching.

## Open Control

Run Start-Polaris.cmd in the Polaris folder. Keep its console open. Open http://127.0.0.1:3091 in your browser. DSH and Strata do not need to be running to change these settings. Closing the console stops this settings server; it does not stop other applications.

Choose Persona and Default mission role, then select Save changes. An unsaved change turns the panel border and Save button yellow. DSH uses only saved settings. Each role sets its persona length: standard and roleplay use the full persona; work roles use minimum persona. A running response and its tool batch keep their existing prompt. Ordinary saves preserve session role overrides. Saving unchanged values does not write the file or increase its revision. Turning model role switching OFF is the explicit reset action and asks for confirmation. Turning it back on does not restore old overrides.

In DSH, enable the CMPS component and select the CMPS preset for a new session. Its polarisRoot setting must point to this Polaris folder. A blank root uses the previous bundled assembler. An invalid configured root or missing selected block stops CMPS assembly with a configuration error. Open Control to select a valid entry or repair its files. The adapter does not guess a replacement.

## Add a persona

1. Create a folder under cmps/personas for a publishable persona, or .private/cmps/personas for a private persona.
2. Add standard.md and minimum.md. Use plain text or Markdown. Do not use template placeholders.
3. Add persona.json with a unique stable ID, display name and the two relative filenames:

```json
{"id":"example","name":"Example","version":"Mk1ReV0A","levels":{"standard":"standard.md","minimum":"minimum.md"}}
```

Refresh Control. Both files must exist and remain inside that persona folder. Invalid entries are excluded and shown in the error list. Keep the ID stable if you change the display name. If you rename a file, update its manifest reference. Existing files are never renamed automatically.

Persona text is limited to 24,000 Unicode characters per level. Visual descriptions do not enable TTS or motion.

## Add a role

Add a unique ID to cmps/roles.json for a public role, or .private/cmps/roles.json for a private one. Each entry needs mission and instructions text; name is an optional display name. Set persona_level to standard or minimum to control persona length. Existing custom roles without it retain the saved level as a fallback. IDs use lowercase letters, digits and hyphens. A role does not grant tool or data permissions.

The mission block has a 600-character limit. The combined common operations and role instructions have a 1,400-character limit. Keep instructions concise. Recommendations must name tools and skills actually installed in the connected harness.

## Private data and public samples

.private contains local role definitions, personas and settings. It is excluded from Git. The new public cmps library can operate with GPT-Astra-chan and generic roles alone.

The control server sends no model requests. Its HTTP API binds only to 127.0.0.1. Saving is accepted only from its own browser origin. Do not expose this control port remotely.

## Checks and updates

Run node cmps/library.test.mjs from the Polaris folder for isolated library and HTTP tests. It does not use a model or change your saved settings.

Persona text, role files and saved selections are read again on each assembly. Refresh Control after library edits. Changes to JavaScript require restarting Control and DSH to load the new code. This release does not modify the accepted SITREP execution behavior; its controls remain in DSH Settings → Polaris.

## Model role switching

Restart Polaris Control and DSH after installing this code revision. This coding-only delivery does not restart them. If Control still runs older code, the page disables saving and asks you to restart it.

Enable **Allow model role switching** and set **Minimum self-reported confidence** from 0 to 1. Default: off, threshold 0.8. This number is the model's estimate, not a measured probability. Turning the feature off immediately rejects new switch requests; the next model request uses your defaults. Turning it back on does not restore old overrides.

The native cmps_role tool offers status, switch and reset. It is exposed only to CMPS sessions while enabled. The model chooses an installed role ID. That role sets the persona length; the tool no longer accepts a level parameter. It cannot change your selected persona, other sessions, global settings, tools, permissions, model or provider. A specialist role does not unlock a private database.

A switch takes effect at the next model request, after the current tool batch. One response may schedule one switch. Call switch or reset alone in its batch. For example: standard persona receives the task; software-developer with minimum persona performs it; reset returns to your chosen defaults for presentation. Simple tool calls do not require switching. This is the existing DSH loop, not another agent or inference loop.

Session selections use native DSH plugin records and projections. They survive session replay while their override revision matches. The revision is a reset fence, not a save counter; only switching ON to OFF increases it. Missing selected blocks produce an explicit error. Repair the block, or choose valid defaults and turn model switching OFF to clear stale overrides. Rejected switches leave the current selection intact. Session selection records and badges do not add instructions to model history; normal tool results remain normal tool results.

## Badge labels and colors

Each role in roles.json owns a badge object. Edit label, foreground and background. Colors use six-digit hex values:

```json
"badge": {"label":"STANDARD","foreground":"#000000","background":"#ffeb00"}
```

Current styles: Standard black/yellow; Roleplay grey/lime; Agentic white/black; Software white/blue. Private local roles define their own styles. The badge also shows the chosen persona and standard/minimum level. It records the assembly used by that response. Later settings edits do not recolor old records. The badge is published at the start of each model step, after native event publication finishes. A successful role-switch tool also produces a ROLE SWITCH bubble, marked as applying to the next model request. Its native tool card has a matching title. Live visual placement still awaits owner verification.

SITREP Mk1ReV0C keeps a separate blue title and a plain sentence field. Future speech should use only the sentence. No TTS is implemented. Its accepted batch gating remains unchanged.

## Recommended skills

Recommendations are short instructions inside each role definition, not permission grants or forced workflows. Before adding a name, inspect the connected harness's installed skill and its invocation policy.

The inspected DSH launcher uses extensions/offline-skills/skills as its default bundled skill folder. A configured environment override can change that. Model use must still follow the current session's offered skills.

- Software: baseline-first and ponytail for coding; grilling for unclear requirements; ponytail-review when review is needed.
- ask-matt is installed as a user-invoked router. Use /ask-matt yourself; do not tell the model it can auto-load it.
- Private role recommendations stay in the private library. They must match the task and installed skills; software workflows are not common defaults for every role.

Run node Polaris-DSH/CMPS/switching.test.mjs for isolated native-tool and session-projection checks. These use temporary public-sample data, not a live model. Also run node cmps/library.test.mjs for the settings HTTP contract.

## Session status

Control lists reported DSH sessions with two values: Last applied is the last assembled prompt; Next request is the selection that will apply next. Colored badges show the role and persona level. Ordinary saves preserve reported overrides. A confirmation warns that turning switching OFF resets reported and dormant overrides.

These are saved reports, not a count of online sessions. DSH updates them after CMPS assembly or a successful switch. Older unopened sessions may not appear. The private files in .private/runtime/dsh contain session IDs, display metadata, timestamps and overrides only. They contain no prompts or messages. Status refreshes every five seconds while Control is visible and does not overwrite unsaved form edits.

## Start and stop applications

Start DSH and Start Strata run the existing configured launch scripts directly in visible windows. AI Launchpad may be closed. Start Strata first if it is your selected provider. DSH keeps its saved provider options and opens the normal browser link. A window opening or a port opening is not proof that a model is ready.

Stop buttons still require the existing Launchpad controller in this temporary interface. Each stop affects only its named application and asks for confirmation.

Restart Polaris Control and DSH after this update. Existing running services are not restarted automatically.

## Manual commands and maintenance

Use /polaris_role software-developer, /polaris_role status or /polaris_role reset in a CMPS session. Use a space after the command, not an attached colon. This direct user command works with automatic switching OFF and changes the next model request only. No model inference or confidence threshold is involved. Identity remains selected by the owner.

Read MAINTENANCE.md, or load polaris-maintenance, to create, edit, merge or remove roles. It documents limits, private paths and active/dormant selection recovery. Manual overrides also use the revision reset fence. An ON-to-OFF save invalidates both manual and automatic overrides; an ordinary save does not.

## Per-tool SitRep reports and sounds (Mk1ReV1D)
From SITREP settings, open Per-tool reports, filenames and sounds (/tools). Find a tool, expand its row, customize its report and filename switch, choose None/Tone/Audio file, then Save row. Blank text uses the translated automatic report. Optional {tool}, {function}, {file} placeholders are supported. Filename ON appends a recognized title when {file} is absent. Preview plays here; live tool sounds play in the designated DSH browser. Uploading stores the file; Save row assigns it. Add new line accepts an exact native tool ID. Reset removes an override; known catalog tools stay listed. Tools with a built-in label are listed first; each native execution discovers its agent's full current tool catalog for additional rows, and Detect available tools refreshes the list. Availability varies by preset.
Shared event-sound enable, volume and background-only settings apply. Click in the DSH window once to permit audio. Cues follow fresh actual tool-start records in already-open sessions; history loading never plays them.

## SitRep Mk1ReV1E — standalone sound editor
SITREP settings → Per-tool reports, filenames and sounds → Sound library. New sound copies the default pattern. Edit opens a separate browser window; edit notes/tempo and Save there, then Reload saved settings in Polaris. Rename, Duplicate, Delete and Preview are library actions. Assign a preset from the same saved-audio dropdown used for recordings.
The piano roll has C2–B6 (60 keys), up to 32 beats and a hard 16-second playback cap. New SitRep notifications interrupt the old notification. Other application audio and TTS are not controlled. Existing sounds and tool assignments were preserved. One unassigned Default pattern example was added.
The editor component is locally bundled at a pinned upstream revision; no internet connection is required at runtime. See Polaris-DSH/SITREP/EVENTS.md.

## SitRep per-tool disable, manual detection and delete — Mk1ReV1F
In /tools, uncheck Enable SitRep reporting and Save row to disable that tool's text/speech/tool sound while keeping its customization. Detect available tools manually refreshes from global/loaded native agent registries; open the desired preset's session first. There is no automatic background discovery. Reload saved settings only reads stored settings.
Delete tool row removes its overrides and sound assignment, hides it persistently and suppresses its SitRep reports; the underlying DSH tool and saved sound stay intact. Detect restores deleted available rows with defaults. Add new line can restore an exact ID explicitly. Reset row instead returns an existing row to enabled automatic reporting without an assigned sound.
See Polaris-DSH/SITREP/EVENTS.md.

## Fixed QQ role and public personality (Mk1ReV0H)

QQ private/group sessions use the fixed QQ chat role. Global public chat default
appears below CMPS global defaults and saves a separate persona for those chats.
The initial selection matches the previous persona. Public personality changes
apply on the next model request; normal defaults and role overrides are retained.
QQ model/manual role switching is blocked. Memory behavior is unchanged pending
PPIS Rev2. Existing sessions gain the role on the next model request after reload.
