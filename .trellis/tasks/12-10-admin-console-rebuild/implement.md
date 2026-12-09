# Implement — admin console rebuild

1. Rewrite `public/css/vaultsso-admin.css` (tokens, shell, layout, responsive).
2. Rewrite `public/css/vaultsso-admin-pages.css` (primitives + page layouts + responsive).
3. Update shell markup in `public/js/shared/admin-shell.js` (brand mark, nav, topbar) keeping IDs/behavior.
4. Rewrite markup of `views/admin/*.html` (8 templates), preserving IDs/data hooks; bump CSS/JS `?v=` to `20261210-ledger-1`.
5. Static self-review of selectors vs. page scripts and browser tests (no local runs).
6. Commit (no attribution), push `main`, let GitHub Actions run test → image-validation → image.

Rollback: `git revert` the single commit.
