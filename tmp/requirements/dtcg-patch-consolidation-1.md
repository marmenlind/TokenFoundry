# dtcg-patch-consolidation-1

Status: required; not implemented. Updated 2026-11-29 from the change-format discussion.

- Retire the custom user-managed JSON value-change file format.
- Use ordinary DTCG sources for token imports and updates. Add token-level comparison and explicit reconciliation; current same-path Replace replaces the whole source file.
- Use .patch for explicitly exchanging changes against a prior version. Implement patch import and review; current support exports patches only.
- Preserve full project/source downloads. A patch is not a self-contained project or backup.
- Keep structured internal Figma/cloud protocols separate from the formats users manage manually.
- Never infer intentional deletion from an incomplete token subset. Use a known common baseline for three-way reconciliation when available; otherwise show the differences and require explicit choices.

The current project/cloud/Figma terminology, ownership, access expiry and folder disconnection questions are a separate lifecycle discussion. No application behavior changed when recording this item.
