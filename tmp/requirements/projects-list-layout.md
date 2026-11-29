# Projects list layout

2026-11-29. Follows 12da710. No push or deployment.

- Use the same full-width segmented list row for projects with one or several browser copies. Keep the actions in the row's Forge actions slot.
- Expand multiple copies through the list's expansion structure, without nesting a Disclosure card inside a list row. Keep each copy on its own full-width row, with its saved time and source/form/review state.
- Preserve all stored copies and resume the selected record. This change does not consolidate records or change the cloud/session lifecycle or status calculations.

Verified the actual page with four browser copies of one cloud-linked project and a second single-copy project. Keyboard expansion, the independent actions menu and resuming a copy passed. Inspected desktop and narrow layouts in light and dark themes. No horizontal overflow at 390px. Temporary reproduction and captures: tmp/review-project-copies.mjs and tmp/project-copies-review/.

Strict typecheck, source checks and focused typed lint passed. No permanent visual assertions or browser cases added to Actions.
