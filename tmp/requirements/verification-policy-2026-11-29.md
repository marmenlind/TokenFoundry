# Verification cost and automatic checks

2026-11-29. Changes apply to TokenFoundry. Forge is unchanged.

Historical audit of the first CI-cost change. The retained full browser suite and five-minute browser allowance below are superseded by testing-policy.md: delete the broad suite and keep seven Chromium workflows with a 90-second total bound. The audit's recorded counts and timings describe the pre-downsize state.

## Evidence

- The previous saved Actions browser log, tmp/lindstruct-release-browser-failures.log, records 502 scheduled cases using two workers, 433 passed, 15 skipped and 54 failed, taking 20.7 minutes. This is historical evidence, not a rerun or a verdict on the current application.
- The current Playwright discovery lists 494 cases in 18 files. All files are selected for both Chromium and Firefox. Test discovery executes no browser workflows.
- The current non-browser suite passed all 247 tests in 21.2 seconds. Its real SQLite persistence/restart case took 18.8 seconds; the remaining checks completed within the overall 21.2-second run. Output: tmp/requirements/node-check-2026-11-29.log. This measured cost supports retaining it in automatic checks.

## Why the browser run is expensive

- Both engines run every selected scenario. Tests within a file run sequentially by default; the recorded Actions runner had only two workers. Increasing concurrency without isolating shared Worker state is not a safe fix.
- Long scenarios repeatedly create projects, open forms, review edits, save, reload and import. workspace.spec.ts's all-typed-values scenario permits three minutes and repeats the generic creation/link/export journey for thirteen types. Distinct typed editors need coverage; every type does not need every generic browser journey.
- deployment.spec.ts builds two complete production versions inside its scenario. Running it in both browsers repeats four production builds, on top of the workflow's normal build. The asset-replacement/recovery behavior is useful, but expensive as an automatic per-push check.
- Browser matrices repeat source/value/operation permutations that overlap model/controller contracts. Preserve browser witnesses for distinct widgets, event ordering and persistence; exhaustive data permutations should use cheaper layers where equivalent coverage can be demonstrated.
- The saved failing run contains outdated UI selectors and obsolete workflow expectations. A missing control can consume the full 30-second test timeout. The old configuration continued after failures, delaying a conclusive result until the rest of the suite finished.
- There were no configured retries. Retry multiplication is not the cause of the recorded run.

## What remains useful

- Source bytes, stable identity, alias resolution, archive contents and independent destination checkpoints are data contracts.
- Permission checks, stale writes, merge reconciliation, interrupted-operation recovery and Git request transitions protect against lost or unauthorized changes.
- Browser checks remain useful for keyboard interaction, applied versus unfinished forms, IndexedDB/reload, multiple tabs, network races and actual frontend/Worker integration. A model-only test cannot certify these integration boundaries.
- Shared icon geometry, paint, component styling and other Forge conformance do not belong in Foundry's app gate. Earlier app cleanup removed such assertions; this change does not alter Forge.
- Retaining a browser test does not certify its current selectors. No full browser-suite pass is claimed in this review. Further consolidation needs actual equivalent lower-layer coverage rather than arbitrary deletion for a smaller count.

## Implemented policy

- Remove browser installation and the browser-suite command from the only GitHub Actions workflow. Do not replace them with scheduled or deployment browser runs.
- Retain strict type checking, lint, non-browser behavior tests and frontend/plugin/Worker packaging. Keep the workflow bounded to five minutes and cancel superseded runs of the same workflow/ref or pull request.
- Keep browser tests available for explicitly selected workflow verification, for example: npm run test:browser -- tests/browser/project-git-lifecycle.spec.ts --project=chromium --grep "requests reconcile".
- Browser invocations stop on the first failure, have a five-minute global limit and keep zero retries. Do not run unrelated browser files for a small change. Run Firefox when its behavior or fallback is relevant.
- deploy:public already builds and deploys without a test command. No deployment command or application behavior is changed here.

## Validation

- Non-browser behavior suite: 247 passed in 21.2 seconds.
- Strict app/plugin type checking and source-convention checks passed. The unscoped local lint command also entered an unrelated, untracked deployment archive under tmp/deploy-ba2687d and reported errors there. Typed lint is therefore verified against tracked source files, preserving all rule settings and leaving that archive untouched.
- Workflow structure and browser configuration checks passed: no browser install/run in Actions, bounded job with cancellation, first-failure stop, five-minute browser bound and no retries. A focused two-case discovery also passed without executing a browser.
- No browser workflow, public deployment or push was performed. No application build was repeated for these configuration/documentation changes.
