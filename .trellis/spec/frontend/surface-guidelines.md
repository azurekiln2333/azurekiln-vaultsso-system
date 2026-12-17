# Admin surfaces and compact authentication layouts

## Scope and owning files

Admin console styling lives in `public/css/vaultsso-admin.css` and the API docs page in `vaultsso-docs.css`; dedicated MFA styling lives in `vaultsso-mfa.css`. Shared palette, radius and spacing tokens live in `vaultsso-base.css`. Preserve JavaScript selectors, routes and field names when changing presentation.

## Admin background contract

Admin pages are now a single SPA document (see below); the iframe shell and per-page templates were removed. The shared `.vaultsso-page-surface` also styles the public API-docs page, so flatten admin through admin-owned hooks/stylesheets rather than changing that shared class globally.

```css
html[data-admin-app] body {
  background: var(--bg);
}
```

Use the full `background` shorthand or explicitly clear `background-image`; setting only `background-color` leaves shared gradient images visible. Keep white content panels, restrained token-based radii/borders, minimal shadows, compact controls and container-bounded scrolling for wide tables. Preserve access to full metadata when using truncation; do not hide columns or clip real content to force a numeric row height.

## Admin console (Vue SPA, 2026-12)

The admin console is one Vue single-page app. Design rules live in the reusable `admin-console-design` skill (`E:\MyNewProjects\Skill\admin-console-design\`); follow it for any admin change. History: the user rejected both the gradient/glow/bento "AI 味" look and a flat 2–4px "ledger" look.

- Entry `views/admin/index.html` (`html[data-admin-app]`); every admin URL serves it (`views/page-registry.js`, `isAdminAppPath` + `app.get(['/admin', '/admin/*'])` in `server.js`, same admin guard). Clean History-API paths `/admin/users`, `/admin/users/<id>`, `/admin/security/<tab>`; legacy `*.html` URLs are rewritten client-side in `public/js/admin/main.js`. No `#` routes.
- Runtime: vendored `public/js/vendor/vue-3.5.45.runtime.global.prod.js` + `htm-3.1.1-mini.umd.js`, native ES modules under `public/js/admin/` (`package.json` with `"type": "module"` so `node --check` parses them). No string templates are compiled, so the CSP (`script-src 'self'`) stays unchanged. No build step.
- Styling: single stylesheet `public/css/vaultsso-admin.css`. MD3 corners 4/8/12/16px, blue-white palette of the login/profile pages, new-api inset layout (header + sidebar on `--bg`, page content in one rounded white `.adm-inset`).
- Contracts used by browser tests: route marker `main#adminMain[data-admin-route]`; `#statusBar` always rendered (hidden when empty) with `admin-status-info|success|error`; sort headers `th[data-sort-column]` + `.admin-sort-arrow::before` ▲/▼; dialogs are Teleported to `body`, rendered only while open, and do not close on backdrop clicks.
- Do not put load-count or "click save" chatter into `#statusBar`; it carries action results and errors only.

## CSS cascade and cache contract

- Keep one authoritative component layer and a following responsive layer. Remove superseded declarations during local consolidation; avoid appended alignment blocks that shrink the card but retain oversized child heights, type or margins.
- For MFA, verify the heading, instructions, native input, decorative slots, primary action, recovery field, feedback and mobile rules as one layout. Keep localized text free to wrap and empty live-status regions free of visible layout space.
- Update versioned CSS/JS URLs in every affected template (`views/admin/index.html` loads the admin CSS and `main.js`; page modules are imported without query strings, so bump `main.js` when they change).
- Leave generated `vaultsso-utilities.css` alone unless utility usage changes; then rebuild through the existing CSS build script.

## Shared icon-font loading

All current templates load the same Material Symbols font, base CSS and deferred icon-font helper. Keep a compact hidden icon slot until the actual face successfully loads; failed or missing fonts must never expose English ligature names. Ordinary labels/actions stay visible. The critical CSS/JS belongs in packaged `/css` and `/js`, because font assets under `/assets` are supplied separately. Follow [Icon Font Loading](./icon-font-loading.md) for exact readiness, dynamic/iframe, failure and browser-evidence contracts.

## Turnstile form geometry

The shared login/registration page uses Cloudflare Turnstile's supported sizes. `compact` is 150×140; `flexible` is horizontal at 65px high with a 300px minimum width. Choose from the visible host's actual available width, rather than a viewport cutoff: use flexible at 300px or wider and compact only when the form genuinely cannot fit it. Keep the host's grid track shrinkable and allow sufficient form width at common 360/375/390px phone widths. Do not stretch, scale or clip the cross-origin iframe, or leave a mobile-only tall minimum-height reservation on a horizontal widget.

If the host crosses the supported-size boundary, recreate the widget and clear the old proof; preserve a valid token for same-size resizes. Hidden/inactive forms must not render widgets, and callbacks from removed instances must not restore a stale token. Scope mobile spacing changes to the auth page and bump its changed CSS/JS references.

`tests/turnstile-browser.cjs` uses simulated documented iframe geometry to check host/form/iframe fit at desktop and 390/375/360/320px, narrow fallback, resize/token lifecycle and existing login/registration behavior. Clearly distinguish this fixture from live Cloudflare verification. A geometry-free ordinary button mock cannot establish widget fit.

## Verification and common mistakes

Inspect actual before/after screenshots for shell and embedded/direct content, desktop and narrow mobile, supported locales, focus, errors and recovery mode. Assert page-specific ready markers so a login screen or unfinished shell is not mistaken for a reviewed admin page. Capture tall forms by scrolling or full-page images when needed.

Computed style/overflow measurements support review but cannot establish visual quality by themselves. Use existing browser smoke checks for navigation and focused behavior tests for authentication interactions; do not add persistent tests that merely repeat CSS declarations.

Wrong: flatten only the outer shell, or append a compact-panel override while the code row stays 80px tall.

Correct: paint both admin documents explicitly, and consolidate all MFA dimensions with the mobile layer after the base rules. See [Authentication Feedback](./auth-feedback.md) for the input and automatic-verification behavior contract.
