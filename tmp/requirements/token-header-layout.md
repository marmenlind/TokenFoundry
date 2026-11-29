# Token header layout

2026-11-29. Follows 17a6a89. No push or deployment.

The token header must respond to the available editor pane, including space taken by docked sidebars. Keep the toggle/title and search in distinct grid areas. Search occupies a full row in narrow panes. Variant controls occupy their own wrapping row. Group names may truncate; they must not overlap controls. Keep setup available in compact windows and align keyboard order with visual order.

Implemented through app layout CSS and the existing Forge controls. Inspected plain and resolver headers with both docked sidebars expanded, a wide pane and a phone viewport. Search/clear, opening/cancelling variant setup and switching preview from light to dark worked on the actual page. Reproduction and captures: tmp/review-token-header.mjs and tmp/token-header-review/. Strict checks and the web build passed. No permanent visual tests or unrelated suites added.
