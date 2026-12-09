# Design — admin console rebuild

## Visual system ("ledger")

- Scoped tokens on `html[data-admin-shell], html[data-admin-page]`; base `--radius-*` tokens are overridden to 2–4px inside admin so Tailwind `rounded-*` and `napi-*` base rules collapse too.
- Palette: warm neutral page `#f3f3f0`, white surfaces, hairline rules `#e3e3de` / `#cfcfc8`, ink `#18181a`, muted `#6f6f69`, one cobalt accent `#1f4fbf`; semantic ok/warn/bad tints only for status.
- Type: Inter everywhere, 13px base, titles 18px/600, tabular numerals, monospace identifiers. Manrope extra-bold headings are dropped.
- No gradients, glows, blur, hover lifts, icon tiles or colored stat strips. Shadows only on the account menu and dialogs.

## Shell

- Light sidebar (220px, collapsible to 52px icon rail with dark square tooltips) on a sunken surface; active item is a white "sheet" with a hairline border and accent icon. Monogram brand mark instead of gradient logo + SSO pill.
- 48px white topbar: plain icon toggle, text breadcrumb (section / page), square segmented language switch, borderless account trigger with square avatar.
- Same breakpoints as before (drawer < 1024px) so collapse/drawer JS contracts stay valid.

## Pages

- Page header: title + one-line description + actions, closed by a hairline rule (no card, no eyebrow pill).
- Stats: one ruled strip with label/value cells (`.admin-stat-grid` / `.admin-stat`), no icons.
- Lists: toolbar lives inside the table panel; dense 13px rows, compact text-weight row actions.
- Clients: master–detail — ruled client rows (template rewritten, same `data-role`/`data-action` hooks) next to a fixed-width editor.
- Security: vertical section index on the left (`.admin-settings-index`, same anchors) + stacked sections; toggles become checkbox rows; audit log is a ruled feed.
- User detail: summary panel without cover banner, ruled key/value facts instead of stat cards, editor on the right.
- SMTP / bindings / import dialog restyled on the same primitives.

## Compatibility

- Keep every ID, data attribute, JS-written class name and i18n key. `admin-sort-arrow::before` keeps ▲/▼ content. `.napi-table-scroll` keeps `overflow-x: auto`; no element may widen the document at 390px.
- Only Tailwind utilities already present in `vaultsso-utilities.css` remain in markup; new layout uses admin classes.
