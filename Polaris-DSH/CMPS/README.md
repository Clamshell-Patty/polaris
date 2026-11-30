# CMPS MK1ReV0B

Select **CMPS** in DSH's new-chat preset selector to activate the assembler. Other presets keep their own prompts. DSH locks preset selection after a session starts; use a new chat to select another preset.

The CMPS plugin toggle controls injection independently of PPIS. Enabled plus selected CMPS is required. PPIS is not required. The preset contains Standard's native tools, no persona text. Persona is currently read from CMPS/library/Polaris.md; a Polaris settings editor is future work. Runtime provider/model come from native DSH variables; persona/library text is literal and template-free.

Integration uses system-prompt/assemble, checks DSH's current agentPreset projection, replaces only persona prefix/suffix for CMPS, and preserves all other sections, tools and dynamic context. System instructions precede dsh-persist memory context. No complete-prompt replacement or runtime-context suppression. Runtime facts do not grant permissions.

The four role recipes remain available to the assembler API; live CMPS currently uses standard. Automatic role switching, PPIS retrieval, SITREP and TTS are not implemented here. Each block has a Unicode-character ceiling; memory remains empty. No dependencies added.

Checks: node CMPS/assembler.test.mjs and node CMPS/integration.test.mjs. Live verification is recorded in the DSH maintenance run, not established by these fixtures.

For compaction, the CMPS preset follows the selected model. DSH measures pressure using the model's context window and the reply space reserved for the current request. Summaries use the routed conversation model and the preset allows up to 4,096 output tokens per summary.
