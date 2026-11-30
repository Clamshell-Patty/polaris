# Polaris maintenance — CMPS roles

Use this guide to add, edit, merge or remove a role. Work only on the requested roles. Source root: the Polaris repository folder. Installed DSH adapter: `<dsh-folder>\extensions\Polaris-DSH`. Do not edit the bundled legacy role library when Control uses the configured Polaris root.

## Role files

- Public sample roles: cmps/roles.json.
- Private roles: .private/cmps/roles.json. Keep these out of public exports and Git.
- Owner defaults: .private/cmps/settings.json. Preserve unrelated settings.
- Personas: cmps/personas and .private/cmps/personas. Roles select persona length, not persona identity.

Each role is a JSON object under a stable lowercase ID. Existing IDs must not be renamed without owner permission.

```json
"example-role": {
  "name": "Example role",
  "mission": "One short statement of the work.",
  "instructions": "Task-specific instructions and installed skill recommendations.",
  "persona_level": "minimum",
  "badge": {"label":"EXAMPLE","foreground":"#ffffff","background":"#243b85"}
}
```

Use standard for full personality or minimum for a short persona. Mission limit: 600 Unicode characters. Common cmps/operations.md plus role instructions: 1,400 characters total. Badge label: at most 40 characters; colors: six-digit hex. No template placeholders. Roles do not grant permissions, database access or new tools. Recommend only skills/tools installed in the connected harness. ask-matt is user-invoked.

## Add or edit

1. Inspect the two role files and saved defaults. Back up the affected file under a separate parent folder with its original filename.
2. Add a unique ID or edit the requested entry. Public and private IDs must not collide. Do not change persona text unless requested.
3. Load cmps/library.mjs, call library(root), inspect errors, and call assemble(root) for the affected selection in an isolated temporary fixture. Run node cmps/library.test.mjs for changed library behavior. Do not change real defaults just to test.
4. Refresh Control. Role text is reread on the next model request; JSON-only edits need no DSH restart. Record the work and evidence in the current Polaris work order and shared journal.

## Remove or merge

Do not delete a role while it is selected by defaults or session overrides. Pick the surviving role with the owner. For example, agentic and software-developer may be merged when the owner requests it; this guide does not authorize that merge.

Move default selection to the surviving ID through Control. In affected sessions, use /polaris_role reset or /polaris_role surviving-id. Reported session snapshots under .private/runtime/dsh are incomplete; editing or deleting those files does not change native session projections. Dormant sessions may still reference a removed ID.

For a deliberate global reset, switch automatic role switching ON then OFF through Control, with the owner's approval for resetting session overrides. OFF increments the override revision and invalidates manual and automatic overrides. Set the desired toggle afterward. Preserve session logs and private memory. Then remove only the authorized JSON entry. Missing IDs produce an explicit configuration error, never a guessed fallback. Keep the original role backup for recovery.

## Manual role selection

In a CMPS session use /polaris_role role-id, /polaris_role status, or /polaris_role reset. DSH requires a space after the command name, not a colon attached to it. This is a direct user command, with no model inference or confidence threshold. It works when automatic switching is OFF. It affects only the current session and the next model request. Persona identity remains owner-selected. The automatic cmps_role tool remains gated by the toggle and confidence threshold.

## Application start

Control's Start buttons resolve existing entries from DSH config/launchpad.components.json and open visible windows. DSH uses scripts/Start-Dsh.ps1 and saved provider preferences; Strata uses its configured start-server.cmd. AI Launchpad need not be open for Start. Stop still uses its controller in this temporary interface. Do not replace profiles or start a second instance for testing. Main Control redesign and public export belong to a later work order.

## Fixed QQ role and public personality (Mk1ReV0H)

QQ private/group sessions use the fixed QQ chat role. Global public chat default
appears below CMPS global defaults and saves a separate persona for those chats.
The initial selection matches the previous persona. Public personality changes
apply on the next model request; normal defaults and role overrides are retained.
QQ model/manual role switching is blocked. Memory behavior is unchanged pending
PPIS Rev2. Existing sessions gain the role on the next model request after reload.
