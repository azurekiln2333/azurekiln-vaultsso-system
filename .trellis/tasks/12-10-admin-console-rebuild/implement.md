# Implement — Round 2 / Part 3

The Part 3 brief supersedes earlier main/iframe instructions. Existing task remains in progress; no new task or parent/child split is created.

1. [x] Read task, reports, specs, complete replacement SPA and all six affected browser suites; complete backend and docs review with recorded read inventories.
2. [x] Use only `feat/admin-vue-spa`; preserve all other work and leave `.trellis/tasks/11-02-*` and `docs/compliance/` untouched/untracked.
3. [x] Adapt six browser suites to route plus data readiness, clean/legacy paths, tab-only DOM, Teleport lifecycle and expandable bindings. Preserve original behavior/overflow/font/import assertions; strengthen pagination and missing-value sort coverage.
4. [x] Add clean admin guard regression coverage for anonymous, ordinary and administrator sessions. Inspect `scripts/check-syntax.js` and nested ESM scope; change it only if CI establishes an actual problem.
5. [x] Static full-scope review and spec sync. No local npm, Node, tests, build, browser, syntax or lint commands.
6. [ ] Commit backend data, prepared SPA/docs UI, and browser integration in three logical commits. Stage only approved paths; exclude docs content from these commits. Push `github feat/admin-vue-spa` without force.
7. [ ] Once `research/pi-docs-report.md` exists (now observed), read delivery, then separately commit/push `public/js/docs/api-docs-content.js` and its report. Do not amend previous commits.
8. [ ] Watch `gh run list --branch feat/admin-vue-spa` and `gh run watch <id> --exit-status`; on failure read job logs and download `verification-<sha>-*` to the system temp directory. Inspect `cloud/*.log` and relevant screenshots. Make only evidence-backed minimal fixes, commit/push, and repeat until test and image-validation are green.
9. [ ] Write `research/pi-ci-report.md` with commit SHAs, test changes, any CI-proven UI fix, run URL, conclusions and explicit residual risks. Do not archive this shared task. Then stop.

Rollback points: preserve logical commit boundaries and use new `git revert` commits on the allowed branch if rollback is required. Never force-push, hard-reset, stash others' work or push main. Runtime image publication is intentionally skipped on this feature branch.
