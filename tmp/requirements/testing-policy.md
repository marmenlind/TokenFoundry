# Foundry test policy

2026-11-29. Applies to application and plugin tests. Supersedes the broad browser-suite policy and earlier test-preservation requirements. Forge keeps its own component-conformance policy.

## What earns an automated test

A test must protect a concrete failure: lost or corrupted user work, wrong token/source output, unauthorized access, incorrect conflict resolution, duplicate or stale writes, or failure to complete a core project workflow. Prefer observable data and public behavior over internal implementation details.

For a bug, reproduce the smallest meaningful failure. For new behavior, test a stable contract only when an untested error would have a material consequence. A UI change does not automatically require a new test.

## Choose the cheapest useful layer

- Pure/model tests: source preservation, token types and references, stable identity, import/export, validation and reconciliation. Exercise meaningful edge cases here, using small fixtures.
- Integration/controller tests: authorization, persistence, Git transactions, synchronization order, stale responses and Figma controller behavior. Simulated external services are acceptable; explain the boundary. Retain one real SQLite restart check.
- Browser tests: only behavior that requires browser wiring, persistence, file handles, multiple tabs or actual frontend/Worker integration. Keep one representative workflow for each critical boundary. Do not repeat model matrices through the UI.
- Native Figma, real GitHub and visual inspection are targeted manual verification when relevant. They do not run automatically and are not prerequisites for unrelated changes.

## Browser budget

- Retain seven workflows in tests/browser/critical.spec.ts: edit/resume, portable download/import, folder conflict/save, cloud/Figma source transport, Git publication lifecycle, storage failure/recovery and stale-tab protection.
- Seven is the budget. Replace or consolidate a workflow before adding another. No parameterized UI matrices, hidden alternate suites, skipped legacy suites or archives of runnable obsolete tests. Deleted tests remain recoverable through Git history.
- Default to Chromium. Firefox is an explicit choice for a browser-specific change, not an automatic matrix. The writable-folder workflow is Chromium-only.
- One worker, zero retries, stop at the first failure, 20 seconds per test and 90 seconds per invocation. Do not raise limits to accommodate an expanding suite. Reduce setup and scope instead.
- No production builds, browser downloads, real network services, native picker automation or fixed sleeps inside the suite. Browser checks remain absent from automatic Actions/deployment workflows.

## Do not test in Foundry

- Exact copy, tooltip punctuation, icon choice, selected component classes, button variants, card nesting, DOM shape, pixel positions, dimensions, paint, animation or screenshots of experimental screens.
- Every toolbar, menu, dialog, keyboard path or DTCG type through the same generic browser journey.
- Framework/library behavior, compiler guarantees or values copied directly from the implementation as the expected result.
- Private method order, exact internal request counts or wall-clock polling cadence. Protect against duplicate mutations or request storms with bounded semantic checks at the responsible layer.

Role/name selectors may locate controls. Their wording is not itself the assertion. Exact source bytes, token values and exported data remain valid assertions because they are user data contracts.

## Work per change

- Copy, icon, layout and experimental interaction changes: inspect the affected screen and run relevant static checks. No automatic browser test or test creation.
- Data, persistence, authorization or sync changes: run the affected model/controller/integration files. Run a retained browser workflow only if its integration boundary changed.
- Shared helpers/configuration: verify their direct consumers. Avoid unrelated suites and repeated builds.
- Automatic Actions keep strict compiler/lint checks, the inexpensive non-browser behavior suite and packaging. Cancel superseded runs; bound the job to five minutes.
- Passing tests certify their stated boundary. Mocked Figma/controller tests do not certify native Figma, and a large test count is not a completeness claim.

## Cleanup decision

Delete the previous 18 browser spec files and two unused helpers. Replace their 247 scenarios / 494 browser executions with seven representative workflows. Remove decorative and experimental UI coverage outright rather than relocating it. Keep existing stable Node contracts; do not create replacement tests merely to preserve the deleted count.

Accepted tradeoff: fewer automated UI regressions will be caught. Experimental controls, layouts and noncritical interaction paths are reviewed manually while the product changes. New reproducible material failures may justify changing a retained workflow or adding a cheaper lower-layer test under this policy.

## Verification of this cleanup

- All seven retained browser workflows passed together in 21.2 seconds. Default discovery no longer expands to two browsers. Firefox selection was checked by discovery only; it was not run.
- Browser test/helper source shrank from 7,441 to 436 lines, a 94% reduction. Total test source shrank from 12,719 to 5,714 lines: 17.9% of tracked TS/JS/CSS/HTML source, down from 32.7%. Counts include comments and blank lines and exclude generated output, vendor data and tmp. This measures source volume, not exercised code coverage.
- The two Node files that consume the trimmed Git harness passed all three cases in 1.3 seconds. The other Node tests were unchanged and not rerun for this cleanup; their prior full run passed 247 cases.
- Strict application/plugin type checks, source conventions, typed lint of changed files and whitespace validation passed. No product builds, live external-service tests, push or deployment were performed.
- Earlier lifecycle implementation evidence records historical verification. Deleted browser scenarios are no longer maintained guarantees; this policy and the seven current workflows define the ongoing browser coverage.
