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

---

## Round 2 (2026-12-10, user feedback on the flat "ledger" build)

The square ledger look was rejected. New requirements:

- Corners follow the Material 3 scale (4 / 8 / 12 / 16px), "a little rounding", no pill buttons.
- Layout copies new-api's inset sidebar: header + sidebar on a tinted shell, page content inside one rounded white card.
- Colors match the login / profile pages (blue-white, primary #003d9b / #0052cc).
- Remove load-status chatter ("已加载 N 个用户…", "修改后点击…立即生效") and page descriptions.
- Counters become new-api style small stat chips; clicking a chip applies the matching filter.
- Users: chips 总用户 / 正常 / 封禁 / 已注销 / 管理员 / 筛选结果; filters 状态 (已启用 / 已禁用 / 已注销), 角色, 邮箱验证, 手机验证.
- Navigation must be fast: rewrite the admin as a Vue SPA (no iframe reloads). No hash in URLs: History-API paths `/admin/...`; legacy `*.html` URLs still work.
- 用户应用 page must be understandable at a glance.
- Apps: "新建" button opens a centered dialog with a blurred backdrop; outside clicks do not close it; details dialog; list view and card view (3 / 2 / 1 per row, responsive).
- Security: settings regrouped into horizontal tabs; each tab shows only its own settings.
- API docs page rebuilt in the same design, content in zh / en / zh-TW written to ASD-STE100 (Chinese: E:\MyNewProjects\Skill\asd-ste100-skill-zh).
- Package the design rules as a reusable skill for other projects.
- Work split: Claude builds all UI; pi workers (gpt-6.1-sol) do docs content, backend data, test updates and CI.

### Round 2 acceptance
- [ ] All admin URLs serve the SPA behind the admin guard; `/admin/*` paths have no `#`.
- [ ] `/api/users` returns `status`; erased accounts show as 已注销; identities load in one batched query.
- [ ] Browser suites updated for the SPA and green on GitHub Actions; image published from `main`.
