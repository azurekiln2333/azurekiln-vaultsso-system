# Brief: API documentation content (zh / en / zh-TW)

Active task: .trellis/tasks/12-10-admin-console-rebuild
Repo: D:\MyNewWebProjects\azurekiln-oauth2 (VaultSSO, OAuth2 / OIDC provider, Node + Express, server.js)

## Hard rules
- Do NOT run anything locally: no npm, no node, no tests, no builds, no syntax checks. CI on GitHub does all verification.
- Do NOT run git commit / push / checkout / stash. Another agent owns git.
- Do NOT touch: views/admin/**, views/docs/api.html, public/css/**, public/js/shared/**, public/js/pages/**. The UI is built by Claude.
- You work in a very long context. Read whole files. Read all of views/docs/api.html and every route in server.js that the docs describe. Do not guess endpoint behavior; verify it in server.js / services/*.js.

## Goal
Write the complete API documentation CONTENT as data. Claude renders it in a new docs page.
Three locales: `zh` (Simplified Chinese), `en` (English), `zh-TW` (Traditional Chinese, Taiwan wording).

Writing standard:
- Chinese (zh and zh-TW): follow E:\MyNewProjects\Skill\asd-ste100-skill-zh\SKILL.md (受控中文). Read the whole skill, including references/. Use "Strict" mode for steps, errors, parameter descriptions. Use "中文-顺" mode for overview paragraphs. One term = one meaning across the whole document. Keep one glossary and use it in all three locales.
- English: follow ASD-STE100 Simplified Technical English (active voice, one instruction per sentence, max 20 words per procedural sentence, no marketing words).
- zh-TW is a real Traditional Chinese localization (台灣用語: 伺服器, 使用者, 程式, 設定, 憑證…), not a character conversion.
- Same section ids, same order and same endpoints in all three locales.

## Output file (create it)
`public/js/docs/api-docs-content.js` — plain browser script, no modules, no imports:

```js
window.VaultApiDocs = {
  version: '2026-12',
  locales: {
    'zh':    { title: '...', intro: '...', sections: [ /* Section */ ] },
    'en':    { ... },
    'zh-TW': { ... }
  }
};
```

Section: `{ id: 'kebab-case-id', title: string, blocks: Block[], children?: Section[] }` (max 2 levels).

Block (only these types; all strings are plain text, NO HTML; inline code uses `backticks`):
- `{ type: 'p', text }`
- `{ type: 'list', ordered: boolean, items: string[] }`
- `{ type: 'note', tone: 'info' | 'warn', text }`
- `{ type: 'code', lang: 'http' | 'json' | 'bash' | 'js', code }`
- `{ type: 'table', columns: string[], rows: string[][] }`
- `{ type: 'endpoint', method: 'GET'|'POST'|'PUT'|'PATCH'|'DELETE', path, summary, auth, params?: [{ name, in: 'query'|'body'|'header'|'path'|'form', type, required: boolean, desc }], response?: { status: number, body: string } }`

Suggested structure (adjust to what the server really supports): overview; quick start (authorization code + PKCE flow step by step); discovery & JWKS; authorize endpoint; token endpoint (each grant type the server supports); userinfo; revocation / logout; scopes & claims table; error codes table; client registration notes (admin creates clients); security notes (PKCE S256, redirect URI exact match, token lifetimes); third-party login entry points if public. Use real paths and real parameter names from server.js.

## Report
When done, write `.trellis/tasks/12-10-admin-console-rebuild/research/pi-docs-report.md`: what you covered, the glossary (zh / en / zh-TW), and every place where server behavior was unclear.
