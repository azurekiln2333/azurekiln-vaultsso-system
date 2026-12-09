# Admin console rebuild

## Goal

Throw away the current "control plane v2" admin look (obsidian gradient rail, frosted topbar, hero header card, bento KPI cards, pill badges, glow, 14–18px radii) and rebuild the admin console as a dense, flat, tool-like interface. User feedback: the existing design "AI 味太冲", no big cards, no big rounded corners, full rewrite rather than incremental polish.

## Requirements

- Rewrite `public/css/vaultsso-admin.css` and `public/css/vaultsso-admin-pages.css` from scratch (not edits on top of the old rules).
- Rewrite the markup of all eight admin templates in `views/admin/` around the new layout; rewrite shell chrome markup in `public/js/shared/admin-shell.js`.
- Visual language: neutral light surfaces, hairline borders, radius ≤ 4px (except avatars/switch knobs), no gradients, no glow, no frosted glass, no decorative shadows (only menus/dialogs), no eyebrow pills, no icon tiles in stats, sober type (Inter, semibold not extra-bold), tabular numbers, monospace identifiers.
- Settings pages use a label-column / control-column layout instead of stacked cards; lists use tables or ruled rows instead of card grids.
- Preserve every element ID, `data-*` hook, `name`, form field, JS-generated class (`admin-status-*`, `napi-badge-*`, `napi-btn-*`, `admin-sort-*`, `admin-table-cell-user`, `admin-cell-*`, `admin-binding-*`, `admin-kv*`, `admin-log-*`, `admin-provider-*`, `admin-note-*`), routes and i18n keys used by page scripts and browser tests.
- Do not introduce new Tailwind utility classes (the generated `vaultsso-utilities.css` cannot be rebuilt locally); all new styling lives in the admin stylesheets.
- Bump the versioned CSS/JS URLs in every admin template.
- No local build/test; verification runs on GitHub Actions. Commit without assistant attribution, push to `main` so the image job publishes.

## Acceptance Criteria

- [ ] No gradients, glow shadows, backdrop blur or radius > 4px on admin surfaces (avatars/switches excepted).
- [ ] Shell (`/admin.html`) and every direct/embedded admin page render with the new chrome; collapse + mobile drawer + account menu + language switch still work.
- [ ] Users table keeps sort arrows (▲/▼ via `::before`), container-bounded horizontal scroll and no page-level horizontal overflow at 390px.
- [ ] Bindings page and user import dialog fit the viewport at 390px.
- [ ] All `check:browser` suites and backend checks pass on GitHub Actions; image build job succeeds on `main`.
