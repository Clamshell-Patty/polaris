---
name: polaris-maintenance
description: Add, edit, merge or remove Polaris CMPS roles; maintain persona selections and direct role commands. Use for Polaris configuration maintenance and interpreting PPIS memory delivery notices.
---

The Polaris folder is named by `root` in `.dsh-local/launchpad/polaris-root.json` inside the DSH folder. Read `docs/guides/MAINTENANCE.md` in the Polaris folder for the exact role schema, source locations, limits, removal/reset procedure and checks. Use `docs/guides/CONTROL.md` in the same folder for operator settings. Follow the current work order; do not expand into PPIS or redesign Control.

Preserve private roles/personas, saved settings and native session history. A role's instructions do not grant access. Before removing an ID, resolve default and session references as documented; never edit display snapshots as if they were session state. Keep original filenames when making rollback copies. Record the changes and actual evidence in the current Polaris work order and shared journal.


## PPIS memory notices during chat

These messages retire an earlier delivery in the current conversation. Stop relying on that copy. The stored entry can still be live and searchable.

- Legacy `Withdrawn memory` meant a previously delivered ref was absent from the next assembled result. A person or fact could simply lose one of the two recall slots and reappear later.
- `Earlier version is no longer verified in this chat` means the saved delivery revision differs from the current revision, or the older delivery receipt had no revision to compare. The bridge retires that receipt once. An unchanged, still-eligible person or fact with a matching receipt can now drop out of the slots silently.
- `Earlier memory no longer applies in this chat` means the previous delivery is no longer applicable here. The notice alone cannot establish a deletion, replacement, or access change.

For a routine notice, continue the conversation. If the current contents matter, use `ppis_memory get` on the exact ref within the current scope. Reserve revision-history checks for an explicit audit or conflicting evidence. A notice alone calls for no repair or rewrite.

## PPIS answered from a similar item

Ordinary memory previews show up to 120 characters per entry within a shared 500-character allowance. If a preview cuts off before the requested detail, use `ppis_memory(action=get, ref=...)` with the exact ref and matching scope. Check whether the full entry connects the requested item, field and qualifier to the value. If the entry lacks that connection, report the value as unknown.

In the synthetic F20 check, Qwen gave a silk rack’s permit code for a silk screen. Reading the full screen entry recovered its code when present. When it contained only dimensions, Qwen still borrowed the rack’s code. Both the current guidance and an extra matching instruction scored 8/10. A plausible answer alone is insufficient evidence of what the record says.
