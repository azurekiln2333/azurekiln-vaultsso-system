// Plain documentation data. The page renderer owns markup and interactions.
window.VaultApiDocs = {
  version: '2026-12',
  locales: {
    zh: {
      title: 'VaultSSO API 文档',
      intro: '本文说明 VaultSSO 当前实现的 API。应用通过 OAuth 2.0 获取访问令牌，通过 OpenID Connect 获取用户身份。浏览器会话、OAuth 令牌和待完成验证凭据具有不同用途。',
      sections: [
        {
          id: 'overview', title: '概述', blocks: [
            { type: 'p', text: '示例使用 `https://sso.example.com`。请替换为部署的 `PUBLIC_BASE_URL`。该值也是令牌的 `iss`。路径不包含部署前缀。' },
            { type: 'table', columns: ['凭据', '用途', '传递方式'], rows: [
              ['客户端密钥', '证明应用身份。所有令牌授权都需要此凭据。', '`Authorization: Basic ...` 或请求正文'],
              ['访问令牌', '调用获准的资源接口。', '`Authorization: Bearer ACCESS_TOKEN`'],
              ['浏览器会话', '访问个人资料和管理接口。', 'HttpOnly `session` Cookie'],
              ['待完成验证凭据', '继续当前登录验证。不是访问令牌。', '`X-Oidc-Pending`、`pending_token` 或 `oidc_pending` Cookie']
            ] },
            { type: 'note', tone: 'warn', text: '当前实现没有免密钥的公共客户端模式。PKCE 不能替代客户端密钥。请让可信应用服务器完成令牌交换。不要把密钥放入网页或原生应用。' },
            { type: 'p', text: '接口接受 JSON 或表单时，参数名保持不变。下文的 OAuth POST 示例使用表单。浏览器账号写请求另受同源限制。' },
            { type: 'note', tone: 'info', text: '当前实现仅支持授权码响应。它不支持隐式授权、密码令牌授权、设备授权或动态客户端注册。' },
            { type: 'p', text: '响应示例可能节选字段。示例保留服务器原始消息，不随文档语言翻译。`scope` 使用空格分隔，数组配置的分隔规则另见客户端章节。' },
            { type: 'p', text: '授权码是供应用交换令牌的单次凭据。刷新令牌用于更新访问令牌。ID Token 证明登录用户的身份。权限范围限定授权，声明承载身份数据。' },
            { type: 'p', text: '多因素认证（MFA）要求额外身份验证。TOTP 是验证器按时间生成的动态验证码。JWKS 是 JWT 签名公钥的集合。' },
            { type: 'p', text: '普通 JSON 和表单正文上限为 100 KiB。表单最多接受 100 个参数。用户导入单独使用 10 MiB 上限。' }
          ]
        },
        {
          id: 'quick-start', title: '快速开始：授权码与 PKCE', blocks: [
            { type: 'list', ordered: true, items: [
              '请让管理员创建客户端。',
              '请保存客户端 ID 和密钥。',
              '请为本次请求生成 PKCE 参数。',
              '请生成随机的 `state` 和 `nonce`。',
              '请在浏览器中打开授权地址。',
              '请在回调中检查 `state`。',
              '请在应用服务器上交换授权码。',
              '请验证 ID Token 的签名和声明。',
              '请用访问令牌调用 UserInfo。'
            ] }
          ], children: [
            { id: 'quick-start-pkce', title: '生成 PKCE 参数', blocks: [
              { type: 'p', text: 'PKCE 将授权码绑定到本次随机原文。`code_verifier` 是该原文。`code_challenge` 是它的 SHA-256 摘要。请使用无填充的 base64url 编码。' },
              { type: 'code', lang: 'js', code: 'const base64url = bytes => btoa(String.fromCharCode(...bytes))\n  .replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/, "");\nconst verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));\nconst digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));\nconst challenge = base64url(new Uint8Array(digest));\nconst state = base64url(crypto.getRandomValues(new Uint8Array(32)));\nconst nonce = base64url(crypto.getRandomValues(new Uint8Array(32)));' },
              { type: 'note', tone: 'warn', text: '此代码是集成示例，不会在文档中执行。请按登录事务保存原文、`state` 和 `nonce`。每次登录都应生成新值。不要复制固定的摘要。' }
            ] },
            { id: 'quick-start-exchange', title: '请求、回调和交换', blocks: [
              { type: 'code', lang: 'http', code: 'GET /oauth2/authorize?response_type=code&client_id=YOUR_CLIENT_ID&redirect_uri=https%3A%2F%2Fapp.example.com%2Fcallback&scope=openid%20profile%20email%20offline_access&state=RANDOM_STATE&nonce=RANDOM_NONCE&code_challenge=GENERATED_S256_CHALLENGE&code_challenge_method=S256 HTTP/1.1\nHost: sso.example.com' },
              { type: 'p', text: '登录成功后，浏览器返回注册的回调地址。查询参数包含 `code`。请求含非空 `state` 时，回调也包含该值。' },
              { type: 'code', lang: 'http', code: 'POST /oauth2/token HTTP/1.1\nHost: sso.example.com\nAuthorization: Basic BASE64_OF_ENCODED_CLIENT_ID_COLON_ENCODED_SECRET\nContent-Type: application/x-www-form-urlencoded\n\ngrant_type=authorization_code&code=AUTHORIZATION_CODE&redirect_uri=https%3A%2F%2Fapp.example.com%2Fcallback&code_verifier=ORIGINAL_CODE_VERIFIER' },
              { type: 'p', text: '示例中的 `GENERATED_S256_CHALLENGE` 是占位符。有效摘要必须恰好为 43 个字符。授权码只能使用一次，有效期为 5 分钟。' },
              { type: 'list', ordered: true, items: [
                '请按 JWT 头部的 `kid` 选择 JWKS 公钥。',
                '请只接受 `RS256` 签名。',
                '请检查 `iss` 是否为部署地址。',
                '请检查 `aud` 是否为客户端 ID。',
                '请检查 `exp`。',
                '请检查本次请求的 `nonce`。',
                '请检查 UserInfo 与 ID Token 的 `sub` 一致。'
              ] }
            ] }
          ]
        },
        {
          id: 'discovery', title: '发现文档与公钥', blocks: [
            { type: 'endpoint', method: 'GET', path: '/.well-known/openid-configuration', summary: '读取 OpenID Connect 元数据。', auth: '公开。' },
            { type: 'endpoint', method: 'GET', path: '/.well-known/oauth-authorization-server', summary: '读取 OAuth 授权服务器元数据。两个发现路径返回相同对象。', auth: '公开。' },
            { type: 'endpoint', method: 'GET', path: '/.well-known/jwks.json', summary: '读取 RSA 公共签名密钥。响应包含当前公钥和配置保留的旧公钥。', auth: '公开。', response: { status: 200, body: '{ "keys": [{ "kty": "RSA", "kid": "KEY_ID", "use": "sig", "alg": "RS256", "n": "PUBLIC_MODULUS", "e": "AQAB" }] }' } },
            { type: 'code', lang: 'json', code: '{\n  "issuer": "https://sso.example.com",\n  "authorization_endpoint": "https://sso.example.com/oauth2/authorize",\n  "token_endpoint": "https://sso.example.com/oauth2/token",\n  "userinfo_endpoint": "https://sso.example.com/oauth2/userinfo",\n  "jwks_uri": "https://sso.example.com/.well-known/jwks.json",\n  "response_types_supported": ["code"],\n  "grant_types_supported": ["authorization_code", "refresh_token", "client_credentials"],\n  "token_endpoint_auth_methods_supported": ["client_secret_basic", "client_secret_post"],\n  "code_challenge_methods_supported": ["S256"],\n  "scopes_supported": ["openid", "profile", "email", "phone", "roles", "offline_access"]\n}' },
            { type: 'note', tone: 'info', text: '上例节选元数据字段。完整响应还包含内省、撤销和文档地址。当前 `claims_supported` 未列出扩展声明 `description`、`role` 和 `isAdmin`。实际声明见下表。' }
          ]
        },
        {
          id: 'authorization', title: '授权入口', blocks: [
            { type: 'endpoint', method: 'GET', path: '/oauth2/authorize', summary: '开始授权码流程。有效会话可直接获取授权码。其他请求显示登录页。', auth: '公开。已有登录通过会话 Cookie 识别。', params: [
              { name: 'client_id', in: 'query', type: 'string', required: false, desc: 'OAuth 流程必填。须与 `redirect_uri` 一起提供。' },
              { name: 'redirect_uri', in: 'query', type: 'string', required: false, desc: 'OAuth 流程必填。须与已注册地址完全一致。' },
              { name: 'response_type', in: 'query', type: 'string', required: false, desc: '仅接受 `code`。省略时使用 `code`。' },
              { name: 'scope', in: 'query', type: 'string', required: false, desc: '用空格分隔。省略或空白时使用 `openid`。每项须获客户端配置允许。' },
              { name: 'state', in: 'query', type: 'string', required: false, desc: '客户端生成的关联值。最长 2048 个字符。请检查回调值。' },
              { name: 'nonce', in: 'query', type: 'string', required: false, desc: '客户端生成的 ID Token 关联值。最长 255 个字符。' },
              { name: 'code_challenge', in: 'query', type: 'string', required: false, desc: '默认必填。S256 摘要须匹配 `[A-Za-z0-9_-]{43}`。' },
              { name: 'code_challenge_method', in: 'query', type: 'string', required: false, desc: '发送摘要时必填。仅接受 `S256`。' },
              { name: 'response_mode', in: 'query', type: 'string', required: false, desc: '仅支持省略或 `query`。' }
            ] },
            { type: 'p', text: '省略 `client_id` 和 `redirect_uri` 时，入口只用于网关登录。它不会产生 OAuth 授权码。当前没有单独的用户同意步骤。' },
            { type: 'note', tone: 'warn', text: '服务器不支持 `prompt`、`max_age` 或非 `query` 响应模式。它拒绝这些 OAuth 请求。不要依赖 `prompt=login` 强制重新登录。' },
            { type: 'p', text: '客户端默认要求 PKCE。管理员可设 `requirePkce: false`。此时应同时省略两个 PKCE 参数。发送任一参数时，服务器仍要求完整的 S256 参数对。' },
            { type: 'endpoint', method: 'POST', path: '/oauth2/authorize', summary: '验证本地账号密码。成功结果可能仍要求验证码或邮箱验证。', auth: '同源请求。支持 JSON 或 URL 编码表单。无客户端密钥要求。', params: [
              { name: 'username', in: 'body', type: 'string', required: true, desc: '用户名或邮箱。最长 255 个字符。' },
              { name: 'password', in: 'body', type: 'string', required: true, desc: '当前密码。最多 72 个 UTF-8 字节。' },
              { name: 'session_days', in: 'body', type: 'integer', required: false, desc: 'JSON 接受 `1`、`7` 或 `14`。省略时使用 `1`。表单接受对应的精确字符串。' },
              { name: 'totp_code', in: 'body', type: 'string', required: false, desc: '直接验证用的 TOTP 验证码或恢复码。' },
              { name: 'email_code', in: 'body', type: 'string', required: false, desc: '直接验证用的登录邮箱验证码。它不能跳过强制邮箱验证步骤。' },
              { name: 'captcha_id', in: 'body', type: 'string', required: false, desc: '图形验证码 ID。要求图形验证码时提供。' },
              { name: 'captcha_code', in: 'body', type: 'string', required: false, desc: '图形验证码答案。要求图形验证码时提供。' },
              { name: 'captcha_surface', in: 'body', type: 'string', required: false, desc: '网页 Turnstile 验证使用 `web`。' },
              { name: 'turnstile_response', in: 'body', type: 'string', required: false, desc: 'Turnstile 凭据。该验证方式启用时提供。' }
            ], response: { status: 200, body: '{ "redirect": "https://app.example.com/callback?code=AUTHORIZATION_CODE&state=RANDOM_STATE" }' } },
            { type: 'p', text: 'POST 的 OAuth 参数与 GET 相同，但放在正文中。请保留原始 `state`、`nonce` 和 PKCE 参数。未使用 PKCE 时，不要提交空的 PKCE 字段。' },
            { type: 'endpoint', method: 'GET', path: '/oauth2/consent', summary: '旧版转发路径。把字符串查询参数转发到授权入口，不显示独立同意页面。', auth: '公开。目标授权入口执行验证。' },
            { type: 'p', text: '普通成功响应给出 `redirect`。待完成验证响应给出 `mfa_url` 和 `pending_token`。HTTP 200 不一定表示登录完成。' }
          ], children: [
            { id: 'account-discovery', title: '账号发现', blocks: [
              { type: 'endpoint', method: 'POST', path: '/oauth2/authorize', summary: '读取账号的下一步。此分支不登录、不发邮件，也不创建凭据。', auth: '同源 JSON 请求。', params: [
                { name: 'discover_account', in: 'body', type: 'boolean', required: true, desc: '必须是 JSON 布尔值 `true`。' },
                { name: 'username', in: 'body', type: 'string', required: true, desc: '用户名或邮箱。最长 255 个字符。可附原始 OAuth 参数。' }
              ], response: { status: 200, body: '{ "next": "set_password", "email_masked": "al***@example.com" }' } },
              { type: 'table', columns: ['结果', '含义'], rows: [
                ['`password`', '账号有本地密码，或输入匹配多个账号。'],
                ['`set_password`', '账号没有密码，但有可用邮箱。仅此结果附邮箱掩码。'],
                ['`contact_admin`', '账号没有密码，也没有可用邮箱。'],
                ['404 `account_not_found`', '用户名和邮箱都没有匹配账号。']
              ] },
              { type: 'p', text: '账号锁定、封禁和 OAuth 参数错误仍可先返回。账号发现不是身份凭据。它不替代密码或邮箱证明。' }
            ] },
            { id: 'verification-probe', title: '原生客户端验证探测', blocks: [
              { type: 'endpoint', method: 'POST', path: '/oauth2/authorize', summary: '验证密码后，读取后续验证要求。不会创建待完成验证凭据。', auth: '与密码登录相同的同源边界。', params: [
                { name: 'check_verification', in: 'body', type: 'boolean', required: true, desc: '必须是 JSON 布尔值 `true`。' },
                { name: 'username', in: 'body', type: 'string', required: true, desc: '用户名或邮箱。' },
                { name: 'password', in: 'body', type: 'string', required: true, desc: '当前密码。可附原始 OAuth 参数。' }
              ], response: { status: 200, body: '{ "verification_required": true, "factor": "totp", "code_sent": false, "captcha_required": false, "captcha_provider": "image" }' } },
              { type: 'note', tone: 'info', text: '探测会消耗密码尝试次数。可选邮箱因子可能发邮件。强制邮箱验证步骤不会在此发邮件。最终登录仍须通过全部验证。' }
            ] }
          ]
        },
        {
          id: 'tokens', title: '令牌端点', blocks: [
            { type: 'p', text: '下列三种授权都调用 `POST /oauth2/token`。它们都要求有效且启用的客户端凭据。服务器支持 JSON 和 URL 编码表单。' },
            { type: 'table', columns: ['认证方法', '发送方式'], rows: [
              ['`client_secret_basic`', '先分别表单编码 ID 和密钥。请用冒号连接两者。请对结果做 Base64 编码。请发送 `Authorization: Basic ...`。'],
              ['`client_secret_post`', '在正文中发送 `client_id` 和 `client_secret`。']
            ] },
            { type: 'note', tone: 'warn', text: '请只使用一种客户端认证方法。Basic 请求不得再带正文 `client_secret`。生产环境要求密钥至少为 32 字节。' }
          ], children: [
            { id: 'grant-authorization-code', title: '授权码授权', blocks: [
              { type: 'endpoint', method: 'POST', path: '/oauth2/token', summary: '用单次授权码交换令牌。', auth: '客户端密钥认证。', params: [
                { name: 'grant_type', in: 'form', type: 'string', required: true, desc: '固定为 `authorization_code`。' },
                { name: 'code', in: 'form', type: 'string', required: true, desc: '本次回调的授权码。' },
                { name: 'redirect_uri', in: 'form', type: 'string', required: true, desc: '须与签发授权码时的回调地址完全一致。' },
                { name: 'code_verifier', in: 'form', type: 'string', required: false, desc: '授权码包含 PKCE 摘要时必填。须为原始的 43–128 个字符。允许 `[A-Za-z0-9._~-]`。' }
              ], response: { status: 200, body: '{\n  "access_token": "ACCESS_TOKEN",\n  "token_type": "Bearer",\n  "expires_in": 3600,\n  "scope": "openid profile email offline_access",\n  "id_token": "ID_TOKEN",\n  "refresh_token": "REFRESH_TOKEN"\n}' } },
              { type: 'p', text: '只有 `openid` 授权会返回 `id_token`。初次交换仅在授权含 `offline_access` 时返回 `refresh_token`。示例时长是默认值。' },
              { type: 'p', text: '授权码保存签发时的 PKCE 要求。后来关闭客户端 PKCE，不会取消该授权码的原文检查。令牌请求不能扩大授权码的权限范围。' }
            ] },
            { id: 'grant-refresh-token', title: '刷新令牌授权', blocks: [
              { type: 'endpoint', method: 'POST', path: '/oauth2/token', summary: '交换刷新令牌。每次成功都替换刷新令牌。', auth: '原客户端的密钥认证。', params: [
                { name: 'grant_type', in: 'form', type: 'string', required: true, desc: '固定为 `refresh_token`。' },
                { name: 'refresh_token', in: 'form', type: 'string', required: true, desc: '尚未使用的当前刷新令牌。' },
                { name: 'scope', in: 'form', type: 'string', required: false, desc: '省略时保留原权限范围。新值只能缩小原授权，且仍须获客户端配置允许。' }
              ], response: { status: 200, body: '{ "access_token": "NEW_ACCESS_TOKEN", "refresh_token": "NEW_REFRESH_TOKEN", "token_type": "Bearer", "expires_in": 3600, "scope": "openid profile" }' } },
              { type: 'code', lang: 'http', code: 'POST /oauth2/token HTTP/1.1\nAuthorization: Basic CLIENT_CREDENTIALS\nContent-Type: application/x-www-form-urlencoded\n\ngrant_type=refresh_token&refresh_token=CURRENT_REFRESH_TOKEN' },
              { type: 'note', tone: 'warn', text: '请原子保存新的刷新令牌。旧值只能成功使用一次。当前刷新响应不返回 ID Token。即使缩小后不含 `offline_access`，服务器仍返回新刷新令牌。' }
            ] },
            { id: 'grant-client-credentials', title: '客户端凭据授权', blocks: [
              { type: 'endpoint', method: 'POST', path: '/oauth2/token', summary: '为应用自身签发访问令牌。此授权不代表用户。', auth: '客户端密钥认证。', params: [
                { name: 'grant_type', in: 'form', type: 'string', required: true, desc: '固定为 `client_credentials`。' },
                { name: 'scope', in: 'form', type: 'string', required: false, desc: '用空格分隔已注册的服务权限范围。省略时使用空范围。' }
              ], response: { status: 200, body: '{ "access_token": "SERVICE_ACCESS_TOKEN", "token_type": "Bearer", "expires_in": 3600, "scope": "YOUR_SERVICE_SCOPE" }' } },
              { type: 'code', lang: 'http', code: 'POST /oauth2/token HTTP/1.1\nAuthorization: Basic CLIENT_CREDENTIALS\nContent-Type: application/x-www-form-urlencoded\n\ngrant_type=client_credentials&scope=YOUR_SERVICE_SCOPE' },
              { type: 'p', text: '此授权不返回刷新令牌或 ID Token。服务器拒绝 `openid`、`profile`、`email`、`roles` 和 `offline_access`。' },
              { type: 'note', tone: 'info', text: '当前拒绝列表没有包含 `phone`。注册允许时，它可能出现在服务令牌的范围中。但这不提供用户手机号，也不允许调用 UserInfo。' }
            ] }
          ]
        },
        {
          id: 'userinfo', title: 'UserInfo', blocks: [
            { type: 'endpoint', method: 'GET', path: '/oauth2/userinfo', summary: '读取当前用户的获准声明。仅支持 GET。', auth: '用户访问令牌。令牌须包含 `openid`。', params: [
              { name: 'Authorization', in: 'header', type: 'string', required: true, desc: '固定前缀为 `Bearer `。后接访问令牌。' }
            ], response: { status: 200, body: '{ "sub": "USER_ID", "name": "Alice", "preferred_username": "alice", "username": "alice", "picture": "", "description": "", "updated_at": 1796860800, "email": "alice@example.com", "email_verified": true }' } },
            { type: 'p', text: '示例要求 `openid profile email`。服务器检查令牌签名、数据库记录、有效期和客户端状态。已撤销或禁用客户端的令牌不能使用。' },
            { type: 'p', text: '响应只返回对应权限范围的声明。没有存储号码时，即使请求 `phone`，响应也不包含手机号声明。请用 `sub` 标识用户，不要用邮箱作为稳定主键。' }
          ]
        },
        {
          id: 'token-control', title: '内省、撤销和退出', blocks: [
            { type: 'endpoint', method: 'POST', path: '/oauth2/introspect', summary: '检查本客户端访问令牌的当前状态。', auth: '客户端密钥认证。', params: [
              { name: 'token', in: 'form', type: 'string', required: true, desc: '待检查的访问令牌。' }
            ], response: { status: 200, body: '{ "active": true, "sub": "USER_OR_CLIENT_ID", "aud": "YOUR_CLIENT_ID", "scope": "openid profile", "exp": 1796864400, "iat": 1796860800 }' } },
            { type: 'p', text: '无效、过期、其他客户端或不可用用户的令牌返回 `{ "active": false }`。此端点不内省刷新令牌。当前实现不使用 `token_type_hint`。' },
            { type: 'endpoint', method: 'POST', path: '/oauth2/revoke', summary: '撤销本客户端的一个访问令牌或刷新令牌。', auth: '客户端密钥认证。', params: [
              { name: 'token', in: 'form', type: 'string', required: true, desc: '待撤销的访问令牌或刷新令牌。' }
            ] },
            { type: 'p', text: '撤销成功返回 HTTP 200，正文为空。无效令牌或其他客户端令牌也返回相同结果。撤销一个令牌不会自动撤销另一类令牌。' },
            { type: 'endpoint', method: 'GET', path: '/oauth2/logout', summary: '退出当前网关浏览器会话。成功返回 HTTP 302。', auth: '可选会话 Cookie。', params: [
              { name: 'redirect', in: 'query', type: 'string', required: false, desc: '仅接受配置白名单内的绝对地址。默认返回 `/oauth2/authorize`。' }
            ] },
            { type: 'note', tone: 'warn', text: '退出不会撤销 OAuth 访问令牌或刷新令牌。它也不是 OIDC RP-Initiated Logout 端点。不要发送 `id_token_hint` 或 `post_logout_redirect_uri` 并期待标准行为。' },
            { type: 'p', text: '`LOGOUT_REDIRECT_HOSTS` 允许指定主机及其子域。未配置时不跳转外站。目标须使用 HTTPS，本机地址可使用 HTTP。退出也会移除当前浏览器账号条目。' }
          ]
        },
        {
          id: 'scopes-claims', title: '权限范围与声明', blocks: [
            { type: 'table', columns: ['权限范围', '声明或行为'], rows: [
              ['`openid`', '签发 ID Token。允许用户访问令牌调用 UserInfo。基础用户声明是 `sub`。'],
              ['`profile`', '`name`、`preferred_username`、`username`、`picture`、`description`、`updated_at`。'],
              ['`email`', '`email` 和 `email_verified`。地址可能是 `@users.invalid` 占位值。'],
              ['`phone`', '存在存储号码时返回 `phone_number` 和 `phone_number_verified`。号码使用 E.164。'],
              ['`roles`', '扩展声明 `role` 和 `isAdmin`。仅用于明确获准的客户端。'],
              ['`offline_access`', '允许初次授权码交换返回刷新令牌。'],
              ['自定义服务权限范围', '管理员在客户端配置中明确允许。它不会自动增加用户声明。']
            ] },
            { type: 'p', text: '用户声明用于 UserInfo 和初次 ID Token。访问令牌包含 `sub`、`type`、`iss`、`aud`、`scope`、`jti`、`iat`、`exp` 和 `grant_type`。它不复制整份用户资料。' },
            { type: 'p', text: '`updated_at`、`iat` 和 `exp` 使用 Unix 秒。`email_verified`、`phone_number_verified` 和 `isAdmin` 是布尔值。`role` 的值为 `user` 或 `admin`。' },
            { type: 'note', tone: 'warn', text: '不要仅凭 JWT 解码结果判断令牌有效。JWT 签名不能反映数据库撤销状态。需要即时撤销检查时，请调用本客户端的内省端点。' }
          ]
        },
        {
          id: 'local-auth', title: '注册、验证码和密码', blocks: [
            { type: 'endpoint', method: 'GET', path: '/api/auth/config', summary: '读取登录能力和当前密码长度要求。', auth: '公开。', params: [
              { name: 'surface', in: 'query', type: 'string', required: false, desc: '网页使用 `web`。其他请求使用图形验证码配置。' },
              { name: 'client_id', in: 'query', type: 'string', required: false, desc: '用于应用级注册策略。' }
            ], response: { status: 200, body: '{ "captchaLogin": false, "captchaRegister": false, "captchaProvider": "image", "turnstileSiteKey": "", "loginEmailCode": false, "registrationEnabled": true, "registrationDisabledReason": "", "passwordMinLength": 12 }' } },
            { type: 'endpoint', method: 'GET', path: '/api/captcha', summary: '获取单次图形验证码。有效期为 5 分钟。', auth: '公开。', response: { status: 200, body: '{ "id": "CAPTCHA_ID", "image": "data:image/png;base64,PNG_BYTES", "expiresInMinutes": 5 }' } },
            { type: 'p', text: '新密码默认至少 12 个字符。管理员可把最小长度设为 12–64。服务器还检查常见密码、可选字母数字组合和 72 字节上限。配置值不是完整密码规则。' },
            { type: 'endpoint', method: 'POST', path: '/api/email-verification/send', summary: '发送注册、密码重置或首次密码设置验证码。', auth: '同源请求。', params: [
              { name: 'purpose', in: 'body', type: 'string', required: true, desc: '仅接受 `register` 或 `password_reset`。' },
              { name: 'email', in: 'body', type: 'string', required: false, desc: '邮箱模式必填。不得与 `username` 同时存在。' },
              { name: 'username', in: 'body', type: 'string', required: false, desc: '首次设置模式必填。`purpose` 须为 `password_reset`。目的邮箱取自账号记录。' },
              { name: 'client_id', in: 'body', type: 'string', required: false, desc: '用于应用级注册策略。' }
            ], response: { status: 200, body: '{ "message_key": "email_code.sent", "message": "验证码已发送", "deliveryMode": "smtp" }' } },
            { type: 'p', text: '未知重置邮箱和未知首次设置账号返回通用确认。此确认不保证邮件已发送。验证码默认有效 10 分钟。相同用途和邮箱的发送间隔为 60 秒。' },
            { type: 'endpoint', method: 'POST', path: '/oauth2/register', summary: '用注册邮箱验证码创建账号。成功后建立一天的浏览器会话。', auth: '同源请求。全局及应用级策略须允许注册。', params: [
              { name: 'email', in: 'body', type: 'string', required: true, desc: '有效的 ASCII 邮箱地址。' },
              { name: 'email_code', in: 'body', type: 'string', required: true, desc: '六位注册验证码。兼容别名为 `verification_code`。' },
              { name: 'password', in: 'body', type: 'string', required: true, desc: '符合当前密码规则的新密码。' },
              { name: 'confirm_password', in: 'body', type: 'string', required: false, desc: '非空时必须与密码一致。' },
              { name: 'username', in: 'body', type: 'string', required: false, desc: '显式非空值限 1–255 个 ASCII 字母、数字或下划线。不允许首尾空白。' },
              { name: 'name', in: 'body', type: 'string', required: false, desc: '显示名称。可使用中文。' }
            ], response: { status: 200, body: '{ "redirect": "/profile", "message_key": "auth.login_success", "message": "登录成功" }' } },
            { type: 'p', text: '省略或空白用户名时，服务器使用邮箱。注册也接受原始 OAuth 参数及要求的 CAPTCHA 参数。无 OAuth 参数时返回个人资料地址。' },
            { type: 'note', tone: 'warn', text: '注册接口在创建账号和会话之后才生成 OAuth 响应。请先检查授权参数。错误响应不保证没有创建账号。' },
            { type: 'endpoint', method: 'POST', path: '/api/password-reset', summary: '重置密码，或给无密码账号设置首个密码。成功不会登录。', auth: '同源请求及匹配用途的邮箱验证码。', params: [
              { name: 'email', in: 'body', type: 'string', required: false, desc: '通用重置模式必填。不得与 `username` 同时存在。' },
              { name: 'username', in: 'body', type: 'string', required: false, desc: '首次设置模式必填。账号必须仍没有本地密码。' },
              { name: 'email_code', in: 'body', type: 'string', required: true, desc: '`password_reset` 验证码。兼容别名为 `verification_code`。' },
              { name: 'password', in: 'body', type: 'string', required: true, desc: '符合当前密码规则的新密码。' },
              { name: 'confirm_password', in: 'body', type: 'string', required: false, desc: '非空时必须与密码一致。' }
            ], response: { status: 200, body: '{ "message_key": "auth.password_reset.updated", "message": "密码已重置，请使用新密码登录" }' } },
            { type: 'p', text: '首次设置模式每次重新读取账号邮箱。已有密码时返回 409。成功设置或重置后，服务器撤销该账号的会话和 OAuth 凭据。' },
            { type: 'note', tone: 'info', text: '客户端 ID 以 `qfli` 开头时，邮箱新建账号流程关闭。大小写不影响此判断。现有账号的密码重置和首次设置不受此注册限制。' }
          ]
        },
        {
          id: 'login-continuation', title: '继续登录验证', blocks: [
            { type: 'p', text: '本地密码登录先检查密码和要求的 CAPTCHA。启用 TOTP 时，服务器先验证 TOTP。邮箱缺失或未验证时，还须完成邮箱验证步骤。可选邮箱因子不替代这些步骤。' },
            { type: 'endpoint', method: 'GET', path: '/oauth2/mfa', summary: '显示有效待完成登录的验证页面。无有效凭据时返回登录入口。', auth: '待完成验证凭据，通常来自 Cookie。' },
            { type: 'endpoint', method: 'GET', path: '/api/v1/auth/oauth/oidc/pending', summary: '读取当前待完成验证的状态。', auth: '`X-Oidc-Pending` 或 `oidc_pending` Cookie。', response: { status: 200, body: '{ "factor": "email_verify", "email": "al***@example.com", "login_url": "/oauth2/authorize", "email_gate": "verify", "mail_version": 0, "code_sent": false, "retry_after": 0 }' } },
            { type: 'table', columns: ['`factor`', '下一步'], rows: [
              ['`totp`', '提交 TOTP 验证码或单次恢复码。'],
              ['`email`', '提交服务器发送的登录邮箱验证码。'],
              ['`email_bind`', '先发送到新的可用邮箱，再提交验证码。'],
              ['`email_verify`', '先发送到账号的现有邮箱，再提交验证码。']
            ] },
            { type: 'endpoint', method: 'POST', path: '/api/v1/auth/oauth/oidc/email/send', summary: '为密码登录的强制邮箱步骤发送验证码。', auth: '待完成验证凭据。允许无浏览器来源头的机器请求。', params: [
              { name: 'X-Oidc-Pending', in: 'header', type: 'string', required: false, desc: '待完成验证凭据。也可使用正文 `pending_token` 或 Cookie。' },
              { name: 'expected_mail_version', in: 'body', type: 'integer', required: true, desc: '当前 `mail_version`。必须为非负 JSON 整数。' },
              { name: 'email', in: 'body', type: 'string', required: false, desc: '`email_bind` 时必填。`email_verify` 使用当前账号邮箱。' }
            ], response: { status: 200, body: '{ "sent": true, "email_gate": "verify", "email": "al***@example.com", "mail_version": 1, "code_sent": true, "retry_after": 60, "pending_token": "PENDING_TOKEN", "pending_header": "X-Oidc-Pending" }' } },
            { type: 'endpoint', method: 'POST', path: '/api/v1/auth/oauth/oidc/complete', summary: '完成当前验证码步骤。结果可能进入下一步。', auth: '待完成验证凭据。不是用户访问令牌。', params: [
              { name: 'X-Oidc-Pending', in: 'header', type: 'string', required: false, desc: '推荐的无 Cookie 传递方式。' },
              { name: 'pending_token', in: 'body', type: 'string', required: false, desc: '请求头的替代方式。缺少两者时使用 Cookie。' },
              { name: 'code', in: 'body', type: 'string', required: true, desc: '当前步骤的验证码或恢复码。' },
              { name: 'expected_mail_version', in: 'body', type: 'integer', required: false, desc: '强制邮箱步骤必填。须等于最近发送结果的版本。' }
            ], response: { status: 200, body: '{ "redirect": "/oauth2/authorize?client_id=YOUR_CLIENT_ID&redirect_uri=REGISTERED_URI" }' } },
            { type: 'code', lang: 'http', code: 'POST /api/v1/auth/oauth/oidc/complete HTTP/1.1\nX-Oidc-Pending: PENDING_TOKEN\nContent-Type: application/json\n\n{ "code": "123456" }' },
            { type: 'list', ordered: true, items: [
              '请读取当前 `factor`。',
              '邮箱步骤请先手动发送验证码。',
              '请保存发送结果的 `mail_version`。',
              '请提交当前步骤的验证码。',
              '出现 `next_step: true` 时，请保存新凭据。',
              '请继续处理新的验证步骤。',
              '最终成功后，请使用响应的 `redirect`。'
            ] },
            { type: 'p', text: '本地 OAuth 登录完成验证后，通常返回授权入口。浏览器继续 GET 该地址才得到授权码。华为和原生手机号 OAuth 流程可直接返回 `authorization_code`。' },
            { type: 'note', tone: 'warn', text: '凭据通常最多有效 5 分钟。密码流程的后续步骤不会延长原期限。每个待完成步骤最多接受 5 次验证尝试。账号安全信息变化会使旧凭据失效。' },
            { type: 'p', text: '重发邮箱验证码会更新版本。旧版本返回 409。发送失败也可能推进版本。请从失败响应或 pending 接口读取新状态。完成请求不能更改保存的登录时长。' }
          ]
        },
        {
          id: 'external-login', title: '外部 OIDC 与天翼账号', blocks: [
            { type: 'endpoint', method: 'GET', path: '/api/v1/auth/oauth/oidc/config', summary: '读取启用的外部登录入口。响应不含提供方密钥。', auth: '公开。', response: { status: 200, body: '{ "enabled": true, "providerName": "Example", "loginUrl": "https://sso.example.com/api/v1/auth/oauth/oidc/login?provider=example", "providers": [{ "key": "example", "providerName": "Example", "loginUrl": "https://sso.example.com/api/v1/auth/oauth/oidc/login?provider=example" }] }' } },
            { type: 'endpoint', method: 'GET', path: '/api/v1/auth/oauth/oidc/login', summary: '跳转到已配置的 OIDC 或天翼登录页。', auth: '登录公开。绑定和合并要求同源的有效会话。', params: [
              { name: 'provider', in: 'query', type: 'string', required: false, desc: '提供方 key。多提供方部署应明确指定。' },
              { name: 'return_to', in: 'query', type: 'string', required: false, desc: '完成后的同源绝对路径。默认 `/profile`。不允许 `//` 外站地址。' },
              { name: 'intent', in: 'query', type: 'string', required: false, desc: '普通登录省略。管理操作使用 `link` 或 `merge`。' },
              { name: 'session_days', in: 'query', type: 'string', required: false, desc: '精确值 `1`、`7` 或 `14`。默认 `1`。' },
              { name: 'client_id', in: 'query', type: 'string', required: false, desc: '网关应用的注册策略上下文。它本身不启动网关 OAuth 授权。' }
            ] },
            { type: 'p', text: '要继续网关 OAuth 流程，请让 `return_to` 指向带完整参数的同源授权入口。请对整个路径做 URL 编码。提供方自己的 `state` 和 `nonce` 由网关生成。' },
            { type: 'endpoint', method: 'GET', path: '/api/v1/auth/oauth/oidc/callback', summary: '处理提供方回调。不是应用自己的回调地址。', auth: '匹配的签名状态 Cookie 和提供方响应。', params: [
              { name: 'code', in: 'query', type: 'string', required: false, desc: 'OIDC 成功回调必填。' },
              { name: 'state', in: 'query', type: 'string', required: false, desc: 'OIDC 回调须与发起状态匹配。' },
              { name: 'error', in: 'query', type: 'string', required: false, desc: '提供方拒绝请求时的错误。' },
              { name: 'error_description', in: 'query', type: 'string', required: false, desc: '提供方的错误说明。' },
              { name: 'appId', in: 'query', type: 'string', required: false, desc: '天翼回调使用。' },
              { name: 'paras', in: 'query', type: 'string', required: false, desc: '天翼的加密回调参数。' },
              { name: 'sign', in: 'query', type: 'string', required: false, desc: '天翼回调签名。' }
            ] },
            { type: 'p', text: '状态有效期为 10 分钟。失败通常重定向到登录页或个人资料页。查询参数为 `oidc_error` 和 `oidc_error_description`。成功可能先进入 MFA 页。' },
            { type: 'note', tone: 'warn', text: '外部邮箱相同不会自动绑定已有账号。请先登录已有账号，再显式绑定身份。天翼仅证明应用内的 openId，不证明手机号或邮箱。天翼不支持 `merge`。' },
            { type: 'p', text: '绑定和合并入口要求登录不足 5 分钟。OIDC 合并还要求原会话在回调和事务内保持新鲜。只有可安全丢弃的普通来源账号可合并。目标账号保留自身资料和验证器。' },
            { type: 'p', text: '合并会转移身份和应用使用记录。服务器撤销目标账号的其他会话及 OAuth 凭据。当前目标会话保留。已有密码、验证器、手机号或有效资料的来源账号可能要求人工处理。' }
          ]
        },
        {
          id: 'huawei-login', title: '华为账号一键登录', blocks: [
            { type: 'p', text: '原生应用先从华为 SDK 获取短期授权码。应用服务器再把该码交给网关。只有网关向华为发送提供方密钥。不要把华为授权码当成网关授权码。' },
            { type: 'endpoint', method: 'GET', path: '/api/v1/auth/oauth/huawei/config', summary: '读取华为提供方和完成地址。', auth: '公开。', response: { status: 200, body: '{ "enabled": true, "providers": [{ "key": "huawei-main", "providerName": "华为账号" }], "quickLoginUrl": "https://sso.example.com/api/v1/auth/oauth/huawei/quick-login", "mfaCompleteUrl": "https://sso.example.com/api/v1/auth/oauth/oidc/complete", "phoneAutolink": true }' } },
            { type: 'endpoint', method: 'POST', path: '/api/v1/auth/oauth/huawei/quick-login', summary: '交换华为授权码。返回绑定选择、MFA、浏览器会话或网关授权码。', auth: '机器请求。绑定和合并另需有效的网关会话。', params: [
              { name: 'authorizationCode', in: 'body', type: 'string', required: true, desc: '华为 SDK 的新授权码。兼容别名为 `code`。同时发送时必须一致。' },
              { name: 'provider', in: 'body', type: 'string', required: false, desc: '华为提供方 key。只有一个可用提供方时可省略。' },
              { name: 'intent', in: 'body', type: 'string', required: false, desc: '普通登录省略。`link` 绑定，`merge` 合并。' },
              { name: 'client_id', in: 'body', type: 'string', required: false, desc: 'OAuth 交接时必填。须与 `redirect_uri` 一起提供。' },
              { name: 'redirect_uri', in: 'body', type: 'string', required: false, desc: '已注册的 OAuth 回调。' },
              { name: 'scope', in: 'body', type: 'string', required: false, desc: 'OAuth 权限范围。需完整手机号时显式请求 `phone`。' },
              { name: 'state', in: 'body', type: 'string', required: false, desc: '网关 OAuth 关联值。' },
              { name: 'nonce', in: 'body', type: 'string', required: false, desc: '网关 ID Token 关联值。' },
              { name: 'code_challenge', in: 'body', type: 'string', required: false, desc: 'OAuth 交接使用的 S256 摘要。' },
              { name: 'code_challenge_method', in: 'body', type: 'string', required: false, desc: '使用 PKCE 时固定为 `S256`。' },
              { name: 'return_to', in: 'body', type: 'string', required: false, desc: '无 OAuth 交接的 MFA 完成路径。默认 `/profile`。' },
              { name: 'session_days', in: 'body', type: 'integer', required: false, desc: '浏览器会话使用 `1`、`7` 或 `14`。默认 `1`。' }
            ] },
            { type: 'table', columns: ['结果', '响应字段与处理'], rows: [
              ['绑定选择', '`binding_required: true`、`binding_token`、`phone_available`、`phone_status`。尚未创建账号。'],
              ['MFA', '`mfa_required: true`、`factor`、`email`、`pending_token`、`pending_header`。请完成验证。'],
              ['OAuth 交接', '`authorization_code`、`state`、`redirect_uri`、`redirect`、`user`、`phone`、`phoneStatus`、`phoneBinding`。不建立网关会话。'],
              ['会话登录', '`user`、`phone`、`phoneStatus`、`phoneBinding`，另设会话 Cookie。'],
              ['直接绑定', '`linked: true`，附用户和手机号结果。'],
              ['合并', '`merged: true`，附用户和手机号结果。已属于目标时返回 `merged: false`、`linked: true`。']
            ] },
            { type: 'endpoint', method: 'POST', path: '/api/v1/auth/oauth/huawei/bind', summary: '把待绑定华为身份绑定到已验证的现有账号。', auth: '同一 OAuth 客户端的用户访问令牌，且包含 `openid`。', params: [
              { name: 'Authorization', in: 'header', type: 'string', required: true, desc: '`Bearer ACCESS_TOKEN`。不能改用会话 Cookie。' },
              { name: 'binding_token', in: 'body', type: 'string', required: true, desc: '本次待绑定凭据。成功后消耗。' }
            ], response: { status: 200, body: '{ "linked": true }' } },
            { type: 'endpoint', method: 'POST', path: '/api/v1/auth/oauth/huawei/skip', summary: '按待绑定身份创建或解析账号，再继续登录。', auth: '机器请求及待绑定凭据。', params: [
              { name: 'binding_token', in: 'body', type: 'string', required: true, desc: '本次待绑定凭据。' },
              { name: 'client_id', in: 'body', type: 'string', required: false, desc: '须与初次请求一致。OAuth 流程须重发完整授权参数。' },
              { name: 'redirect_uri', in: 'body', type: 'string', required: false, desc: 'OAuth 流程使用原回调地址。还须重发范围、状态和 PKCE 参数。' }
            ] },
            { type: 'p', text: '待绑定凭据最多有效 5 分钟。它只保存在当前进程内存中。进程重启会丢失该凭据。`skip` 仍受全局注册开关限制。' },
            { type: 'p', text: '最终 `phone` 仅表示此次华为交换确认的完整号码。`phoneStatus` 为 `verified`、`conflict`、`unverified` 或 `not_returned`。OAuth 未获准 `phone` 时为 `scope_not_granted`。' },
            { type: 'p', text: 'OAuth 未获准手机号范围时，用户对象的手机号字段也会清空。发生号码冲突时，服务器不覆盖原号码。此时存储号码可能与此次确认号码不同。' },
            { type: 'note', tone: 'warn', text: 'QFLI 客户端要求此次交换返回已验证的完整手机号。否则快速登录、直接绑定、bind 和 skip 返回 403 `huawei_verified_phone_required`。合并操作例外。其他客户端没有该强制要求。' },
            { type: 'p', text: '`phoneAutolink` 控制按相同已验证号码匹配账号。当前新部署默认启用。请读取实际值。号码重新分配可能影响账号归属，部署方应评估该策略。' },
            { type: 'p', text: '华为 UnionID 仅在相同且非空的 `huaweiUnionScope` 内跨应用匹配。每个应用保留独立 OpenID 记录。已有不同账号的绑定冲突不会自动合并。' },
            { type: 'p', text: '`intent: merge` 要求目标会话不足 5 分钟，并要求新的华为授权码。来源账号若有密码、验证器、积分或修改后的资料，服务器要求人工处理。' },
            { type: 'p', text: '华为 MFA 完成响应遵守相同的 OAuth 交接和手机号范围规则。无 OAuth 交接时，完成响应建立会话并返回用户及号码结果。待完成响应不是最终用户资料。' },
            { type: 'p', text: '`phoneBinding` 是本地号码写入结果：`none`、`unverified`、`conflict`、`bound`、`verified` 或 `unchanged`。合并响应还可能包含 `phoneTransferred`。' },
            { type: 'note', tone: 'warn', text: '请先检查完整 OAuth 参数。华为身份和号码处理可能先于授权响应验证。错误响应不保证没有写入账号绑定。' },
            { type: 'note', tone: 'info', text: '华为快速登录额外限制每 IP 每 10 分钟 30 次。上游无效码返回 400，缺少权限返回 403，配置错误返回 503，上游故障返回 502。' }
          ]
        },
        {
          id: 'phone-login', title: '运营商号码与短信登录', blocks: [
            { type: 'p', text: '这些接口使用配置的阿里云号码认证服务。它们只接受完整的中国大陆手机号。公开配置决定通道是否可用。天翼账号授权属于上一节，不提供号码证明。' },
            { type: 'endpoint', method: 'GET', path: '/api/auth/phone/config', summary: '读取 H5、App、短信通道的能力。', auth: '公开。', params: [
              { name: 'client_id', in: 'query', type: 'string', required: false, desc: '用于应用级新建账号策略。' }
            ], response: { status: 200, body: '{ "h5": { "enabled": false, "available": false, "sdkUrl": "" }, "app": { "enabled": false, "available": false }, "sms": { "enabled": false, "available": false, "resendSeconds": 60 }, "registrationEnabled": false }' } },
            { type: 'table', columns: ['登录上下文参数', '说明'], rows: [
              ['`session_days`', 'JSON 整数 `1`、`7` 或 `14`。默认 `1`。'],
              ['`return_to`', '同源完成路径。默认 `/profile`。'],
              ['OAuth 参数', '`client_id`、`redirect_uri`、`scope`、`state`、`nonce`、`response_type` 和 PKCE 参数。验证规则与授权入口相同。']
            ] },
            { type: 'endpoint', method: 'POST', path: '/api/auth/phone/h5/token', summary: '获取 H5 SDK 令牌和登录验证 ID。正文可携带登录上下文。', auth: '同源浏览器请求。', response: { status: 200, body: '{ "accessToken": "H5_PROVIDER_TOKEN", "jwtToken": "H5_PROVIDER_JWT", "challengeId": "CHALLENGE_ID" }' } },
            { type: 'endpoint', method: 'POST', path: '/api/auth/phone/h5/login', summary: '用 H5 SDK 证明继续登录。', auth: '同源浏览器请求。', params: [
              { name: 'challengeId', in: 'body', type: 'string', required: true, desc: 'H5 token 响应的验证 ID。' },
              { name: 'spToken', in: 'body', type: 'string', required: true, desc: '用户完成运营商授权后，SDK 返回的证明。' }
            ] },
            { type: 'endpoint', method: 'POST', path: '/api/auth/phone/app/login', summary: '用原生 SDK 证明登录。正文可携带登录上下文。', auth: '机器请求。', params: [
              { name: 'accessToken', in: 'body', type: 'string', required: true, desc: '运营商原生 SDK 令牌。不是网关访问令牌。' }
            ] },
            { type: 'endpoint', method: 'POST', path: '/api/auth/phone/sms/send', summary: '发送短信登录验证码。正文可携带登录上下文。', auth: '机器请求或同源浏览器请求。', params: [
              { name: 'phone', in: 'body', type: 'string', required: true, desc: '完整中国大陆手机号。推荐 `+86` 开头的 E.164。' }
            ], response: { status: 200, body: '{ "challengeId": "CHALLENGE_ID", "retryAfter": 60, "expiresIn": 300 }' } },
            { type: 'endpoint', method: 'POST', path: '/api/auth/phone/sms/login', summary: '验证当前短信登录请求。', auth: '机器请求或同源浏览器请求。', params: [
              { name: 'challengeId', in: 'body', type: 'string', required: true, desc: '本次短信发送响应的验证 ID。' },
              { name: 'code', in: 'body', type: 'string', required: true, desc: '精确的六位数字字符串。' }
            ] },
            { type: 'p', text: '登录可能先返回 MFA 凭据。原生 OAuth 成功返回授权码，不建立网关会话。浏览器流程建立会话并返回 `redirect`。手机号披露仍要求获准的 `phone` 范围。' },
            { type: 'note', tone: 'warn', text: '已绑定但未验证的号码不能直接领取账号。新号码建号须同时获全局和号码通道注册策略允许。QFLI 客户端不能通过此方式新建账号。' },
            { type: 'p', text: '短信及 H5 验证请求最多有效 5 分钟。短信间隔为 60 秒，同号码每小时最多发送 10 次。每个验证请求最多尝试 5 次。新短信会使旧短信验证请求失效。' },
            { type: 'endpoint', method: 'POST', path: '/api/profile/phone/sms/send', summary: '向当前账号的已绑定号码发送验证短信。', auth: '同源请求及会话 Cookie。无需正文号码。', response: { status: 200, body: '{ "challengeId": "CHALLENGE_ID", "retryAfter": 60, "expiresIn": 300 }' } },
            { type: 'endpoint', method: 'POST', path: '/api/profile/phone/sms/verify', summary: '验证当前账号的已绑定号码。不会替换号码。', auth: '发起请求的同一有效会话。', params: [
              { name: 'challengeId', in: 'body', type: 'string', required: true, desc: '本人号码短信发送结果的验证 ID。' },
              { name: 'code', in: 'body', type: 'string', required: true, desc: '精确的六位数字字符串。' }
            ] }
          ]
        },
        {
          id: 'account', title: '会话账号与个人资料', blocks: [
            { type: 'endpoint', method: 'GET', path: '/api/me', summary: '读取当前账号及其外部身份。', auth: '会话 Cookie。响应为 `{ user }`。' },
            { type: 'endpoint', method: 'GET', path: '/api/profile', summary: '与 `/api/me` 返回相同的当前账号投影。', auth: '会话 Cookie。' },
            { type: 'p', text: '用户对象包含 ID、用户名、邮箱、名称、头像、角色和状态。它还包含手机号、验证标记、时间和外部身份。它不包含密码或客户端密钥。此对象不采用 OAuth 范围过滤。' },
            { type: 'table', columns: ['用户字段', '说明'], rows: [
              ['`id`、`username`、`email`、`name`、`avatar`', '账号标识和基本资料。用户名用于登录。名称用于显示。'],
              ['`role`、`isAdmin`、`status`、`banned`', '角色、管理员标记、`active` 或 `deleted` 状态及封禁标记。'],
              ['`emailVerified`、`totpEnabled`、`captchaRequired`', '邮箱、验证器和 CAPTCHA 状态标记。'],
              ['`phoneCountryCode`、`phoneNationalNumber`、`phoneE164`、`phoneMasked`', '号码区号、国内部分、E.164 完整值和显示掩码。'],
              ['`phoneVerified`、`phoneVerifiedAt`', '号码验证状态和时间。没有时间时为 null。'],
              ['`description`、`credits`、`lastLoginIp`、`createdAt`、`updatedAt`', '简介、积分、最近登录 IP 及资料时间。'],
              ['`identities`', '读取接口附加的外部身份数组。含提供方、主次标识、资料快照和时间。']
            ] },
            { type: 'endpoint', method: 'PUT', path: '/api/profile', summary: '更新本人资料。部分安全变更会撤销旧凭据。', auth: '同源请求及会话 Cookie。', params: [
              { name: 'name', in: 'body', type: 'string', required: false, desc: '非空显示名称。变更须通过内容审核。' },
              { name: 'description', in: 'body', type: 'string', required: false, desc: '个人简介。最多 500 个字符。变更须通过内容审核。' },
              { name: 'email', in: 'body', type: 'string', required: false, desc: '新邮箱。首次请求先发邮件，不直接保存。' },
              { name: 'email_code', in: 'body', type: 'string', required: false, desc: '确认新邮箱时提供。' },
              { name: 'newPassword', in: 'body', type: 'string', required: false, desc: '新密码。已有密码时须提供当前密码。' },
              { name: 'currentPassword', in: 'body', type: 'string', required: false, desc: '当前密码。旧会话变更邮箱或号码时也需要。' },
              { name: 'phone', in: 'body', type: 'string', required: false, desc: '完整号码。空字符串或 null 表示解绑。' },
              { name: 'phoneCountryCode', in: 'body', type: 'string', required: false, desc: '分开提交号码时的国际电话区号。' },
              { name: 'phoneNumber', in: 'body', type: 'string', required: false, desc: '与区号一起提交的国内号码。' }
            ] },
            { type: 'p', text: '用户名只读。头像只能重复提交原值，不能修改。普通用户提交 `phoneVerified` 不会验证号码。新号码会清除旧验证状态。' },
            { type: 'p', text: '修改邮箱或号码要求登录不足 5 分钟，或提供当前密码。修改密码、邮箱或号码会撤销旧会话及 OAuth 凭据。替换的当前会话保留原到期时间。' },
            { type: 'p', text: '邮箱变更先返回 `require_email_code: true`。请携新邮箱和验证码再次提交。当前代码未在最终资料更新中明确设置 `emailVerified: true`。不要假定响应一定已标记邮箱验证。' },
            { type: 'endpoint', method: 'GET', path: '/api/account/identities', summary: '读取本人外部身份。响应为 `{ identities }`。', auth: '会话 Cookie。' },
            { type: 'endpoint', method: 'DELETE', path: '/api/account/identities/:id', summary: '解绑本人的一个外部身份。成功返回 204。', auth: '同源请求及会话 Cookie。', params: [
              { name: 'id', in: 'path', type: 'string', required: true, desc: '本人身份记录 ID。必须保留至少一个外部身份。' }
            ] },
            { type: 'endpoint', method: 'GET', path: '/api/account/applications', summary: '读取本人的应用使用记录和身份绑定摘要。', auth: '会话 Cookie。响应包含 `applications` 和 `bindings`。' }
          ], children: [
            { id: 'account-sessions', title: '会话管理', blocks: [
              { type: 'endpoint', method: 'GET', path: '/api/account/sessions', summary: '列出本人的有效会话。每项含 ID、IP、设备和到期时间。', auth: '会话 Cookie。' },
              { type: 'endpoint', method: 'POST', path: '/api/account/sessions/revoke-others', summary: '撤销本人的其他浏览器会话。不会撤销 OAuth 令牌。', auth: '同源请求及会话 Cookie。' },
              { type: 'endpoint', method: 'DELETE', path: '/api/account/sessions/:id', summary: '撤销本人的一个会话。成功返回 204。', auth: '同源请求及会话 Cookie。', params: [
                { name: 'id', in: 'path', type: 'string', required: true, desc: '本人会话记录 ID。可选择当前会话。' }
              ] }
            ] },
            { id: 'browser-accounts', title: '浏览器账号列表', blocks: [
              { type: 'endpoint', method: 'GET', path: '/api/auth/accounts', summary: '读取此浏览器保存的有效账号。最多保留 5 个。', auth: '签名的 HttpOnly 浏览器账号 Cookie。', response: { status: 200, body: '{ "accounts": [{ "id": "USER_ID", "username": "alice", "name": "Alice", "current": true }], "currentAccountId": "USER_ID" }' } },
              { type: 'endpoint', method: 'POST', path: '/api/auth/accounts/switch', summary: '切换到此浏览器已保存的有效账号。不会延长会话。', auth: '同源请求及有效的已保存会话证明。', params: [
                { name: 'accountId', in: 'body', type: 'string', required: true, desc: '列表返回的账号 ID。' }
              ] },
              { type: 'endpoint', method: 'POST', path: '/api/auth/accounts/remove', summary: '移除浏览器账号，并撤销对应保存会话。', auth: '同源请求及有效的已保存会话证明。', params: [
                { name: 'accountId', in: 'body', type: 'string', required: true, desc: '列表返回的账号 ID。不是删除网关账号。' }
              ] }
            ] }
          ]
        },
        {
          id: 'authenticators', title: 'TOTP 验证器', blocks: [
            { type: 'p', text: '下列接口使用会话 Cookie。写请求要求同源。绑定请求最多有效 5 分钟。验证器安全变更会撤销其他会话及 OAuth 凭据，但保留当前会话。' },
            { type: 'endpoint', method: 'GET', path: '/api/account/totp', summary: '读取启用状态、剩余恢复码数量和验证器列表。', auth: '会话 Cookie。' },
            { type: 'endpoint', method: 'POST', path: '/api/account/totp/authenticators/setup', summary: '创建验证器绑定请求。返回 `id`、`secret`、`otpauthUri`、`qrDataUrl` 和 `expiresAt`。', auth: '会话 Cookie。首次绑定要求近期登录，后续绑定要求现有验证器证明。', params: [
              { name: 'name', in: 'body', type: 'string', required: true, desc: '验证器名称。最长 64 个字符。' },
              { name: 'code', in: 'body', type: 'string', required: false, desc: '已启用 TOTP 时必填。使用现有动态码或恢复码。' }
            ] },
            { type: 'endpoint', method: 'POST', path: '/api/account/totp/authenticators/:id/confirm', summary: '验证新设备动态码并启用。首次启用会返回恢复码。', auth: '发起绑定的同一会话。', params: [
              { name: 'id', in: 'path', type: 'string', required: true, desc: '绑定请求 ID。' },
              { name: 'code', in: 'body', type: 'string', required: true, desc: '新验证器的动态码。' }
            ] },
            { type: 'endpoint', method: 'DELETE', path: '/api/account/totp/authenticators/:id', summary: '删除验证器或本会话的待绑定请求。', auth: '会话 Cookie。', params: [
              { name: 'id', in: 'path', type: 'string', required: true, desc: '验证器 ID。旧设备使用 `legacy`。' },
              { name: 'code', in: 'body', type: 'string', required: false, desc: '删除已启用设备时必填。使用动态码或恢复码。' }
            ] },
            { type: 'endpoint', method: 'POST', path: '/api/account/totp/recovery-codes', summary: '生成 10 个新恢复码。旧恢复码全部失效。', auth: '会话 Cookie 及有效 TOTP 动态码。', params: [
              { name: 'code', in: 'body', type: 'string', required: true, desc: '验证器动态码。此接口不接受恢复码代替。' }
            ] },
            { type: 'endpoint', method: 'POST', path: '/api/account/totp/disable', summary: '关闭全部验证器并清除恢复码。', auth: '同源会话。', params: [
              { name: 'code', in: 'body', type: 'string', required: false, desc: 'TOTP 已启用时必填。使用动态码或恢复码。' }
            ] },
            { type: 'endpoint', method: 'POST', path: '/api/account/totp/setup', summary: '旧版首次绑定入口。无需设备名称。已启用 TOTP 时返回冲突。', auth: '同源近期会话。' },
            { type: 'endpoint', method: 'POST', path: '/api/account/totp/enable', summary: '确认旧版首次绑定请求。', auth: '发起绑定的同一会话。', params: [
              { name: 'code', in: 'body', type: 'string', required: true, desc: '新验证器动态码。' }
            ] },
            { type: 'note', tone: 'warn', text: '请离线保存恢复码。服务器只在生成时返回明文。不要记录二维码、共享密钥、动态码或恢复码。' }
          ]
        },
        {
          id: 'client-registration', title: '管理员创建客户端', blocks: [
            { type: 'p', text: '当前没有公开动态注册接口。管理员通过管理页面或下列 API 配置客户端。所有写请求都要求同源的管理员会话。' },
            { type: 'endpoint', method: 'GET', path: '/api/clients', summary: '列出客户端。列表不返回密钥。', auth: '管理员会话。' },
            { type: 'endpoint', method: 'POST', path: '/api/clients', summary: '创建客户端。省略密钥时，服务器生成随机密钥。', auth: '同源管理员会话。', params: [
              { name: 'id', in: 'body', type: 'string', required: true, desc: '2–128 个字符。首位为 ASCII 字母或数字。后续允许字母、数字、连字符和下划线。' },
              { name: 'name', in: 'body', type: 'string', required: true, desc: '非空名称。最长 255 个字符。' },
              { name: 'secret', in: 'body', type: 'string', required: false, desc: '32–256 字节。省略或空白时自动生成。' },
              { name: 'redirectUris', in: 'body', type: 'string[] | string', required: true, desc: '至少 1 个，最多 30 个回调地址。字符串用换行或逗号分隔。' },
              { name: 'scopes', in: 'body', type: 'string[] | string', required: true, desc: '至少 1 项，最多 50 项。字符串用换行或逗号分隔，不用空格。' },
              { name: 'logoUrl', in: 'body', type: 'string', required: false, desc: 'HTTPS 图片地址。不得包含账号密码。' },
              { name: 'isActive', in: 'body', type: 'boolean', required: false, desc: '默认 `true`。' },
              { name: 'requirePkce', in: 'body', type: 'boolean', required: false, desc: '默认 `true`。应保持启用。' }
            ], response: { status: 201, body: '{ "client": { "id": "example-app", "name": "Example app", "redirectUris": ["https://app.example.com/callback"], "scopes": ["openid", "profile"], "isActive": true, "requirePkce": true }, "clientSecret": "SAVE_THIS_SECRET" }' } },
            { type: 'endpoint', method: 'PUT', path: '/api/clients/:id', summary: '替换客户端配置。不是任意字段的局部更新。', auth: '同源管理员会话。', params: [
              { name: 'id', in: 'path', type: 'string', required: true, desc: '已有客户端 ID。' },
              { name: 'name', in: 'body', type: 'string', required: true, desc: '完整配置中的名称。' },
              { name: 'redirectUris', in: 'body', type: 'string[] | string', required: true, desc: '完整回调地址列表。' },
              { name: 'scopes', in: 'body', type: 'string[] | string', required: true, desc: '完整权限范围列表。' },
              { name: 'secret', in: 'body', type: 'string', required: false, desc: '非空时更换密钥。省略或空白时保留原密钥。' },
              { name: 'isActive', in: 'body', type: 'boolean', required: false, desc: '省略时保留现值。' },
              { name: 'requirePkce', in: 'body', type: 'boolean', required: false, desc: '省略时保留现值。' },
              { name: 'logoUrl', in: 'body', type: 'string', required: false, desc: '省略会清空。仅修改 PKCE 时也应重复原值。' }
            ] },
            { type: 'endpoint', method: 'DELETE', path: '/api/clients/:id', summary: '删除客户端。返回确认 JSON。', auth: '同源管理员会话。', params: [
              { name: 'id', in: 'path', type: 'string', required: true, desc: '已有客户端 ID。' }
            ] },
            { type: 'p', text: '回调地址必须精确匹配。生产环境只接受 HTTPS。开发环境仅对回环主机放行 HTTP。地址不能含账号密码或片段，长度不得超过 2048。' },
            { type: 'note', tone: 'warn', text: '创建或明确更换密钥时，响应才提供可用明文。新密钥以加盐哈希保存。请立即安全保存明文。列表和后续读取不能恢复它。' },
            { type: 'p', text: '更新会撤销客户端的访问和刷新令牌。一般也撤销授权码。仅 PKCE 配置变化时保留已签发授权码，其原检查规则仍有效。' }
          ]
        },
        {
          id: 'admin-api', title: '管理员用户与令牌接口', blocks: [
            { type: 'p', text: '下列接口要求管理员会话。Bearer 访问令牌不能替代该会话。读取不存在的资源通常返回 404。写请求要求同源。' },
            { type: 'endpoint', method: 'GET', path: '/api/users', summary: '返回完整用户数组和外部身份。没有服务端分页参数。', auth: '管理员会话。' },
            { type: 'endpoint', method: 'GET', path: '/api/users/:id', summary: '读取指定用户。响应为 `{ user }`。', auth: '管理员会话。', params: [{ name: 'id', in: 'path', type: 'string', required: true, desc: '用户 ID。' }] },
            { type: 'endpoint', method: 'PUT', path: '/api/users/:id', summary: '更新角色、封禁、资料或验证状态。', auth: '同源管理员会话。', params: [
              { name: 'id', in: 'path', type: 'string', required: true, desc: '用户 ID。' },
              { name: 'role', in: 'body', type: 'string', required: false, desc: '`user` 或 `admin`。不能移除自己的管理员权限。' },
              { name: 'banned', in: 'body', type: 'boolean', required: false, desc: '封禁状态。不能封禁当前管理员。' },
              { name: 'name', in: 'body', type: 'string', required: false, desc: '非空显示名称。' },
              { name: 'email', in: 'body', type: 'string', required: false, desc: '有效邮箱。' },
              { name: 'emailVerified', in: 'body', type: 'boolean', required: false, desc: '管理员断言的邮箱验证状态。' },
              { name: 'phone', in: 'body', type: 'string', required: false, desc: '完整号码。也可使用 `phoneCountryCode` 和 `phoneNumber`。' },
              { name: 'phoneVerified', in: 'body', type: 'boolean', required: false, desc: '严格布尔值。`true` 要求有效的已绑定号码。' },
              { name: 'captchaRequired', in: 'body', type: 'boolean', required: false, desc: '要求后续密码登录提供 CAPTCHA。' },
              { name: 'avatar', in: 'body', type: 'string', required: false, desc: '管理员设置的头像值。不同于本人资料接口。' },
              { name: 'description', in: 'body', type: 'string', required: false, desc: '简介。最多 500 个字符。' },
              { name: 'credits', in: 'body', type: 'integer', required: false, desc: '不小于零的整数。' }
            ] },
            { type: 'p', text: '安全字段变化会撤销用户的会话和 OAuth 凭据。管理员修改本人时保留当前会话。管理员不能移除最后一个管理员。号码变化默认清除验证，显式 `phoneVerified: true` 除外。' },
            { type: 'endpoint', method: 'DELETE', path: '/api/users/:id', summary: '删除用户。不能删除当前管理员或最后一个管理员。成功返回 204。', auth: '同源管理员会话。', params: [{ name: 'id', in: 'path', type: 'string', required: true, desc: '用户 ID。此接口不同于永久注销服务。' }] },
            { type: 'endpoint', method: 'GET', path: '/api/users/:id/identities', summary: '读取指定用户的外部身份。', auth: '管理员会话。', params: [{ name: 'id', in: 'path', type: 'string', required: true, desc: '用户 ID。' }] },
            { type: 'endpoint', method: 'POST', path: '/api/users/:id/revoke-sessions', summary: '撤销该用户全部会话和 OAuth 凭据。', auth: '同源管理员会话。', params: [{ name: 'id', in: 'path', type: 'string', required: true, desc: '用户 ID。' }] },
            { type: 'endpoint', method: 'POST', path: '/api/users/:id/totp/reset', summary: '重置该用户全部 TOTP 设备和恢复码。', auth: '同源管理员会话。', params: [{ name: 'id', in: 'path', type: 'string', required: true, desc: '用户 ID。操作撤销 OAuth 凭据及其他会话。' }] },
            { type: 'endpoint', method: 'GET', path: '/api/admin/account-bindings', summary: '读取账号、外部身份和应用使用摘要。', auth: '管理员会话。响应为 `{ accounts }`。' },
            { type: 'endpoint', method: 'GET', path: '/api/tokens', summary: '列出访问令牌审计信息。不返回令牌明文。', auth: '管理员会话。' },
            { type: 'endpoint', method: 'DELETE', path: '/api/tokens/:id', summary: '删除一个访问令牌。成功返回 204。不会删除刷新令牌。', auth: '同源管理员会话。', params: [{ name: 'id', in: 'path', type: 'string', required: true, desc: '访问令牌记录 ID。不是令牌字符串。' }] }
          ], children: [
            { id: 'user-import', title: '用户导入', blocks: [
              { type: 'endpoint', method: 'POST', path: '/api/users/import', summary: '导入 UTF-8 CSV 或 JSON 用户数据。', auth: '同源管理员会话。', params: [
                { name: 'Content-Type', in: 'header', type: 'string', required: true, desc: '文件使用 `application/octet-stream`。粘贴文本使用 `application/json`。' },
                { name: 'content', in: 'body', type: 'string', required: false, desc: 'JSON 模式的 CSV 或 JSON 文本。原始文件模式直接发送文件字节。' }
              ], response: { status: 200, body: '{ "createdCount": 1, "skippedCount": 0, "importedWithoutEmail": [{ "row": 1, "username": "alice" }], "created": [{ "id": "USER_ID", "username": "alice" }], "skipped": [] }' } },
              { type: 'p', text: '示例节选创建成功的用户字段。总请求上限为 10 MiB，即 10485760 字节。上限内没有固定行数限制。' },
              { type: 'p', text: 'JSON 文本可为用户数组，或包含 `users` 数组的对象。CSV 无表头时按 `username,email,name,password,role` 读取。重复账号按行跳过，不覆盖原用户。' },
              { type: 'p', text: 'CSV 支持的列为 `username`、`email`、`name`、`password`、`role`、`nickname`、`photo`、`description`、`credits`、`qq_login_openid`、`ip`、`ischeck`、`state`、`create_time` 和 `update_time`。' },
              { type: 'p', text: '仅有用户名的记录也可导入。缺失邮箱会保存为未绑定占位值，并列入 `importedWithoutEmail`。非空无效邮箱会跳过。没有密码且没有可用邮箱的账号须联系管理员。' },
              { type: 'note', tone: 'warn', text: '导入按行写入，不是整批原子事务。错误或连接中断可能发生在部分记录创建之后。请检查结果并安全重试。' }
            ] }
          ]
        },
        {
          id: 'admin-settings', title: '管理员运行设置', blocks: [
            { type: 'p', text: '这些接口用于部署管理，不用于应用登录。所有接口要求管理员会话。所有写请求要求同源。密钥读取只返回存在标记。' },
            { type: 'endpoint', method: 'GET', path: '/api/admin/security', summary: '读取注册、CAPTCHA、MFA、密码和华为号码策略。', auth: '管理员会话。' },
            { type: 'endpoint', method: 'PUT', path: '/api/admin/security', summary: '更新指定安全设置。未提供字段保持原值。', auth: '同源管理员会话。', params: [
              { name: 'captchaLogin', in: 'body', type: 'boolean', required: false, desc: '登录 CAPTCHA 开关。' },
              { name: 'captchaRegister', in: 'body', type: 'boolean', required: false, desc: '注册 CAPTCHA 开关。' },
              { name: 'loginEmailCode', in: 'body', type: 'boolean', required: false, desc: '可选登录邮箱因子。' },
              { name: 'registrationEnabled', in: 'body', type: 'boolean', required: false, desc: '全局注册开关。' },
              { name: 'totpAllowed', in: 'body', type: 'boolean', required: false, desc: '验证器绑定开关。' },
              { name: 'passwordRequireMixed', in: 'body', type: 'boolean', required: false, desc: '新密码须含字母和数字。' },
              { name: 'anomalyDetection', in: 'body', type: 'boolean', required: false, desc: '异常登录检测。' },
              { name: 'huaweiPhoneAutolink', in: 'body', type: 'boolean', required: false, desc: '用相同已验证号码关联华为身份。' },
              { name: 'passwordMinLength', in: 'body', type: 'integer', required: false, desc: '12–64。' },
              { name: 'loginMaxAttempts', in: 'body', type: 'integer', required: false, desc: '1–100。' },
              { name: 'loginLockoutMinutes', in: 'body', type: 'integer', required: false, desc: '1–1440 分钟。' }
            ] },
            { type: 'endpoint', method: 'GET', path: '/api/admin/security/logs', summary: '读取近期登录和管理员操作记录。', auth: '管理员会话。', params: [{ name: 'limit', in: 'query', type: 'integer', required: false, desc: '默认 50。存储层限制为 1–200。' }] },
            { type: 'endpoint', method: 'GET', path: '/api/admin/smtp', summary: '读取 SMTP 主机、端口、账号、发件人和 `hasPassword`。', auth: '管理员会话。' },
            { type: 'endpoint', method: 'PUT', path: '/api/admin/smtp', summary: '保存 SMTP 配置，重启后保留。', auth: '同源管理员会话。', params: [
              { name: 'host', in: 'body', type: 'string', required: false, desc: 'SMTP 主机。最长 253 个字符。' },
              { name: 'port', in: 'body', type: 'integer', required: false, desc: '1–65535。' },
              { name: 'user', in: 'body', type: 'string', required: false, desc: 'SMTP 账号。最长 320 个字符。' },
              { name: 'from', in: 'body', type: 'string', required: false, desc: '发件人。最长 320 个字符。' },
              { name: 'password', in: 'body', type: 'string', required: false, desc: '新密码。空值保留现值。最长 4096 个字符。' },
              { name: 'clearPassword', in: 'body', type: 'boolean', required: false, desc: '设为 `true` 时清除密码。' }
            ] },
            { type: 'endpoint', method: 'POST', path: '/api/admin/smtp/test', summary: '用当前 SMTP 配置发送测试邮件。', auth: '同源管理员会话。', params: [{ name: 'to', in: 'body', type: 'string', required: true, desc: '有效收件邮箱。' }] },
            { type: 'endpoint', method: 'GET', path: '/api/admin/turnstile', summary: '读取 `siteKey` 和 `hasSecretKey`。', auth: '管理员会话。' },
            { type: 'endpoint', method: 'PUT', path: '/api/admin/turnstile', summary: '保存或清除 Turnstile 配置。', auth: '同源管理员会话。', params: [
              { name: 'siteKey', in: 'body', type: 'string', required: false, desc: '站点密钥。与私钥配套配置。' },
              { name: 'secretKey', in: 'body', type: 'string', required: false, desc: '验证私钥。空白保留现值。' },
              { name: 'clear', in: 'body', type: 'boolean', required: false, desc: '`true` 同时清除两项。' }
            ] },
            { type: 'endpoint', method: 'GET', path: '/api/admin/phone-auth', summary: '读取号码通道配置、密钥存在标记及就绪状态。', auth: '管理员会话。' },
            { type: 'endpoint', method: 'PUT', path: '/api/admin/phone-auth', summary: '保存号码认证配置。空白密钥保留原值。', auth: '同源管理员会话。' },
            { type: 'table', columns: ['号码配置字段', '说明'], rows: [
              ['`h5Enabled`、`appEnabled`、`smsEnabled`、`allowRegistration`', '通道和新建账号开关。'],
              ['`accessKeyId`、`accessKeySecret`、`securityToken`', '仅管理员配置的阿里云凭据。'],
              ['`clearAccessKeySecret`、`clearSecurityToken`', '显式清除对应密钥。'],
              ['`sceneCode`、`h5Origin`、`h5Url`、`h5SdkUrl`', 'H5 场景、来源、页面和 SDK 地址。'],
              ['`smsSchemeName`、`smsSignName`、`smsTemplateCode`、`smsTemplateParam`', '短信方案、签名、模板和参数对象。']
            ] },
            { type: 'endpoint', method: 'GET', path: '/api/admin/oidc', summary: '读取提供方列表、存储来源和 `callbackUrl`。', auth: '管理员会话。' },
            { type: 'endpoint', method: 'POST', path: '/api/admin/oidc', summary: '创建或覆盖提供方配置。不是通用的局部更新。', auth: '同源管理员会话。', params: [
              { name: 'providerKey', in: 'body', type: 'string', required: true, desc: '2–128 个小写字母、数字、下划线或连字符。首位须为字母或数字。' },
              { name: 'providerName', in: 'body', type: 'string', required: true, desc: '非空显示名称。' },
              { name: 'providerType', in: 'body', type: 'string', required: false, desc: '`oidc`、`huawei_quicklogin`、`tianyi_web` 或 `tianyi_h5`。' },
              { name: 'clientId', in: 'body', type: 'string', required: false, desc: '提供方应用 ID。不是网关客户端 ID。天翼必须设置。' },
              { name: 'clientSecret', in: 'body', type: 'string', required: false, desc: '新提供方必填。已有提供方空白时保留原密钥。' },
              { name: 'huaweiUnionScope', in: 'body', type: 'string', required: false, desc: '华为可信主体分组。最多 128 个 `[A-Za-z0-9._:-]` 字符。' }
            ] },
            { type: 'table', columns: ['其他提供方字段', '说明'], rows: [
              ['`enabled`、`pkceEnabled`、`validateIdToken`、`requireEmailVerified`', '布尔开关。提交完整配置。'],
              ['`issuerUrl`、`discoveryUrl`、`authorizeUrl`、`tokenUrl`、`userinfoUrl`、`jwksUrl`', '提供方地址。生产环境要求 HTTPS。'],
              ['`scopes`、`tokenAuthMethod`、`allowedAlgorithms`、`clockTolerance`', '上游范围、认证方法、算法及 0–120 秒时钟偏差。`scopes` 和 `allowedAlgorithms` 接受数组或空格分隔字符串。'],
              ['`userinfoIdPath`、`userinfoSecondaryIdPath`、`userinfoEmailPath`、`emailVerifiedPath`、`userinfoUsernamePath`', '上游声明提取路径。'],
              ['`userinfoMethod`、`userinfoTokenIn`', '`GET` 或 `POST`，以及 `header` 或 `body_form`。'],
              ['`frontendCallbackPath`', '安全的同源前端完成路径。']
            ] },
            { type: 'endpoint', method: 'DELETE', path: '/api/admin/oidc/:providerKey', summary: '删除提供方配置。成功返回 204。原身份记录保留。', auth: '同源管理员会话。', params: [{ name: 'providerKey', in: 'path', type: 'string', required: true, desc: '提供方 key。' }] }
          ]
        },
        {
          id: 'service-extensions', title: '受限服务扩展', blocks: [
            { type: 'note', tone: 'warn', text: '本节不是标准 OIDC。管理员必须明确授予专用权限。永久注销影响用户在所有应用中的统一账号，不只影响调用应用。' },
            { type: 'endpoint', method: 'PUT', path: '/oauth2/profile', summary: '通过用户访问令牌修改名称和简介。', auth: '用户 Bearer 令牌，包含 `openid profile`。', params: [
              { name: 'name', in: 'body', type: 'string', required: false, desc: '非空名称。原始长度最多 64。须通过审核。' },
              { name: 'description', in: 'body', type: 'string', required: false, desc: '简介。最多 200 个字符。须通过审核。' }
            ] },
            { type: 'p', text: '此接口拒绝其他正文字段。响应包含当前获准用户声明和 `description`。它不同于会话资料接口的字段及长度规则。' },
            { type: 'endpoint', method: 'GET', path: '/oauth2/public-profile/:id', summary: '读取指定用户的公开资料。名称中的 public 不表示匿名访问。', auth: '客户端密钥认证。客户端配置须含 `qfli_public_profile`。', params: [{ name: 'id', in: 'path', type: 'string', required: true, desc: '网关用户 ID。推荐用 Basic 头认证，不要在查询中放密钥。' }] },
            { type: 'endpoint', method: 'POST', path: '/oauth2/account/erase', summary: '永久注销统一账号并撤销全部用户凭据。', auth: '启用的 QFLI 客户端密钥，且配置含 `qfli_account_erase`。不是用户 Bearer 认证。', params: [
              { name: 'user_id', in: 'body', type: 'string', required: true, desc: '网关用户 UUID，即用户 ID Token 的 `sub`。' },
              { name: 'reason', in: 'body', type: 'string', required: false, desc: '最多 255 个字符。当前实现只验证该字段，不保存它。' },
              { name: 'request_id', in: 'body', type: 'string', required: false, desc: '审计关联值。最多 64 个字符。不是幂等主键。' }
            ], response: { status: 200, body: '{ "user_id": "USER_UUID", "status": "deleted", "deleted_at": "2026-12-10T00:00:00.000Z", "tokens_revoked": true }' } },
            { type: 'p', text: '重复注销返回 `already_deleted` 和原删除时间。幂等性取决于用户墓碑记录。不存在的用户返回 404。并发处理同一账号返回 409。法定日志保留，但用户标识会去标识化。' },
            { type: 'p', text: '永久注销每 IP 每分钟限 120 次，每客户端每分钟限 30 次。它使用独立的 IP 限流计数。请只在确认用户的删除请求后调用。' }
          ]
        },
        {
          id: 'security', title: '安全要求与时长', blocks: [
            { type: 'table', columns: ['对象', '默认或固定时长', '配置与行为'], rows: [
              ['授权码', '5 分钟', '固定。单次使用。'],
              ['访问令牌和初次 ID Token', '1 小时', '`TOKEN_EXPIRY`。请读取 `expires_in` 或 `exp`。'],
              ['刷新令牌', '7 天', '`REFRESH_TOKEN_EXPIRY`。每次刷新重新签发。'],
              ['新浏览器会话', '1 天', '登录入口可选择 1、7 或 14 天。活动不延长到期时间。'],
              ['旧版会话绝对上限', '12 小时', '`SESSION_ABSOLUTE_EXPIRY`，仅用于旧版会话兼容。'],
              ['普通邮箱验证码', '10 分钟', '`EMAIL_CODE_EXPIRY`。默认最多尝试 5 次。'],
              ['待完成登录和绑定', '最多 5 分钟', '账号变更、消耗或期限到达后失效。'],
              ['外部登录状态', '10 分钟', '绑定发起浏览器。']
            ] },
            { type: 'list', ordered: false, items: [
              '请在生产环境使用 HTTPS。',
              '请保持客户端 PKCE S256 启用。',
              '请精确注册回调地址。',
              '请检查 `state` 和 `nonce`。',
              '请把密钥保存在应用服务器。',
              '请安全保存令牌。',
              '请限制日志内容。',
              '请遵守 `Retry-After`。',
              '请按响应状态处理验证步骤。'
            ] },
            { type: 'p', text: '浏览器账号和管理写接口要求同源。无来源头的机器请求仅对明确的机器入口放行。OAuth token、introspect 和 revoke 可由应用服务器直接调用。' },
            { type: 'p', text: '公开 CORS 仅允许 `PUBLIC_BASE_URL` 对应来源。跨站浏览器不能借机器接口绕过限制。请使用应用服务器访问跨站集成，不要伪造浏览器来源头。' },
            { type: 'p', text: '一般敏感请求每 IP 每分钟最多 120 次。邮箱发送为每分钟 10 次，图形验证码为 30 次。账号、提供方和号码还可有额外限制。' },
            { type: 'note', tone: 'info', text: '范围、客户端状态和数据库记录仍决定请求权限。签名未过期不代表账号、会话或令牌尚未撤销。' }
          ]
        },
        {
          id: 'errors', title: '错误与处理', blocks: [
            { type: 'p', text: 'JSON 错误通常包含 `error` 和 `error_description`。部分错误还包含 `error_key`。不是每条路径都提供相同字段。请先检查 HTTP 状态和机器错误值。' },
            { type: 'code', lang: 'json', code: '{ "error": "invalid_grant", "error_key": "oauth.pkce.verifier_invalid", "error_description": "Invalid code verifier" }' },
            { type: 'table', columns: ['HTTP', '错误或键', '处理'], rows: [
              ['400', '`invalid_request`', '请检查字段类型、必要参数和请求格式。'],
              ['400', '`invalid_redirect_uri`', '请使用完整且完全匹配的注册地址。'],
              ['400', '`unsupported_response_type`', '请使用 `response_type=code`。'],
              ['400', '`unsupported_grant_type`', '请使用已列出的三种授权。'],
              ['400', '`invalid_scope`', '请检查客户端允许范围及原授权范围。'],
              ['400', '`invalid_grant`', '请重新开始授权。授权码或刷新令牌可能已使用。'],
              ['400', '`oauth.pkce.verifier_invalid`', '请发送本次授权的原始 PKCE 原文。'],
              ['400', '`validation.password.weak`', '请按实际错误说明更换新密码。'],
              ['400', '`validation.username.invalid_format`', '注册用户名请只用 ASCII 字母、数字或下划线。'],
              ['400 / 401', '`invalid_client`', '请检查客户端认证和密钥。'],
              ['401', '`invalid_token`', '请获取新的有效访问令牌。'],
              ['401', '`unauthorized` / `auth.required`', '请建立有效浏览器会话。'],
              ['401', '`auth.mfa.expired`', '请重新开始登录。'],
              ['403', '`access_denied` / `forbidden`', '请检查客户端状态、角色和同源要求。'],
              ['403', '`insufficient_scope`', '请取得该接口要求的权限范围。'],
              ['403', '`account_banned`', '请联系管理员。'],
              ['403', '`password_not_set`', '请先完成账号的首次密码设置。'],
              ['403', '`reauthentication_required`', '请重新登录目标账号。'],
              ['403', '`huawei_verified_phone_required`', '请使用此次能返回已验证号码的华为账号。'],
              ['404', '`account_not_found`', '请检查账号输入。'],
              ['409', '`conflict` / `auth.email_gate.stale`', '请重新读取当前状态，不要盲目重复写入。'],
              ['409', '`auth.password.setup_changed`', '请重新发现账号状态。'],
              ['409', '`account_merge_manual_review`', '请联系管理员处理来源账号。'],
              ['413', '`users.import.too_large`', '请把导入请求缩小到 10 MiB 以内。'],
              ['429', '`too_many_requests` / `too_many_attempts` / `rate_limited`', '请按重试提示等待。'],
              ['502', '`email_delivery_failed` / `huawei_upstream_error`', '请稍后重试或联系管理员。'],
              ['503', '`moderation_unavailable` / `huawei_not_configured` / `oidc_not_configured`', '请联系部署管理员。'],
              ['500', '`server_error`', '请保留请求关联信息，再联系管理员。']
            ] },
            { type: 'p', text: '验证码错误还可能返回 `captcha.*`、`email_code.*` 或 `auth.mfa.invalid`。内容审核拒绝返回 400 `content_rejected`。请保留服务器给出的具体限制，不要用固定文案覆盖它。' },
            { type: 'note', tone: 'warn', text: '副作用可能先于错误发生。例如注册、导入和邮件发送不保证整次请求完全回滚。永久注销的内部错误则允许对同一用户安全重试。' }
          ]
        },
        {
          id: 'glossary', title: '统一术语', blocks: [
            { type: 'table', columns: ['简体中文', 'English', '繁體中文（台灣）'], rows: [
              ['服务器', 'server', '伺服器'], ['用户', 'user', '使用者'], ['账号', 'account', '帳號'],
              ['客户端', 'client', '用戶端'], ['应用', 'application', '應用程式'], ['配置', 'configuration', '設定'],
              ['凭据', 'credential', '憑證'], ['客户端密钥', 'client secret', '用戶端密鑰'],
              ['授权码', 'authorization code', '授權碼'], ['访问令牌', 'access token', '存取權杖'],
              ['刷新令牌', 'refresh token', '更新權杖'], ['权限范围', 'scope', '授權範圍'],
              ['声明', 'claim', '宣告'], ['会话', 'session', '工作階段'], ['回调地址', 'redirect URI', '回呼位址'],
              ['提供方', 'provider', '提供者'], ['验证器', 'authenticator', '驗證器'],
              ['验证码', 'verification code', '驗證碼'], ['恢复码', 'recovery code', '復原碼'],
              ['撤销', 'revoke', '撤銷'], ['永久注销', 'permanent account erasure', '永久刪除帳號']
            ] }
          ]
        }
      ]
    },
    en: {
      title: 'VaultSSO API Reference',
      intro: 'This reference describes the current VaultSSO API. Applications use OAuth 2.0 for access tokens and OpenID Connect for user identity. Browser sessions, OAuth tokens, and pending credentials have different purposes.',
      sections: [
        {
          id: 'overview', title: 'Overview', blocks: [
            { type: 'p', text: 'Examples use `https://sso.example.com`. Replace it with the deployment value of `PUBLIC_BASE_URL`. This value also identifies the token issuer, `iss`. Paths have no deployment prefix.' },
            { type: 'table', columns: ['Credential', 'Purpose', 'Transport'], rows: [
              ['Client secret', 'Proves application identity. Every token grant requires this credential.', '`Authorization: Basic ...` or request body'],
              ['Access token', 'Calls an authorized resource endpoint.', '`Authorization: Bearer ACCESS_TOKEN`'],
              ['Browser session', 'Accesses account and administrator endpoints.', 'HttpOnly `session` cookie'],
              ['Pending credential', 'Continues one login verification. It is not an access token.', '`X-Oidc-Pending`, `pending_token`, or the `oidc_pending` cookie']
            ] },
            { type: 'note', tone: 'warn', text: 'The implementation has no secretless public-client mode. PKCE does not replace client authentication. Exchange tokens on a trusted application server. Do not put client secrets in browser or native application code.' },
            { type: 'p', text: 'Parameter names stay the same where an endpoint accepts JSON or forms. OAuth POST examples below use forms. Browser account writes have additional same-origin requirements.' },
            { type: 'note', tone: 'info', text: 'Only the authorization code response is supported. Implicit grants, password token grants, device authorization, and dynamic client registration are not supported.' },
            { type: 'p', text: 'Response examples can select fields. They preserve server message text instead of translating wire responses. Request `scope` uses spaces. Client configuration arrays have separate rules in the client section.' },
            { type: 'p', text: 'An authorization code is a single-use credential for token exchange. A refresh token obtains replacement access tokens. An ID Token identifies the authenticated user. Scopes limit authorization, while claims carry identity data.' },
            { type: 'p', text: 'Multi-factor authentication (MFA) requires additional identity verification. A time-based one-time password (TOTP) comes from an authenticator. A JSON Web Key Set (JWKS) contains JWT signing public keys.' },
            { type: 'p', text: 'Ordinary JSON and form bodies have a 100 KiB limit. Forms accept at most 100 parameters. User import has a separate 10 MiB limit.' }
          ]
        },
        {
          id: 'quick-start', title: 'Quick start: authorization code with PKCE', blocks: [
            { type: 'list', ordered: true, items: [
              'Ask an administrator to create a client.',
              'Store the client ID and secret securely.',
              'Generate PKCE values for this request.',
              'Generate random `state` and `nonce` values.',
              'Open the authorization URL in the browser.',
              'Check `state` at the application callback.',
              'Exchange the authorization code on the application server.',
              'Verify the ID Token signature and claims.',
              'Call UserInfo with the access token.'
            ] }
          ], children: [
            { id: 'quick-start-pkce', title: 'Generate PKCE values', blocks: [
              { type: 'p', text: 'Proof Key for Code Exchange (PKCE) binds a code to a verifier. The `code_verifier` is random for each request. The `code_challenge` is its SHA-256 digest. Use base64url encoding without padding.' },
              { type: 'code', lang: 'js', code: 'const base64url = bytes => btoa(String.fromCharCode(...bytes))\n  .replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/, "");\nconst verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));\nconst digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));\nconst challenge = base64url(new Uint8Array(digest));\nconst state = base64url(crypto.getRandomValues(new Uint8Array(32)));\nconst nonce = base64url(crypto.getRandomValues(new Uint8Array(32)));' },
              { type: 'note', tone: 'warn', text: 'This integration example does not execute on the documentation page. Store the verifier, `state`, and `nonce` with the login transaction. Generate new values for each login. Do not copy a fixed challenge.' }
            ] },
            { id: 'quick-start-exchange', title: 'Request, callback, and exchange', blocks: [
              { type: 'code', lang: 'http', code: 'GET /oauth2/authorize?response_type=code&client_id=YOUR_CLIENT_ID&redirect_uri=https%3A%2F%2Fapp.example.com%2Fcallback&scope=openid%20profile%20email%20offline_access&state=RANDOM_STATE&nonce=RANDOM_NONCE&code_challenge=GENERATED_S256_CHALLENGE&code_challenge_method=S256 HTTP/1.1\nHost: sso.example.com' },
              { type: 'p', text: 'After login, the browser returns to the registered redirect URI. The query contains `code`. If the request has a nonempty `state`, the callback includes that value.' },
              { type: 'code', lang: 'http', code: 'POST /oauth2/token HTTP/1.1\nHost: sso.example.com\nAuthorization: Basic BASE64_OF_ENCODED_CLIENT_ID_COLON_ENCODED_SECRET\nContent-Type: application/x-www-form-urlencoded\n\ngrant_type=authorization_code&code=AUTHORIZATION_CODE&redirect_uri=https%3A%2F%2Fapp.example.com%2Fcallback&code_verifier=ORIGINAL_CODE_VERIFIER' },
              { type: 'p', text: '`GENERATED_S256_CHALLENGE` is a placeholder. A valid challenge has exactly 43 characters. An authorization code permits one successful exchange and expires after five minutes.' },
              { type: 'list', ordered: true, items: [
                'Select the JWKS public key with the JWT header value `kid`.',
                'Accept only an `RS256` signature.',
                'Check that `iss` equals the deployment origin.',
                'Check that `aud` equals your client ID.',
                'Check `exp`.',
                'Check the `nonce` from this request.',
                'Check that UserInfo and the ID Token have the same `sub`.'
              ] }
            ] }
          ]
        },
        {
          id: 'discovery', title: 'Discovery and public keys', blocks: [
            { type: 'endpoint', method: 'GET', path: '/.well-known/openid-configuration', summary: 'Reads OpenID Connect metadata.', auth: 'Public.' },
            { type: 'endpoint', method: 'GET', path: '/.well-known/oauth-authorization-server', summary: 'Reads OAuth authorization server metadata. Both discovery paths return the same object.', auth: 'Public.' },
            { type: 'endpoint', method: 'GET', path: '/.well-known/jwks.json', summary: 'Reads RSA public signing keys. The response includes the current key and configured previous keys.', auth: 'Public.', response: { status: 200, body: '{ "keys": [{ "kty": "RSA", "kid": "KEY_ID", "use": "sig", "alg": "RS256", "n": "PUBLIC_MODULUS", "e": "AQAB" }] }' } },
            { type: 'code', lang: 'json', code: '{\n  "issuer": "https://sso.example.com",\n  "authorization_endpoint": "https://sso.example.com/oauth2/authorize",\n  "token_endpoint": "https://sso.example.com/oauth2/token",\n  "userinfo_endpoint": "https://sso.example.com/oauth2/userinfo",\n  "jwks_uri": "https://sso.example.com/.well-known/jwks.json",\n  "response_types_supported": ["code"],\n  "grant_types_supported": ["authorization_code", "refresh_token", "client_credentials"],\n  "token_endpoint_auth_methods_supported": ["client_secret_basic", "client_secret_post"],\n  "code_challenge_methods_supported": ["S256"],\n  "scopes_supported": ["openid", "profile", "email", "phone", "roles", "offline_access"]\n}' },
            { type: 'note', tone: 'info', text: 'The example shows selected metadata fields. The full response also gives introspection, revocation, and documentation URLs. The current `claims_supported` omits the extension claims `description`, `role`, and `isAdmin`. See the claims table below.' }
          ]
        },
        {
          id: 'authorization', title: 'Authorization entry', blocks: [
            { type: 'endpoint', method: 'GET', path: '/oauth2/authorize', summary: 'Starts authorization code flow. A valid session can receive a code directly. Other requests show the login page.', auth: 'Public. Existing login uses the session cookie.', params: [
              { name: 'client_id', in: 'query', type: 'string', required: false, desc: 'Required for OAuth. Supply it together with `redirect_uri`.' },
              { name: 'redirect_uri', in: 'query', type: 'string', required: false, desc: 'Required for OAuth. Must exactly match a registered redirect URI.' },
              { name: 'response_type', in: 'query', type: 'string', required: false, desc: 'Only `code` is accepted. Defaults to `code`.' },
              { name: 'scope', in: 'query', type: 'string', required: false, desc: 'Space-separated values. Missing or blank input defaults to `openid`. Client configuration must permit every value.' },
              { name: 'state', in: 'query', type: 'string', required: false, desc: 'Client-generated correlation value. Maximum 2048 characters. Check the callback value.' },
              { name: 'nonce', in: 'query', type: 'string', required: false, desc: 'Client-generated ID Token correlation value. Maximum 255 characters.' },
              { name: 'code_challenge', in: 'query', type: 'string', required: false, desc: 'Required by default. The S256 challenge must match `[A-Za-z0-9_-]{43}`.' },
              { name: 'code_challenge_method', in: 'query', type: 'string', required: false, desc: 'Required with a challenge. Only `S256` is accepted.' },
              { name: 'response_mode', in: 'query', type: 'string', required: false, desc: 'Omit it or use `query`.' }
            ] },
            { type: 'p', text: 'Without both `client_id` and `redirect_uri`, this entry only signs in to the gateway. It does not issue an OAuth code. There is no separate user consent step in this implementation.' },
            { type: 'note', tone: 'warn', text: 'The server rejects OAuth requests with `prompt`, `max_age`, or a non-query response mode. Do not use `prompt=login` to require a new login.' },
            { type: 'p', text: 'Clients require PKCE by default. An administrator can set `requirePkce: false`. Omit both PKCE fields in that case. If either field is present, the server still requires a valid S256 pair.' },
            { type: 'endpoint', method: 'POST', path: '/oauth2/authorize', summary: 'Verifies a local account password. A successful response can still require a verification code or mailbox proof.', auth: 'Same-origin request. JSON or URL-encoded form. No client secret is required here.', params: [
              { name: 'username', in: 'body', type: 'string', required: true, desc: 'Username or email address. Maximum 255 characters.' },
              { name: 'password', in: 'body', type: 'string', required: true, desc: 'Current password. Maximum 72 UTF-8 bytes.' },
              { name: 'session_days', in: 'body', type: 'integer', required: false, desc: 'JSON accepts `1`, `7`, or `14`. Defaults to `1`. Forms accept the corresponding exact strings.' },
              { name: 'totp_code', in: 'body', type: 'string', required: false, desc: 'TOTP verification code or recovery code for direct verification.' },
              { name: 'email_code', in: 'body', type: 'string', required: false, desc: 'Login email code for direct verification. It cannot bypass a mandatory mailbox step.' },
              { name: 'captcha_id', in: 'body', type: 'string', required: false, desc: 'Image CAPTCHA ID. Supply it when image CAPTCHA is required.' },
              { name: 'captcha_code', in: 'body', type: 'string', required: false, desc: 'Image CAPTCHA answer. Supply it when image CAPTCHA is required.' },
              { name: 'captcha_surface', in: 'body', type: 'string', required: false, desc: 'Use `web` for web Turnstile verification.' },
              { name: 'turnstile_response', in: 'body', type: 'string', required: false, desc: 'Turnstile credential. Supply it when that method is enabled.' }
            ], response: { status: 200, body: '{ "redirect": "https://app.example.com/callback?code=AUTHORIZATION_CODE&state=RANDOM_STATE" }' } },
            { type: 'p', text: 'POST uses the same OAuth parameters as GET, but in the body. Preserve the original `state`, `nonce`, and PKCE values. Do not submit empty PKCE fields when PKCE is absent.' },
            { type: 'endpoint', method: 'GET', path: '/oauth2/consent', summary: 'Legacy redirect. Forwards string query parameters to authorization without a separate consent page.', auth: 'Public. The destination authorization entry performs validation.' },
            { type: 'p', text: 'An ordinary successful response gives `redirect`. A pending verification response gives `mfa_url` and `pending_token`. HTTP 200 does not always mean login is complete.' }
          ], children: [
            { id: 'account-discovery', title: 'Account discovery', blocks: [
              { type: 'endpoint', method: 'POST', path: '/oauth2/authorize', summary: 'Reads the next account step. This branch does not sign in, send mail, or create credentials.', auth: 'Same-origin JSON request.', params: [
                { name: 'discover_account', in: 'body', type: 'boolean', required: true, desc: 'Must be the JSON boolean `true`.' },
                { name: 'username', in: 'body', type: 'string', required: true, desc: 'Username or email address. Maximum 255 characters. Original OAuth parameters can also be supplied.' }
              ], response: { status: 200, body: '{ "next": "set_password", "email_masked": "al***@example.com" }' } },
              { type: 'table', columns: ['Result', 'Meaning'], rows: [
                ['`password`', 'The account has a password, or the identifier matches multiple accounts.'],
                ['`set_password`', 'The account has no password but has a usable mailbox. Only this result includes a masked email address.'],
                ['`contact_admin`', 'The account has no password and no usable mailbox.'],
                ['404 `account_not_found`', 'No username or email address matches the identifier.']
              ] },
              { type: 'p', text: 'Lock, ban, and OAuth validation errors can take precedence. Account discovery is not an identity credential. It does not replace password or mailbox proof.' }
            ] },
            { id: 'verification-probe', title: 'Native-client verification probe', blocks: [
              { type: 'endpoint', method: 'POST', path: '/oauth2/authorize', summary: 'Checks a password and reports later verification requirements. It does not create a pending credential.', auth: 'The same origin boundary as password login.', params: [
                { name: 'check_verification', in: 'body', type: 'boolean', required: true, desc: 'Must be the JSON boolean `true`.' },
                { name: 'username', in: 'body', type: 'string', required: true, desc: 'Username or email address.' },
                { name: 'password', in: 'body', type: 'string', required: true, desc: 'Current password. Original OAuth parameters can also be supplied.' }
              ], response: { status: 200, body: '{ "verification_required": true, "factor": "totp", "code_sent": false, "captcha_required": false, "captcha_provider": "image" }' } },
              { type: 'note', tone: 'info', text: 'The probe consumes a password attempt. The optional email factor can send mail. Mandatory mailbox steps do not send mail here. Final login still requires every applicable verification.' }
            ] }
          ]
        },
        {
          id: 'tokens', title: 'Token endpoint', blocks: [
            { type: 'p', text: 'All three grants below use `POST /oauth2/token`. Each requires valid credentials for an enabled client. The server accepts JSON and URL-encoded forms.' },
            { type: 'table', columns: ['Authentication method', 'Transport'], rows: [
              ['`client_secret_basic`', 'Form-encode the ID and secret separately. Join them with a colon. Base64-encode the result. Send `Authorization: Basic ...`.'],
              ['`client_secret_post`', 'Send `client_id` and `client_secret` in the request body.']
            ] },
            { type: 'note', tone: 'warn', text: 'Use only one client authentication method. A Basic request must not also include body `client_secret`. Production requires a client secret of at least 32 bytes.' }
          ], children: [
            { id: 'grant-authorization-code', title: 'Authorization code grant', blocks: [
              { type: 'endpoint', method: 'POST', path: '/oauth2/token', summary: 'Exchanges a single-use authorization code for tokens.', auth: 'Client secret authentication.', params: [
                { name: 'grant_type', in: 'form', type: 'string', required: true, desc: 'Use `authorization_code`.' },
                { name: 'code', in: 'form', type: 'string', required: true, desc: 'The authorization code from this callback.' },
                { name: 'redirect_uri', in: 'form', type: 'string', required: true, desc: 'Must exactly match the redirect URI used when the code was issued.' },
                { name: 'code_verifier', in: 'form', type: 'string', required: false, desc: 'Required if the code has a PKCE challenge. Use the original 43–128 characters from `[A-Za-z0-9._~-]`.' }
              ], response: { status: 200, body: '{\n  "access_token": "ACCESS_TOKEN",\n  "token_type": "Bearer",\n  "expires_in": 3600,\n  "scope": "openid profile email offline_access",\n  "id_token": "ID_TOKEN",\n  "refresh_token": "REFRESH_TOKEN"\n}' } },
              { type: 'p', text: 'Only authorization with `openid` returns an `id_token`. Initial exchange returns a `refresh_token` only with `offline_access`. The example uses the default access-token lifetime.' },
              { type: 'p', text: 'A code retains its original PKCE requirements. Disabling client PKCE later does not remove verifier checks for that code. Token requests cannot enlarge the authorization code scopes.' }
            ] },
            { id: 'grant-refresh-token', title: 'Refresh token grant', blocks: [
              { type: 'endpoint', method: 'POST', path: '/oauth2/token', summary: 'Exchanges a refresh token. Each successful exchange replaces the refresh token.', auth: 'Secret authentication for the original client.', params: [
                { name: 'grant_type', in: 'form', type: 'string', required: true, desc: 'Use `refresh_token`.' },
                { name: 'refresh_token', in: 'form', type: 'string', required: true, desc: 'The current unused refresh token.' },
                { name: 'scope', in: 'form', type: 'string', required: false, desc: 'Omit it to retain original scopes. New scopes must narrow the original authorization and remain permitted by client configuration.' }
              ], response: { status: 200, body: '{ "access_token": "NEW_ACCESS_TOKEN", "refresh_token": "NEW_REFRESH_TOKEN", "token_type": "Bearer", "expires_in": 3600, "scope": "openid profile" }' } },
              { type: 'code', lang: 'http', code: 'POST /oauth2/token HTTP/1.1\nAuthorization: Basic CLIENT_CREDENTIALS\nContent-Type: application/x-www-form-urlencoded\n\ngrant_type=refresh_token&refresh_token=CURRENT_REFRESH_TOKEN' },
              { type: 'note', tone: 'warn', text: 'Store the new refresh token atomically. The old value permits only one successful exchange. Refresh responses do not return ID Tokens. The server still returns a new refresh token if narrowed scopes omit `offline_access`.' }
            ] },
            { id: 'grant-client-credentials', title: 'Client credentials grant', blocks: [
              { type: 'endpoint', method: 'POST', path: '/oauth2/token', summary: 'Issues an access token for the application itself. This grant does not represent a user.', auth: 'Client secret authentication.', params: [
                { name: 'grant_type', in: 'form', type: 'string', required: true, desc: 'Use `client_credentials`.' },
                { name: 'scope', in: 'form', type: 'string', required: false, desc: 'Space-separated registered service scopes. Omit it for an empty scope set.' }
              ], response: { status: 200, body: '{ "access_token": "SERVICE_ACCESS_TOKEN", "token_type": "Bearer", "expires_in": 3600, "scope": "YOUR_SERVICE_SCOPE" }' } },
              { type: 'code', lang: 'http', code: 'POST /oauth2/token HTTP/1.1\nAuthorization: Basic CLIENT_CREDENTIALS\nContent-Type: application/x-www-form-urlencoded\n\ngrant_type=client_credentials&scope=YOUR_SERVICE_SCOPE' },
              { type: 'p', text: 'This grant returns no refresh token or ID Token. The server rejects `openid`, `profile`, `email`, `roles`, and `offline_access`.' },
              { type: 'note', tone: 'info', text: 'The current rejection list does not include `phone`. A registered `phone` scope can therefore appear in a service token. It provides no user phone data and does not permit UserInfo access.' }
            ] }
          ]
        },
        {
          id: 'userinfo', title: 'UserInfo', blocks: [
            { type: 'endpoint', method: 'GET', path: '/oauth2/userinfo', summary: 'Reads the authorized claims for the current user. Only GET is supported.', auth: 'User access token with `openid`.', params: [
              { name: 'Authorization', in: 'header', type: 'string', required: true, desc: 'Use the exact prefix `Bearer ` followed by the access token.' }
            ], response: { status: 200, body: '{ "sub": "USER_ID", "name": "Alice", "preferred_username": "alice", "username": "alice", "picture": "", "description": "", "updated_at": 1796860800, "email": "alice@example.com", "email_verified": true }' } },
            { type: 'p', text: 'The example requires `openid profile email`. The server checks the signature, database record, expiry, and client state. A revoked token or disabled client cannot use this endpoint.' },
            { type: 'p', text: 'The response includes only claims for granted scopes. Without a stored phone, `phone` scope still produces no phone claims. Identify users with `sub`, not with an email address.' }
          ]
        },
        {
          id: 'token-control', title: 'Introspection, revocation, and logout', blocks: [
            { type: 'endpoint', method: 'POST', path: '/oauth2/introspect', summary: 'Checks the current state of an access token issued to this client.', auth: 'Client secret authentication.', params: [
              { name: 'token', in: 'form', type: 'string', required: true, desc: 'The access token to check.' }
            ], response: { status: 200, body: '{ "active": true, "sub": "USER_OR_CLIENT_ID", "aud": "YOUR_CLIENT_ID", "scope": "openid profile", "exp": 1796864400, "iat": 1796860800 }' } },
            { type: 'p', text: 'Invalid, expired, other-client, or unavailable-user tokens return `{ "active": false }`. This endpoint does not introspect refresh tokens. The implementation does not use `token_type_hint`.' },
            { type: 'endpoint', method: 'POST', path: '/oauth2/revoke', summary: 'Revokes one access token or refresh token issued to this client.', auth: 'Client secret authentication.', params: [
              { name: 'token', in: 'form', type: 'string', required: true, desc: 'The access token or refresh token to revoke.' }
            ] },
            { type: 'p', text: 'Revocation returns HTTP 200 with an empty body. Invalid and other-client tokens receive the same response. Revoking one token does not automatically revoke the other token type.' },
            { type: 'endpoint', method: 'GET', path: '/oauth2/logout', summary: 'Ends the current gateway browser session. Success returns HTTP 302.', auth: 'Optional session cookie.', params: [
              { name: 'redirect', in: 'query', type: 'string', required: false, desc: 'Absolute URL permitted by the configured host allowlist. Defaults to `/oauth2/authorize`.' }
            ] },
            { type: 'note', tone: 'warn', text: 'Logout does not revoke OAuth access or refresh tokens. It is not an OIDC RP-Initiated Logout endpoint. Do not expect standard behavior from `id_token_hint` or `post_logout_redirect_uri`.' },
            { type: 'p', text: '`LOGOUT_REDIRECT_HOSTS` permits configured hosts and their subdomains. An empty allowlist disables external redirects. Targets require HTTPS, except local addresses can use HTTP. Logout also removes the current browser account entry.' }
          ]
        },
        {
          id: 'scopes-claims', title: 'Scopes and claims', blocks: [
            { type: 'table', columns: ['Scope', 'Claims or behavior'], rows: [
              ['`openid`', 'Issues an ID Token. Permits user access tokens to call UserInfo. The base user claim is `sub`.'],
              ['`profile`', '`name`, `preferred_username`, `username`, `picture`, `description`, and `updated_at`.'],
              ['`email`', '`email` and `email_verified`. The address can be an internal `@users.invalid` placeholder.'],
              ['`phone`', '`phone_number` and `phone_number_verified`, when a stored phone exists. Numbers use E.164.'],
              ['`roles`', 'Extension claims `role` and `isAdmin`. Use only for explicitly authorized clients.'],
              ['`offline_access`', 'Permits a refresh token in the initial authorization code exchange.'],
              ['Custom service scopes', 'An administrator must permit them in client configuration. They do not automatically add user claims.']
            ] },
            { type: 'p', text: 'User claims appear in UserInfo and the initial ID Token. Access tokens contain `sub`, `type`, `iss`, `aud`, `scope`, `jti`, `iat`, `exp`, and `grant_type`. They do not copy the full user profile.' },
            { type: 'p', text: '`updated_at`, `iat`, and `exp` use Unix seconds. The claims `email_verified`, `phone_number_verified`, and `isAdmin` are booleans. The value of `role` is `user` or `admin`.' },
            { type: 'note', tone: 'warn', text: 'Do not accept a token only because JWT decoding succeeds. A signature does not show database revocation state. Use introspection with the issuing client when immediate revocation checks are required.' }
          ]
        },
        {
          id: 'local-auth', title: 'Registration, codes, and passwords', blocks: [
            { type: 'endpoint', method: 'GET', path: '/api/auth/config', summary: 'Reads login capabilities and the effective minimum password length.', auth: 'Public.', params: [
              { name: 'surface', in: 'query', type: 'string', required: false, desc: 'Use `web` for the web surface. Other requests receive image CAPTCHA configuration.' },
              { name: 'client_id', in: 'query', type: 'string', required: false, desc: 'Application context for registration policy.' }
            ], response: { status: 200, body: '{ "captchaLogin": false, "captchaRegister": false, "captchaProvider": "image", "turnstileSiteKey": "", "loginEmailCode": false, "registrationEnabled": true, "registrationDisabledReason": "", "passwordMinLength": 12 }' } },
            { type: 'endpoint', method: 'GET', path: '/api/captcha', summary: 'Gets a single-use image CAPTCHA. It expires after five minutes.', auth: 'Public.', response: { status: 200, body: '{ "id": "CAPTCHA_ID", "image": "data:image/png;base64,PNG_BYTES", "expiresInMinutes": 5 }' } },
            { type: 'p', text: 'New passwords require at least 12 characters by default. Administrators can set a minimum from 12 to 64. The server also checks common passwords, optional letter-and-digit requirements, and a 72-byte maximum. The configuration value is not the complete policy.' },
            { type: 'endpoint', method: 'POST', path: '/api/email-verification/send', summary: 'Sends a code for registration, password reset, or first-password setup.', auth: 'Same-origin request.', params: [
              { name: 'purpose', in: 'body', type: 'string', required: true, desc: 'Only `register` or `password_reset`.' },
              { name: 'email', in: 'body', type: 'string', required: false, desc: 'Required for email mode. It must not coexist with `username`.' },
              { name: 'username', in: 'body', type: 'string', required: false, desc: 'Required for first-password mode. Purpose must be `password_reset`. The server uses the stored account mailbox.' },
              { name: 'client_id', in: 'body', type: 'string', required: false, desc: 'Application context for registration policy.' }
            ], response: { status: 200, body: '{ "message_key": "email_code.sent", "message": "验证码已发送", "deliveryMode": "smtp" }' } },
            { type: 'p', text: 'Unknown reset addresses and unknown first-password accounts receive a generic acknowledgment. This does not guarantee mail delivery. Codes expire after ten minutes by default. Sends for the same purpose and mailbox require a 60-second interval.' },
            { type: 'endpoint', method: 'POST', path: '/oauth2/register', summary: 'Creates an account with a registration email code. Success also creates a one-day browser session.', auth: 'Same-origin request. Global and application registration policies must permit it.', params: [
              { name: 'email', in: 'body', type: 'string', required: true, desc: 'Valid ASCII email address.' },
              { name: 'email_code', in: 'body', type: 'string', required: true, desc: 'Six-digit registration code. The alias `verification_code` is also accepted.' },
              { name: 'password', in: 'body', type: 'string', required: true, desc: 'New password that satisfies the current policy.' },
              { name: 'confirm_password', in: 'body', type: 'string', required: false, desc: 'Must match the password if nonempty.' },
              { name: 'username', in: 'body', type: 'string', required: false, desc: 'Explicit nonblank values require 1–255 ASCII letters, digits, or underscores. Surrounding whitespace is not permitted.' },
              { name: 'name', in: 'body', type: 'string', required: false, desc: 'Display name. Unicode is accepted.' }
            ], response: { status: 200, body: '{ "redirect": "/profile", "message_key": "auth.login_success", "message": "登录成功" }' } },
            { type: 'p', text: 'An omitted or blank username defaults to the email address. Registration also accepts original OAuth and required CAPTCHA parameters. Without OAuth parameters, the response points to the profile page.' },
            { type: 'note', tone: 'warn', text: 'Registration creates the account and session before it builds the OAuth response. Validate authorization parameters first. An error does not guarantee that no account was created.' },
            { type: 'endpoint', method: 'POST', path: '/api/password-reset', summary: 'Resets a password or sets the first password of a passwordless account. Success does not sign in.', auth: 'Same-origin request and a matching email verification code.', params: [
              { name: 'email', in: 'body', type: 'string', required: false, desc: 'Required for general reset mode. It must not coexist with `username`.' },
              { name: 'username', in: 'body', type: 'string', required: false, desc: 'Required for first-password mode. The account must still have no local password.' },
              { name: 'email_code', in: 'body', type: 'string', required: true, desc: 'Code with purpose `password_reset`. The alias `verification_code` is also accepted.' },
              { name: 'password', in: 'body', type: 'string', required: true, desc: 'New password that satisfies the current policy.' },
              { name: 'confirm_password', in: 'body', type: 'string', required: false, desc: 'Must match the password if nonempty.' }
            ], response: { status: 200, body: '{ "message_key": "auth.password_reset.updated", "message": "密码已重置，请使用新密码登录" }' } },
            { type: 'p', text: 'First-password mode resolves the stored mailbox on each request. It returns 409 if a password already exists. Successful setup or reset revokes the account sessions and OAuth credentials.' },
            { type: 'note', tone: 'info', text: 'Client IDs starting with `qfli`, case-insensitively, cannot create accounts through email registration. Existing-account password reset and first-password setup remain available under their normal rules.' }
          ]
        },
        {
          id: 'login-continuation', title: 'Continue login verification', blocks: [
            { type: 'p', text: 'Local login first checks the password and required CAPTCHA. If TOTP is enabled, it takes precedence. Missing or unverified mailboxes require a mailbox step. The optional email factor does not replace these steps.' },
            { type: 'endpoint', method: 'GET', path: '/oauth2/mfa', summary: 'Shows verification for a valid pending login. Without valid proof, redirects to the login entry.', auth: 'Pending credential, normally from the cookie.' },
            { type: 'endpoint', method: 'GET', path: '/api/v1/auth/oauth/oidc/pending', summary: 'Reads the current pending verification state.', auth: '`X-Oidc-Pending` or the `oidc_pending` cookie.', response: { status: 200, body: '{ "factor": "email_verify", "email": "al***@example.com", "login_url": "/oauth2/authorize", "email_gate": "verify", "mail_version": 0, "code_sent": false, "retry_after": 0 }' } },
            { type: 'table', columns: ['`factor`', 'Next action'], rows: [
              ['`totp`', 'Submit a TOTP verification code or a single-use recovery code.'],
              ['`email`', 'Submit the login code sent by the server.'],
              ['`email_bind`', 'First send a code to a new usable mailbox. Then submit the code.'],
              ['`email_verify`', 'First send a code to the stored mailbox. Then submit the code.']
            ] },
            { type: 'endpoint', method: 'POST', path: '/api/v1/auth/oauth/oidc/email/send', summary: 'Sends a code for a mandatory password-login mailbox step.', auth: 'Pending credential. Machine requests without browser source headers are allowed.', params: [
              { name: 'X-Oidc-Pending', in: 'header', type: 'string', required: false, desc: 'Pending credential. Body `pending_token` or a cookie can also supply it.' },
              { name: 'expected_mail_version', in: 'body', type: 'integer', required: true, desc: 'Current `mail_version`. Must be a nonnegative JSON integer.' },
              { name: 'email', in: 'body', type: 'string', required: false, desc: 'Required for `email_bind`. The `email_verify` step uses the current stored mailbox.' }
            ], response: { status: 200, body: '{ "sent": true, "email_gate": "verify", "email": "al***@example.com", "mail_version": 1, "code_sent": true, "retry_after": 60, "pending_token": "PENDING_TOKEN", "pending_header": "X-Oidc-Pending" }' } },
            { type: 'endpoint', method: 'POST', path: '/api/v1/auth/oauth/oidc/complete', summary: 'Completes the current code step. The result can require another step.', auth: 'Pending credential, not a user access token.', params: [
              { name: 'X-Oidc-Pending', in: 'header', type: 'string', required: false, desc: 'Preferred transport without cookies.' },
              { name: 'pending_token', in: 'body', type: 'string', required: false, desc: 'Alternative to the header. The server uses the cookie if both are absent.' },
              { name: 'code', in: 'body', type: 'string', required: true, desc: 'Verification code or recovery code for the current step.' },
              { name: 'expected_mail_version', in: 'body', type: 'integer', required: false, desc: 'Required for mandatory mailbox steps. Must equal the latest send response version.' }
            ], response: { status: 200, body: '{ "redirect": "/oauth2/authorize?client_id=YOUR_CLIENT_ID&redirect_uri=REGISTERED_URI" }' } },
            { type: 'code', lang: 'http', code: 'POST /api/v1/auth/oauth/oidc/complete HTTP/1.1\nX-Oidc-Pending: PENDING_TOKEN\nContent-Type: application/json\n\n{ "code": "123456" }' },
            { type: 'list', ordered: true, items: [
              'Read the current `factor`.',
              'For a mailbox step, request code delivery first.',
              'Store the send response value `mail_version`.',
              'Submit the code for the current step.',
              'If `next_step` is `true`, store the new pending credential.',
              'Continue with the new verification step.',
              'After final success, use the response value `redirect`.'
            ] },
            { type: 'p', text: 'Local OAuth completion usually returns to the authorization entry. The browser must GET that URL to receive the authorization code. Huawei and native phone OAuth flows can return `authorization_code` directly.' },
            { type: 'note', tone: 'warn', text: 'Pending credentials normally expire within five minutes. Later password-login steps do not extend the original deadline. Each pending step permits at most five verification attempts. Account security changes invalidate old credentials.' },
            { type: 'p', text: 'A mailbox resend changes the version. A stale version returns 409. Failed delivery can also advance the version. Read updated state from the failure response or pending endpoint. Completion cannot override the saved session duration.' }
          ]
        },
        {
          id: 'external-login', title: 'External OIDC and Tianyi accounts', blocks: [
            { type: 'endpoint', method: 'GET', path: '/api/v1/auth/oauth/oidc/config', summary: 'Reads enabled external login entries without provider secrets.', auth: 'Public.', response: { status: 200, body: '{ "enabled": true, "providerName": "Example", "loginUrl": "https://sso.example.com/api/v1/auth/oauth/oidc/login?provider=example", "providers": [{ "key": "example", "providerName": "Example", "loginUrl": "https://sso.example.com/api/v1/auth/oauth/oidc/login?provider=example" }] }' } },
            { type: 'endpoint', method: 'GET', path: '/api/v1/auth/oauth/oidc/login', summary: 'Redirects to a configured OIDC or Tianyi login page.', auth: 'Public for login. Linking and merging require a valid same-origin session.', params: [
              { name: 'provider', in: 'query', type: 'string', required: false, desc: 'Provider key. Specify it in deployments with multiple providers.' },
              { name: 'return_to', in: 'query', type: 'string', required: false, desc: 'Same-origin absolute path after completion. Defaults to `/profile`. External `//` URLs are not allowed.' },
              { name: 'intent', in: 'query', type: 'string', required: false, desc: 'Omit for login. Use `link` or `merge` for identity management.' },
              { name: 'session_days', in: 'query', type: 'string', required: false, desc: 'Exact string `1`, `7`, or `14`. Defaults to `1`.' },
              { name: 'client_id', in: 'query', type: 'string', required: false, desc: 'Gateway application context for registration policy. This field alone does not start gateway OAuth authorization.' }
            ] },
            { type: 'p', text: 'To continue gateway OAuth, set `return_to` to the same-origin authorization path with its complete parameters. URL-encode the whole path. The gateway generates separate provider `state` and `nonce` values.' },
            { type: 'endpoint', method: 'GET', path: '/api/v1/auth/oauth/oidc/callback', summary: 'Handles the provider callback. This is not your application callback URL.', auth: 'Matching signed state cookie and provider response.', params: [
              { name: 'code', in: 'query', type: 'string', required: false, desc: 'Required for a successful OIDC callback.' },
              { name: 'state', in: 'query', type: 'string', required: false, desc: 'OIDC callback state must match the initiating state.' },
              { name: 'error', in: 'query', type: 'string', required: false, desc: 'Provider error when authorization fails.' },
              { name: 'error_description', in: 'query', type: 'string', required: false, desc: 'Provider error description.' },
              { name: 'appId', in: 'query', type: 'string', required: false, desc: 'Used by Tianyi callbacks.' },
              { name: 'paras', in: 'query', type: 'string', required: false, desc: 'Encrypted Tianyi callback parameters.' },
              { name: 'sign', in: 'query', type: 'string', required: false, desc: 'Tianyi callback signature.' }
            ] },
            { type: 'p', text: 'State expires after ten minutes. Failures usually redirect to login or profile. Error query fields are `oidc_error` and `oidc_error_description`. Successful authentication can first require the MFA page.' },
            { type: 'note', tone: 'warn', text: 'A matching external email does not automatically link an existing account. Sign in to that account before explicit linking. Tianyi proves only an application-scoped openId, not phone or email ownership. Tianyi does not support `merge`.' },
            { type: 'p', text: 'Link and merge initiation require a session younger than five minutes. OIDC merge also checks freshness at callback and transaction time. Only a disposable ordinary source account can merge. The target retains its profile and authenticators.' },
            { type: 'p', text: 'Merging transfers identities and application usage. It revokes other target sessions and target OAuth credentials. It retains the current target session. A source with credentials, a phone, or meaningful profile changes can require manual review.' }
          ]
        },
        {
          id: 'huawei-login', title: 'Huawei Account Kit quick login', blocks: [
            { type: 'p', text: 'The native application first obtains a short-lived code from the Huawei SDK. Its application server sends that code to the gateway. Only the gateway sends provider secrets to Huawei. A Huawei code is not a gateway authorization code.' },
            { type: 'endpoint', method: 'GET', path: '/api/v1/auth/oauth/huawei/config', summary: 'Reads Huawei providers and completion URLs.', auth: 'Public.', response: { status: 200, body: '{ "enabled": true, "providers": [{ "key": "huawei-main", "providerName": "华为账号" }], "quickLoginUrl": "https://sso.example.com/api/v1/auth/oauth/huawei/quick-login", "mfaCompleteUrl": "https://sso.example.com/api/v1/auth/oauth/oidc/complete", "phoneAutolink": true }' } },
            { type: 'endpoint', method: 'POST', path: '/api/v1/auth/oauth/huawei/quick-login', summary: 'Exchanges a Huawei code. Returns a binding decision, MFA, browser session, or gateway authorization code.', auth: 'Machine request. Direct linking and merging also require a valid gateway session.', params: [
              { name: 'authorizationCode', in: 'body', type: 'string', required: true, desc: 'Fresh Huawei SDK code. The alias `code` is accepted. Both values must agree if supplied together.' },
              { name: 'provider', in: 'body', type: 'string', required: false, desc: 'Huawei provider key. Can be omitted when only one provider is available.' },
              { name: 'intent', in: 'body', type: 'string', required: false, desc: 'Omit for login. Use `link` to link or `merge` to merge.' },
              { name: 'client_id', in: 'body', type: 'string', required: false, desc: 'Required for OAuth handoff. Supply it together with `redirect_uri`.' },
              { name: 'redirect_uri', in: 'body', type: 'string', required: false, desc: 'Registered OAuth redirect URI.' },
              { name: 'scope', in: 'body', type: 'string', required: false, desc: 'OAuth scopes. Request `phone` explicitly when full phone disclosure is required.' },
              { name: 'state', in: 'body', type: 'string', required: false, desc: 'Gateway OAuth correlation value.' },
              { name: 'nonce', in: 'body', type: 'string', required: false, desc: 'Gateway ID Token correlation value.' },
              { name: 'code_challenge', in: 'body', type: 'string', required: false, desc: 'S256 challenge for OAuth handoff.' },
              { name: 'code_challenge_method', in: 'body', type: 'string', required: false, desc: 'Use `S256` with PKCE.' },
              { name: 'return_to', in: 'body', type: 'string', required: false, desc: 'MFA completion path without OAuth handoff. Defaults to `/profile`.' },
              { name: 'session_days', in: 'body', type: 'integer', required: false, desc: 'Browser session duration: `1`, `7`, or `14`. Defaults to `1`.' }
            ] },
            { type: 'table', columns: ['Result', 'Response and action'], rows: [
              ['Binding decision', '`binding_required: true`, `binding_token`, `phone_available`, and `phone_status`. No account has been created yet.'],
              ['MFA', '`mfa_required: true`, `factor`, `email`, `pending_token`, and `pending_header`. Complete verification.'],
              ['OAuth handoff', '`authorization_code`, `state`, `redirect_uri`, `redirect`, `user`, `phone`, `phoneStatus`, and `phoneBinding`. No gateway session is created.'],
              ['Session login', '`user`, `phone`, `phoneStatus`, and `phoneBinding`, plus a session cookie.'],
              ['Direct link', '`linked: true`, with user and phone results.'],
              ['Merge', '`merged: true`, with user and phone results. An identity already on the target returns `merged: false`, `linked: true`.']
            ] },
            { type: 'endpoint', method: 'POST', path: '/api/v1/auth/oauth/huawei/bind', summary: 'Links the pending Huawei identity to an authenticated existing account.', auth: 'User access token for the same OAuth client, with `openid`.', params: [
              { name: 'Authorization', in: 'header', type: 'string', required: true, desc: '`Bearer ACCESS_TOKEN`. A session cookie is not a substitute.' },
              { name: 'binding_token', in: 'body', type: 'string', required: true, desc: 'Pending binding credential. Success consumes it.' }
            ], response: { status: 200, body: '{ "linked": true }' } },
            { type: 'endpoint', method: 'POST', path: '/api/v1/auth/oauth/huawei/skip', summary: 'Creates or resolves an account from the pending identity, then continues login.', auth: 'Machine request and pending binding credential.', params: [
              { name: 'binding_token', in: 'body', type: 'string', required: true, desc: 'Pending binding credential.' },
              { name: 'client_id', in: 'body', type: 'string', required: false, desc: 'Must match the initial request. OAuth callers must resend all authorization parameters.' },
              { name: 'redirect_uri', in: 'body', type: 'string', required: false, desc: 'Original OAuth redirect URI. Also resend scopes, state, and PKCE parameters.' }
            ] },
            { type: 'p', text: 'Binding credentials expire within five minutes. They exist only in the current process memory. A process restart loses them. The `skip` operation remains subject to the global registration switch.' },
            { type: 'p', text: 'Final `phone` contains only a complete number verified by this Huawei exchange. The value of `phoneStatus` is `verified`, `conflict`, `unverified`, or `not_returned`. OAuth without granted `phone` uses `scope_not_granted`.' },
            { type: 'p', text: 'OAuth responses without phone scope also clear phone fields in the user object. A phone conflict never overwrites the stored number. The stored number can therefore differ from the number verified in this exchange.' },
            { type: 'note', tone: 'warn', text: 'QFLI clients require a complete verified phone from this exchange. Otherwise quick login, direct linking, bind, and skip return 403 `huawei_verified_phone_required`. Merge is exempt. Other clients do not have this mandatory requirement.' },
            { type: 'p', text: '`phoneAutolink` controls matching by the same verified phone. New deployments currently enable it by default. Read the actual value. Number reassignment can affect account ownership, so operators must assess this policy.' },
            { type: 'p', text: 'Huawei UnionID matches across applications only within the same nonempty `huaweiUnionScope`. Each application retains its own OpenID record. Conflicting historical account bindings do not merge automatically.' },
            { type: 'p', text: '`intent: merge` requires a target session younger than five minutes and a fresh Huawei code. A source with a password, authenticator, credits, or modified profile requires manual review.' },
            { type: 'p', text: 'Huawei MFA completion keeps the same OAuth handoff and phone-scope rules. Without OAuth handoff, completion creates a session and returns user and phone results. Pending responses are not final user data.' },
            { type: 'p', text: '`phoneBinding` reports the local phone write: `none`, `unverified`, `conflict`, `bound`, `verified`, or `unchanged`. Merge responses can also contain `phoneTransferred`.' },
            { type: 'note', tone: 'warn', text: 'Check the complete OAuth parameters first. Huawei identity and phone writes can precede authorization-response validation. An error does not guarantee that no account binding changed.' },
            { type: 'note', tone: 'info', text: 'Quick login has an additional limit of 30 requests per IP per ten minutes. Invalid upstream codes return 400, missing permission 403, configuration failures 503, and upstream failures 502.' }
          ]
        },
        {
          id: 'phone-login', title: 'Carrier phone and SMS login', blocks: [
            { type: 'p', text: 'These endpoints use configured Aliyun phone authentication. They accept only complete mainland China mobile numbers. Public configuration determines channel availability. Tianyi account authorization belongs to the previous section and supplies no phone proof.' },
            { type: 'endpoint', method: 'GET', path: '/api/auth/phone/config', summary: 'Reads H5, App, and SMS capabilities.', auth: 'Public.', params: [
              { name: 'client_id', in: 'query', type: 'string', required: false, desc: 'Application context for account creation policy.' }
            ], response: { status: 200, body: '{ "h5": { "enabled": false, "available": false, "sdkUrl": "" }, "app": { "enabled": false, "available": false }, "sms": { "enabled": false, "available": false, "resendSeconds": 60 }, "registrationEnabled": false }' } },
            { type: 'table', columns: ['Login context parameter', 'Description'], rows: [
              ['`session_days`', 'JSON integer `1`, `7`, or `14`. Defaults to `1`.'],
              ['`return_to`', 'Same-origin completion path. Defaults to `/profile`.'],
              ['OAuth parameters', '`client_id`, `redirect_uri`, `scope`, `state`, `nonce`, `response_type`, and PKCE parameters. Authorization entry validation rules apply.']
            ] },
            { type: 'endpoint', method: 'POST', path: '/api/auth/phone/h5/token', summary: 'Gets H5 SDK tokens and a login challenge ID. The body can include login context.', auth: 'Same-origin browser request.', response: { status: 200, body: '{ "accessToken": "H5_PROVIDER_TOKEN", "jwtToken": "H5_PROVIDER_JWT", "challengeId": "CHALLENGE_ID" }' } },
            { type: 'endpoint', method: 'POST', path: '/api/auth/phone/h5/login', summary: 'Continues login with H5 SDK proof.', auth: 'Same-origin browser request.', params: [
              { name: 'challengeId', in: 'body', type: 'string', required: true, desc: 'Challenge ID from the H5 token response.' },
              { name: 'spToken', in: 'body', type: 'string', required: true, desc: 'SDK proof after the user completes carrier authorization.' }
            ] },
            { type: 'endpoint', method: 'POST', path: '/api/auth/phone/app/login', summary: 'Signs in with native SDK proof. The body can include login context.', auth: 'Machine request.', params: [
              { name: 'accessToken', in: 'body', type: 'string', required: true, desc: 'Carrier native SDK token, not a gateway access token.' }
            ] },
            { type: 'endpoint', method: 'POST', path: '/api/auth/phone/sms/send', summary: 'Sends an SMS login code. The body can include login context.', auth: 'Machine request or same-origin browser request.', params: [
              { name: 'phone', in: 'body', type: 'string', required: true, desc: 'Complete mainland China mobile number. Prefer E.164 with `+86`.' }
            ], response: { status: 200, body: '{ "challengeId": "CHALLENGE_ID", "retryAfter": 60, "expiresIn": 300 }' } },
            { type: 'endpoint', method: 'POST', path: '/api/auth/phone/sms/login', summary: 'Verifies the current SMS login challenge.', auth: 'Machine request or same-origin browser request.', params: [
              { name: 'challengeId', in: 'body', type: 'string', required: true, desc: 'Challenge ID from this SMS send response.' },
              { name: 'code', in: 'body', type: 'string', required: true, desc: 'An exact six-digit string.' }
            ] },
            { type: 'p', text: 'Login can first return an MFA credential. Native OAuth success returns an authorization code without a gateway session. Browser flows create a session and return `redirect`. Phone disclosure still requires granted `phone` scope.' },
            { type: 'note', tone: 'warn', text: 'An unverified stored phone cannot claim an account through login. New account creation requires global and phone-channel registration permission. QFLI clients cannot create accounts through these channels.' },
            { type: 'p', text: 'SMS and H5 challenges expire within five minutes. SMS sends require 60 seconds between requests, with ten sends per phone per hour. Each challenge permits five attempts. A new SMS invalidates previous SMS challenges.' },
            { type: 'endpoint', method: 'POST', path: '/api/profile/phone/sms/send', summary: 'Sends verification SMS to the current account phone.', auth: 'Same-origin request and session cookie. No phone body field is required.', response: { status: 200, body: '{ "challengeId": "CHALLENGE_ID", "retryAfter": 60, "expiresIn": 300 }' } },
            { type: 'endpoint', method: 'POST', path: '/api/profile/phone/sms/verify', summary: 'Verifies the current account phone without replacing it.', auth: 'The same valid session that started verification.', params: [
              { name: 'challengeId', in: 'body', type: 'string', required: true, desc: 'Challenge ID from account-phone SMS delivery.' },
              { name: 'code', in: 'body', type: 'string', required: true, desc: 'An exact six-digit string.' }
            ] }
          ]
        },
        {
          id: 'account', title: 'Session account and profile', blocks: [
            { type: 'endpoint', method: 'GET', path: '/api/me', summary: 'Reads the current account and its external identities.', auth: 'Session cookie. Response shape is `{ user }`.' },
            { type: 'endpoint', method: 'GET', path: '/api/profile', summary: 'Returns the same current-account projection as `/api/me`.', auth: 'Session cookie.' },
            { type: 'p', text: 'The user object includes ID, username, email, name, avatar, role, and status. It also includes phone fields, verification flags, timestamps, and external identities. It contains no password or client secret. OAuth scope filtering does not apply to this object.' },
            { type: 'table', columns: ['User fields', 'Description'], rows: [
              ['`id`, `username`, `email`, `name`, `avatar`', 'Account identifiers and profile. Username is for login. Name is for display.'],
              ['`role`, `isAdmin`, `status`, `banned`', 'Role, administrator flag, `active` or `deleted` state, and ban flag.'],
              ['`emailVerified`, `totpEnabled`, `captchaRequired`', 'Mailbox, authenticator, and CAPTCHA state flags.'],
              ['`phoneCountryCode`, `phoneNationalNumber`, `phoneE164`, `phoneMasked`', 'Country code, national number, full E.164 value, and display mask.'],
              ['`phoneVerified`, `phoneVerifiedAt`', 'Phone verification state and time. Missing time is null.'],
              ['`description`, `credits`, `lastLoginIp`, `createdAt`, `updatedAt`', 'Description, credits, last login IP, and profile timestamps.'],
              ['`identities`', 'External identities added by read endpoints. Includes provider, primary and secondary identifiers, profile snapshot, and timestamps.']
            ] },
            { type: 'endpoint', method: 'PUT', path: '/api/profile', summary: 'Updates the current profile. Some security changes revoke old credentials.', auth: 'Same-origin request and session cookie.', params: [
              { name: 'name', in: 'body', type: 'string', required: false, desc: 'Nonempty display name. Changes require content moderation.' },
              { name: 'description', in: 'body', type: 'string', required: false, desc: 'Profile description. Maximum 500 characters. Changes require content moderation.' },
              { name: 'email', in: 'body', type: 'string', required: false, desc: 'New email. The first request sends mail without saving the new address.' },
              { name: 'email_code', in: 'body', type: 'string', required: false, desc: 'Supply it to confirm the new address.' },
              { name: 'newPassword', in: 'body', type: 'string', required: false, desc: 'New password. An existing password requires the current password.' },
              { name: 'currentPassword', in: 'body', type: 'string', required: false, desc: 'Current password. Also required for email or phone changes with an older session.' },
              { name: 'phone', in: 'body', type: 'string', required: false, desc: 'Full phone number. An empty string or null removes the binding.' },
              { name: 'phoneCountryCode', in: 'body', type: 'string', required: false, desc: 'International country code when submitting separate phone parts.' },
              { name: 'phoneNumber', in: 'body', type: 'string', required: false, desc: 'National number submitted with the country code.' }
            ] },
            { type: 'p', text: 'The username is read-only. Avatar input can repeat the current value but cannot change it. A regular user cannot verify a phone with `phoneVerified`. A changed phone clears previous verification.' },
            { type: 'p', text: 'Email or phone changes require a login younger than five minutes or the current password. Password, email, or phone changes revoke previous sessions and OAuth credentials. The replacement current session retains its original deadline.' },
            { type: 'p', text: 'Email changes first return `require_email_code: true`. Submit the new address again with its code. The current final profile update does not explicitly set `emailVerified: true`. Do not assume the response marks the new mailbox verified.' },
            { type: 'endpoint', method: 'GET', path: '/api/account/identities', summary: 'Reads the current account external identities. Response shape is `{ identities }`.', auth: 'Session cookie.' },
            { type: 'endpoint', method: 'DELETE', path: '/api/account/identities/:id', summary: 'Unlinks one external identity owned by the account. Success returns 204.', auth: 'Same-origin request and session cookie.', params: [
              { name: 'id', in: 'path', type: 'string', required: true, desc: 'Owned identity record ID. At least one external identity must remain.' }
            ] },
            { type: 'endpoint', method: 'GET', path: '/api/account/applications', summary: 'Reads application usage and identity binding summaries for the current account.', auth: 'Session cookie. Response includes `applications` and `bindings`.' }
          ], children: [
            { id: 'account-sessions', title: 'Session management', blocks: [
              { type: 'endpoint', method: 'GET', path: '/api/account/sessions', summary: 'Lists active account sessions with IDs, IP addresses, devices, and expiry times.', auth: 'Session cookie.' },
              { type: 'endpoint', method: 'POST', path: '/api/account/sessions/revoke-others', summary: 'Revokes other browser sessions for the account. It does not revoke OAuth tokens.', auth: 'Same-origin request and session cookie.' },
              { type: 'endpoint', method: 'DELETE', path: '/api/account/sessions/:id', summary: 'Revokes one owned session. Success returns 204.', auth: 'Same-origin request and session cookie.', params: [
                { name: 'id', in: 'path', type: 'string', required: true, desc: 'Owned session record ID. The current session can be selected.' }
              ] }
            ] },
            { id: 'browser-accounts', title: 'Browser account list', blocks: [
              { type: 'endpoint', method: 'GET', path: '/api/auth/accounts', summary: 'Reads valid accounts saved in this browser. At most five are retained.', auth: 'Signed HttpOnly browser-account cookie.', response: { status: 200, body: '{ "accounts": [{ "id": "USER_ID", "username": "alice", "name": "Alice", "current": true }], "currentAccountId": "USER_ID" }' } },
              { type: 'endpoint', method: 'POST', path: '/api/auth/accounts/switch', summary: 'Switches to a valid account already saved in this browser. It does not extend the session.', auth: 'Same-origin request and valid saved-session proof.', params: [
                { name: 'accountId', in: 'body', type: 'string', required: true, desc: 'Account ID from the list.' }
              ] },
              { type: 'endpoint', method: 'POST', path: '/api/auth/accounts/remove', summary: 'Removes a browser account and revokes its saved session.', auth: 'Same-origin request and valid saved-session proof.', params: [
                { name: 'accountId', in: 'body', type: 'string', required: true, desc: 'Account ID from the list. This does not delete the gateway account.' }
              ] }
            ] }
          ]
        },
        {
          id: 'authenticators', title: 'TOTP authenticators', blocks: [
            { type: 'p', text: 'These endpoints use a session cookie. Writes require the same origin. Setup expires within five minutes. Authenticator security changes revoke other sessions and OAuth credentials, but retain the current session.' },
            { type: 'endpoint', method: 'GET', path: '/api/account/totp', summary: 'Reads enabled state, remaining recovery-code count, and the authenticator list.', auth: 'Session cookie.' },
            { type: 'endpoint', method: 'POST', path: '/api/account/totp/authenticators/setup', summary: 'Stages an authenticator. Returns `id`, `secret`, `otpauthUri`, `qrDataUrl`, and `expiresAt`.', auth: 'Session cookie. First setup requires recent login. Additional setup requires existing authenticator proof.', params: [
              { name: 'name', in: 'body', type: 'string', required: true, desc: 'Authenticator name. Maximum 64 characters.' },
              { name: 'code', in: 'body', type: 'string', required: false, desc: 'Required when TOTP is enabled. Use an existing verification code or recovery code.' }
            ] },
            { type: 'endpoint', method: 'POST', path: '/api/account/totp/authenticators/:id/confirm', summary: 'Checks the new device code and activates it. First activation returns recovery codes.', auth: 'The same session that started setup.', params: [
              { name: 'id', in: 'path', type: 'string', required: true, desc: 'Setup request ID.' },
              { name: 'code', in: 'body', type: 'string', required: true, desc: 'Verification code from the new authenticator.' }
            ] },
            { type: 'endpoint', method: 'DELETE', path: '/api/account/totp/authenticators/:id', summary: 'Deletes an authenticator or a setup request owned by this session.', auth: 'Session cookie.', params: [
              { name: 'id', in: 'path', type: 'string', required: true, desc: 'Authenticator ID. Use `legacy` for the older device record.' },
              { name: 'code', in: 'body', type: 'string', required: false, desc: 'Required for an activated device. Use a verification code or recovery code.' }
            ] },
            { type: 'endpoint', method: 'POST', path: '/api/account/totp/recovery-codes', summary: 'Generates ten new recovery codes. All previous recovery codes become invalid.', auth: 'Session cookie and a valid TOTP verification code.', params: [
              { name: 'code', in: 'body', type: 'string', required: true, desc: 'Authenticator verification code. A recovery code is not accepted here.' }
            ] },
            { type: 'endpoint', method: 'POST', path: '/api/account/totp/disable', summary: 'Disables all authenticators and clears recovery codes.', auth: 'Same-origin session.', params: [
              { name: 'code', in: 'body', type: 'string', required: false, desc: 'Required when TOTP is enabled. Use a verification code or recovery code.' }
            ] },
            { type: 'endpoint', method: 'POST', path: '/api/account/totp/setup', summary: 'Legacy first-setup entry without a device name. Returns a conflict if TOTP is already enabled.', auth: 'Same-origin recent session.' },
            { type: 'endpoint', method: 'POST', path: '/api/account/totp/enable', summary: 'Confirms the legacy first-setup request.', auth: 'The same session that started setup.', params: [
              { name: 'code', in: 'body', type: 'string', required: true, desc: 'Verification code from the new authenticator.' }
            ] },
            { type: 'note', tone: 'warn', text: 'Store recovery codes offline. The server returns their plaintext only at generation. Do not log QR codes, shared secrets, verification codes, or recovery codes.' }
          ]
        },
        {
          id: 'client-registration', title: 'Administrator client registration', blocks: [
            { type: 'p', text: 'There is no public dynamic registration endpoint. Administrators configure clients through the console or these APIs. Every write requires a same-origin administrator session.' },
            { type: 'endpoint', method: 'GET', path: '/api/clients', summary: 'Lists clients without secrets.', auth: 'Administrator session.' },
            { type: 'endpoint', method: 'POST', path: '/api/clients', summary: 'Creates a client. The server generates a random secret when none is supplied.', auth: 'Same-origin administrator session.', params: [
              { name: 'id', in: 'body', type: 'string', required: true, desc: '2–128 characters. Start with an ASCII letter or digit. Later characters permit letters, digits, hyphens, and underscores.' },
              { name: 'name', in: 'body', type: 'string', required: true, desc: 'Nonempty name. Maximum 255 characters.' },
              { name: 'secret', in: 'body', type: 'string', required: false, desc: '32–256 bytes. Missing or blank input generates a secret.' },
              { name: 'redirectUris', in: 'body', type: 'string[] | string', required: true, desc: '1–30 redirect URIs. String input uses newlines or commas.' },
              { name: 'scopes', in: 'body', type: 'string[] | string', required: true, desc: '1–50 scopes. String input uses newlines or commas, not spaces.' },
              { name: 'logoUrl', in: 'body', type: 'string', required: false, desc: 'HTTPS image URL without embedded credentials.' },
              { name: 'isActive', in: 'body', type: 'boolean', required: false, desc: 'Defaults to `true`.' },
              { name: 'requirePkce', in: 'body', type: 'boolean', required: false, desc: 'Defaults to `true`. Keep it enabled.' }
            ], response: { status: 201, body: '{ "client": { "id": "example-app", "name": "Example app", "redirectUris": ["https://app.example.com/callback"], "scopes": ["openid", "profile"], "isActive": true, "requirePkce": true }, "clientSecret": "SAVE_THIS_SECRET" }' } },
            { type: 'endpoint', method: 'PUT', path: '/api/clients/:id', summary: 'Replaces client configuration. This is not an arbitrary partial-field update.', auth: 'Same-origin administrator session.', params: [
              { name: 'id', in: 'path', type: 'string', required: true, desc: 'Existing client ID.' },
              { name: 'name', in: 'body', type: 'string', required: true, desc: 'Name from the complete configuration.' },
              { name: 'redirectUris', in: 'body', type: 'string[] | string', required: true, desc: 'Complete redirect URI list.' },
              { name: 'scopes', in: 'body', type: 'string[] | string', required: true, desc: 'Complete scope list.' },
              { name: 'secret', in: 'body', type: 'string', required: false, desc: 'A nonempty value rotates the secret. Missing or blank input retains the previous secret.' },
              { name: 'isActive', in: 'body', type: 'boolean', required: false, desc: 'Omission retains the current value.' },
              { name: 'requirePkce', in: 'body', type: 'boolean', required: false, desc: 'Omission retains the current value.' },
              { name: 'logoUrl', in: 'body', type: 'string', required: false, desc: 'Omission clears the value. Repeat the existing value for a PKCE-only change.' }
            ] },
            { type: 'endpoint', method: 'DELETE', path: '/api/clients/:id', summary: 'Deletes a client and returns confirmation JSON.', auth: 'Same-origin administrator session.', params: [
              { name: 'id', in: 'path', type: 'string', required: true, desc: 'Existing client ID.' }
            ] },
            { type: 'p', text: 'Redirect URIs require exact matching. Production accepts only HTTPS. Development permits HTTP only for loopback hosts. URIs must not contain credentials or fragments and must not exceed 2048 characters.' },
            { type: 'note', tone: 'warn', text: 'Only creation or explicit secret replacement returns usable plaintext. New secrets are stored as salted hashes. Save the plaintext securely at once. Lists and later reads cannot recover it.' },
            { type: 'p', text: 'Updates revoke client access and refresh tokens. They usually revoke authorization codes too. A PKCE-only change preserves existing codes, including their original verification rules.' }
          ]
        },
        {
          id: 'admin-api', title: 'Administrator users and tokens', blocks: [
            { type: 'p', text: 'These endpoints require an administrator session. A Bearer access token cannot replace that session. Missing resources usually return 404. Writes require the same origin.' },
            { type: 'endpoint', method: 'GET', path: '/api/users', summary: 'Returns the complete user array with external identities. There is no server pagination parameter.', auth: 'Administrator session.' },
            { type: 'endpoint', method: 'GET', path: '/api/users/:id', summary: 'Reads one user. Response shape is `{ user }`.', auth: 'Administrator session.', params: [{ name: 'id', in: 'path', type: 'string', required: true, desc: 'User ID.' }] },
            { type: 'endpoint', method: 'PUT', path: '/api/users/:id', summary: 'Updates role, ban state, profile, or verification state.', auth: 'Same-origin administrator session.', params: [
              { name: 'id', in: 'path', type: 'string', required: true, desc: 'User ID.' },
              { name: 'role', in: 'body', type: 'string', required: false, desc: '`user` or `admin`. You cannot remove your own administrator role.' },
              { name: 'banned', in: 'body', type: 'boolean', required: false, desc: 'Ban state. The current administrator cannot be banned.' },
              { name: 'name', in: 'body', type: 'string', required: false, desc: 'Nonempty display name.' },
              { name: 'email', in: 'body', type: 'string', required: false, desc: 'Valid email address.' },
              { name: 'emailVerified', in: 'body', type: 'boolean', required: false, desc: 'Administrator assertion of email verification.' },
              { name: 'phone', in: 'body', type: 'string', required: false, desc: 'Full number. Separate `phoneCountryCode` and `phoneNumber` are also accepted.' },
              { name: 'phoneVerified', in: 'body', type: 'boolean', required: false, desc: 'Strict boolean. `true` requires a valid bound phone.' },
              { name: 'captchaRequired', in: 'body', type: 'boolean', required: false, desc: 'Requires CAPTCHA on a later password login.' },
              { name: 'avatar', in: 'body', type: 'string', required: false, desc: 'Administrator-supplied avatar value. Unlike the personal profile endpoint, this field can change.' },
              { name: 'description', in: 'body', type: 'string', required: false, desc: 'Description. Maximum 500 characters.' },
              { name: 'credits', in: 'body', type: 'integer', required: false, desc: 'Nonnegative integer.' }
            ] },
            { type: 'p', text: 'Security changes revoke user sessions and OAuth credentials. An administrator self-update retains the current session. The last administrator cannot be demoted. A changed phone clears verification unless the request explicitly sets `phoneVerified: true`.' },
            { type: 'endpoint', method: 'DELETE', path: '/api/users/:id', summary: 'Deletes a user, except the current or last administrator. Success returns 204.', auth: 'Same-origin administrator session.', params: [{ name: 'id', in: 'path', type: 'string', required: true, desc: 'User ID. This is not the permanent erasure service.' }] },
            { type: 'endpoint', method: 'GET', path: '/api/users/:id/identities', summary: 'Reads external identities for one user.', auth: 'Administrator session.', params: [{ name: 'id', in: 'path', type: 'string', required: true, desc: 'User ID.' }] },
            { type: 'endpoint', method: 'POST', path: '/api/users/:id/revoke-sessions', summary: 'Revokes all user sessions and OAuth credentials.', auth: 'Same-origin administrator session.', params: [{ name: 'id', in: 'path', type: 'string', required: true, desc: 'User ID.' }] },
            { type: 'endpoint', method: 'POST', path: '/api/users/:id/totp/reset', summary: 'Resets all user TOTP devices and recovery codes.', auth: 'Same-origin administrator session.', params: [{ name: 'id', in: 'path', type: 'string', required: true, desc: 'User ID. The operation revokes OAuth credentials and other sessions.' }] },
            { type: 'endpoint', method: 'GET', path: '/api/admin/account-bindings', summary: 'Reads account, external identity, and application usage summaries.', auth: 'Administrator session. Response shape is `{ accounts }`.' },
            { type: 'endpoint', method: 'GET', path: '/api/tokens', summary: 'Lists access-token audit data without raw tokens.', auth: 'Administrator session.' },
            { type: 'endpoint', method: 'DELETE', path: '/api/tokens/:id', summary: 'Deletes one access token. Success returns 204. It does not delete refresh tokens.', auth: 'Same-origin administrator session.', params: [{ name: 'id', in: 'path', type: 'string', required: true, desc: 'Access-token record ID, not the token string.' }] }
          ], children: [
            { id: 'user-import', title: 'User import', blocks: [
              { type: 'endpoint', method: 'POST', path: '/api/users/import', summary: 'Imports UTF-8 CSV or JSON user data.', auth: 'Same-origin administrator session.', params: [
                { name: 'Content-Type', in: 'header', type: 'string', required: true, desc: 'Files use `application/octet-stream`. Pasted text uses `application/json`.' },
                { name: 'content', in: 'body', type: 'string', required: false, desc: 'CSV or JSON text in JSON mode. Raw-file mode sends file bytes directly.' }
              ], response: { status: 200, body: '{ "createdCount": 1, "skippedCount": 0, "importedWithoutEmail": [{ "row": 1, "username": "alice" }], "created": [{ "id": "USER_ID", "username": "alice" }], "skipped": [] }' } },
              { type: 'p', text: 'The example selects fields from the created user. The total request limit is 10 MiB, or 10485760 bytes. There is no fixed row limit within that bound.' },
              { type: 'p', text: 'JSON text accepts a user array or an object with a `users` array. Headerless CSV uses `username,email,name,password,role`. Duplicate accounts are skipped per row without overwriting existing users.' },
              { type: 'p', text: 'Supported CSV columns are `username`, `email`, `name`, `password`, `role`, `nickname`, `photo`, `description`, `credits`, `qq_login_openid`, `ip`, `ischeck`, `state`, `create_time`, and `update_time`.' },
              { type: 'p', text: 'Username-only records can import. Missing mailboxes use unbound placeholders and appear in `importedWithoutEmail`. Nonempty invalid addresses are skipped. Accounts with neither a password nor a usable mailbox require administrator help.' },
              { type: 'note', tone: 'warn', text: 'Import writes rows individually, not as one atomic batch. An error or disconnect can occur after some accounts are created. Inspect results before a safe retry.' }
            ] }
          ]
        },
        {
          id: 'admin-settings', title: 'Administrator runtime settings', blocks: [
            { type: 'p', text: 'These endpoints manage a deployment, not application login. All require an administrator session. All writes require the same origin. Secret reads return presence flags only.' },
            { type: 'endpoint', method: 'GET', path: '/api/admin/security', summary: 'Reads registration, CAPTCHA, MFA, password, and Huawei phone policy.', auth: 'Administrator session.' },
            { type: 'endpoint', method: 'PUT', path: '/api/admin/security', summary: 'Updates supplied security settings. Omitted fields retain their values.', auth: 'Same-origin administrator session.', params: [
              { name: 'captchaLogin', in: 'body', type: 'boolean', required: false, desc: 'Login CAPTCHA switch.' },
              { name: 'captchaRegister', in: 'body', type: 'boolean', required: false, desc: 'Registration CAPTCHA switch.' },
              { name: 'loginEmailCode', in: 'body', type: 'boolean', required: false, desc: 'Optional login email factor.' },
              { name: 'registrationEnabled', in: 'body', type: 'boolean', required: false, desc: 'Global registration switch.' },
              { name: 'totpAllowed', in: 'body', type: 'boolean', required: false, desc: 'Authenticator setup switch.' },
              { name: 'passwordRequireMixed', in: 'body', type: 'boolean', required: false, desc: 'Requires letters and digits in new passwords.' },
              { name: 'anomalyDetection', in: 'body', type: 'boolean', required: false, desc: 'Unusual-login detection.' },
              { name: 'huaweiPhoneAutolink', in: 'body', type: 'boolean', required: false, desc: 'Links Huawei identities through the same verified phone.' },
              { name: 'passwordMinLength', in: 'body', type: 'integer', required: false, desc: '12–64.' },
              { name: 'loginMaxAttempts', in: 'body', type: 'integer', required: false, desc: '1–100.' },
              { name: 'loginLockoutMinutes', in: 'body', type: 'integer', required: false, desc: '1–1440 minutes.' }
            ] },
            { type: 'endpoint', method: 'GET', path: '/api/admin/security/logs', summary: 'Reads recent login and administrator action records.', auth: 'Administrator session.', params: [{ name: 'limit', in: 'query', type: 'integer', required: false, desc: 'Defaults to 50. Storage limits the value to 1–200.' }] },
            { type: 'endpoint', method: 'GET', path: '/api/admin/smtp', summary: 'Reads SMTP host, port, account, sender, and `hasPassword`.', auth: 'Administrator session.' },
            { type: 'endpoint', method: 'PUT', path: '/api/admin/smtp', summary: 'Saves SMTP configuration across restarts.', auth: 'Same-origin administrator session.', params: [
              { name: 'host', in: 'body', type: 'string', required: false, desc: 'SMTP host. Maximum 253 characters.' },
              { name: 'port', in: 'body', type: 'integer', required: false, desc: '1–65535.' },
              { name: 'user', in: 'body', type: 'string', required: false, desc: 'SMTP account. Maximum 320 characters.' },
              { name: 'from', in: 'body', type: 'string', required: false, desc: 'Sender. Maximum 320 characters.' },
              { name: 'password', in: 'body', type: 'string', required: false, desc: 'New password. Empty input retains the current value. Maximum 4096 characters.' },
              { name: 'clearPassword', in: 'body', type: 'boolean', required: false, desc: 'Set `true` to clear the password.' }
            ] },
            { type: 'endpoint', method: 'POST', path: '/api/admin/smtp/test', summary: 'Sends a test email with the current SMTP configuration.', auth: 'Same-origin administrator session.', params: [{ name: 'to', in: 'body', type: 'string', required: true, desc: 'Valid recipient email address.' }] },
            { type: 'endpoint', method: 'GET', path: '/api/admin/turnstile', summary: 'Reads `siteKey` and `hasSecretKey`.', auth: 'Administrator session.' },
            { type: 'endpoint', method: 'PUT', path: '/api/admin/turnstile', summary: 'Saves or clears Turnstile configuration.', auth: 'Same-origin administrator session.', params: [
              { name: 'siteKey', in: 'body', type: 'string', required: false, desc: 'Site key. Configure it with a matching secret key.' },
              { name: 'secretKey', in: 'body', type: 'string', required: false, desc: 'Verification secret key. Blank input retains the current value.' },
              { name: 'clear', in: 'body', type: 'boolean', required: false, desc: '`true` clears both values.' }
            ] },
            { type: 'endpoint', method: 'GET', path: '/api/admin/phone-auth', summary: 'Reads phone channel configuration, secret-presence flags, and readiness.', auth: 'Administrator session.' },
            { type: 'endpoint', method: 'PUT', path: '/api/admin/phone-auth', summary: 'Saves phone authentication configuration. Blank secrets retain previous values.', auth: 'Same-origin administrator session.' },
            { type: 'table', columns: ['Phone configuration fields', 'Description'], rows: [
              ['`h5Enabled`, `appEnabled`, `smsEnabled`, `allowRegistration`', 'Channel and account creation switches.'],
              ['`accessKeyId`, `accessKeySecret`, `securityToken`', 'Aliyun credentials configured only by an administrator.'],
              ['`clearAccessKeySecret`, `clearSecurityToken`', 'Explicitly clear the corresponding secret.'],
              ['`sceneCode`, `h5Origin`, `h5Url`, `h5SdkUrl`', 'H5 scene, origin, page, and SDK location.'],
              ['`smsSchemeName`, `smsSignName`, `smsTemplateCode`, `smsTemplateParam`', 'SMS scheme, signature, template, and parameter object.']
            ] },
            { type: 'endpoint', method: 'GET', path: '/api/admin/oidc', summary: 'Reads providers, storage source, and `callbackUrl`.', auth: 'Administrator session.' },
            { type: 'endpoint', method: 'POST', path: '/api/admin/oidc', summary: 'Creates or overwrites provider configuration. This is not a general partial update.', auth: 'Same-origin administrator session.', params: [
              { name: 'providerKey', in: 'body', type: 'string', required: true, desc: '2–128 lowercase letters, digits, underscores, or hyphens. Start with a letter or digit.' },
              { name: 'providerName', in: 'body', type: 'string', required: true, desc: 'Nonempty display name.' },
              { name: 'providerType', in: 'body', type: 'string', required: false, desc: '`oidc`, `huawei_quicklogin`, `tianyi_web`, or `tianyi_h5`.' },
              { name: 'clientId', in: 'body', type: 'string', required: false, desc: 'Provider application ID, not the gateway client ID. Required for Tianyi.' },
              { name: 'clientSecret', in: 'body', type: 'string', required: false, desc: 'Required for a new provider. Blank input retains the existing provider secret.' },
              { name: 'huaweiUnionScope', in: 'body', type: 'string', required: false, desc: 'Trusted Huawei subject group. At most 128 characters from `[A-Za-z0-9._:-]`.' }
            ] },
            { type: 'table', columns: ['Other provider fields', 'Description'], rows: [
              ['`enabled`, `pkceEnabled`, `validateIdToken`, `requireEmailVerified`', 'Boolean switches. Submit the complete configuration.'],
              ['`issuerUrl`, `discoveryUrl`, `authorizeUrl`, `tokenUrl`, `userinfoUrl`, `jwksUrl`', 'Provider URLs. Production requires HTTPS.'],
              ['`scopes`, `tokenAuthMethod`, `allowedAlgorithms`, `clockTolerance`', 'Upstream scopes, authentication method, algorithms, and 0–120 seconds of clock tolerance. Lists accept arrays or space-separated strings.'],
              ['`userinfoIdPath`, `userinfoSecondaryIdPath`, `userinfoEmailPath`, `emailVerifiedPath`, `userinfoUsernamePath`', 'Upstream claim extraction paths.'],
              ['`userinfoMethod`, `userinfoTokenIn`', '`GET` or `POST`, and `header` or `body_form`.'],
              ['`frontendCallbackPath`', 'Safe same-origin frontend completion path.']
            ] },
            { type: 'endpoint', method: 'DELETE', path: '/api/admin/oidc/:providerKey', summary: 'Deletes provider configuration. Success returns 204. Existing identity records remain.', auth: 'Same-origin administrator session.', params: [{ name: 'providerKey', in: 'path', type: 'string', required: true, desc: 'Provider key.' }] }
          ]
        },
        {
          id: 'service-extensions', title: 'Restricted service extensions', blocks: [
            { type: 'note', tone: 'warn', text: 'These are not standard OIDC endpoints. Administrators must explicitly grant dedicated permissions. Permanent erasure affects the unified account across all applications, not only the calling application.' },
            { type: 'endpoint', method: 'PUT', path: '/oauth2/profile', summary: 'Changes name and description through a user access token.', auth: 'User Bearer token with `openid profile`.', params: [
              { name: 'name', in: 'body', type: 'string', required: false, desc: 'Nonempty name. Original input length must not exceed 64. Content moderation applies.' },
              { name: 'description', in: 'body', type: 'string', required: false, desc: 'Description. Maximum 200 characters. Content moderation applies.' }
            ] },
            { type: 'p', text: 'This endpoint rejects other body fields. Its response includes currently authorized user claims and `description`. Its fields and limits differ from the session profile endpoint.' },
            { type: 'endpoint', method: 'GET', path: '/oauth2/public-profile/:id', summary: 'Reads one public profile. The word public does not mean anonymous access.', auth: 'Client secret authentication. Client configuration must include `qfli_public_profile`.', params: [{ name: 'id', in: 'path', type: 'string', required: true, desc: 'Gateway user ID. Prefer Basic authentication. Do not put a secret in the query.' }] },
            { type: 'endpoint', method: 'POST', path: '/oauth2/account/erase', summary: 'Permanently erases the unified account and revokes all user credentials.', auth: 'Enabled QFLI client secret with configured `qfli_account_erase`. Not user Bearer authentication.', params: [
              { name: 'user_id', in: 'body', type: 'string', required: true, desc: 'Gateway user UUID, which is the user ID Token `sub`.' },
              { name: 'reason', in: 'body', type: 'string', required: false, desc: 'Maximum 255 characters. The implementation validates this field but does not store it.' },
              { name: 'request_id', in: 'body', type: 'string', required: false, desc: 'Audit correlation value. Maximum 64 characters. It is not the idempotency key.' }
            ], response: { status: 200, body: '{ "user_id": "USER_UUID", "status": "deleted", "deleted_at": "2026-12-10T00:00:00.000Z", "tokens_revoked": true }' } },
            { type: 'p', text: 'A repeat returns `already_deleted` and the original deletion time. Idempotence uses the retained user tombstone. A nonexistent user returns 404. Concurrent erasure of the same account returns 409. Statutory logs remain with pseudonymized user identifiers.' },
            { type: 'p', text: 'Erasure permits 120 requests per IP per minute and 30 per client per minute. Its IP bucket is separate. Call it only after confirming the user request for permanent erasure.' }
          ]
        },
        {
          id: 'security', title: 'Security and lifetimes', blocks: [
            { type: 'table', columns: ['Object', 'Default or fixed lifetime', 'Configuration and behavior'], rows: [
              ['Authorization code', '5 minutes', 'Fixed. Single use.'],
              ['Access token and initial ID Token', '1 hour', '`TOKEN_EXPIRY`. Read `expires_in` or `exp`.'],
              ['Refresh token', '7 days', '`REFRESH_TOKEN_EXPIRY`. Each refresh issues a replacement.'],
              ['New browser session', '1 day', 'Login can select 1, 7, or 14 days. Activity does not extend expiry.'],
              ['Legacy session absolute cap', '12 hours', '`SESSION_ABSOLUTE_EXPIRY`, for legacy compatibility only.'],
              ['Ordinary email code', '10 minutes', '`EMAIL_CODE_EXPIRY`. Five attempts by default.'],
              ['Pending login or binding', 'At most 5 minutes', 'Invalid after security changes, consumption, or expiry.'],
              ['External login state', '10 minutes', 'Bound to the initiating browser.']
            ] },
            { type: 'list', ordered: false, items: [
              'Use HTTPS in production.',
              'Keep client PKCE S256 enabled.',
              'Register exact redirect URIs.',
              'Check `state` and `nonce`.',
              'Store secrets on the application server.',
              'Store tokens securely.',
              'Restrict log contents.',
              'Obey `Retry-After`.',
              'Handle verification stages according to the response.'
            ] },
            { type: 'p', text: 'Browser account and administrator writes require the same origin. Only designated machine entries allow requests without source headers. Application servers can call OAuth token, introspection, and revocation endpoints directly.' },
            { type: 'p', text: 'CORS permits only the origin in `PUBLIC_BASE_URL`. Cross-site browsers cannot bypass restrictions through machine entries. Use an application server for cross-site integration. Do not forge browser source headers.' },
            { type: 'p', text: 'General sensitive requests allow 120 requests per IP per minute. Email sends allow ten, and image CAPTCHA allows 30. Accounts, providers, and phones can have additional limits.' },
            { type: 'note', tone: 'info', text: 'Scopes, client state, and database records still determine permission. An unexpired signature does not prove that an account, session, or token remains valid.' }
          ]
        },
        {
          id: 'errors', title: 'Errors and recovery', blocks: [
            { type: 'p', text: 'JSON errors usually contain `error` and `error_description`. Some also contain `error_key`. Not every path returns the same fields. Check the HTTP status and machine-readable error first.' },
            { type: 'code', lang: 'json', code: '{ "error": "invalid_grant", "error_key": "oauth.pkce.verifier_invalid", "error_description": "Invalid code verifier" }' },
            { type: 'table', columns: ['HTTP', 'Error or key', 'Action'], rows: [
              ['400', '`invalid_request`', 'Check field types, required parameters, and request format.'],
              ['400', '`invalid_redirect_uri`', 'Use the complete, exactly matching registered URI.'],
              ['400', '`unsupported_response_type`', 'Use `response_type=code`.'],
              ['400', '`unsupported_grant_type`', 'Use one of the three documented grants.'],
              ['400', '`invalid_scope`', 'Check client-permitted and originally authorized scopes.'],
              ['400', '`invalid_grant`', 'Restart authorization. The code or refresh token might already be used.'],
              ['400', '`oauth.pkce.verifier_invalid`', 'Send the original verifier for this authorization.'],
              ['400', '`validation.password.weak`', 'Change the new password according to the actual error description.'],
              ['400', '`validation.username.invalid_format`', 'Use only ASCII letters, digits, or underscores for registration usernames.'],
              ['400 / 401', '`invalid_client`', 'Check client authentication and the secret.'],
              ['401', '`invalid_token`', 'Obtain a new valid access token.'],
              ['401', '`unauthorized` / `auth.required`', 'Establish a valid browser session.'],
              ['401', '`auth.mfa.expired`', 'Restart login.'],
              ['403', '`access_denied` / `forbidden`', 'Check client state, role, and same-origin requirements.'],
              ['403', '`insufficient_scope`', 'Obtain the scopes required by the endpoint.'],
              ['403', '`account_banned`', 'Contact an administrator.'],
              ['403', '`password_not_set`', 'Complete first-password setup before login.'],
              ['403', '`reauthentication_required`', 'Sign in to the target account again.'],
              ['403', '`huawei_verified_phone_required`', 'Use a Huawei account that returns a verified phone in this exchange.'],
              ['404', '`account_not_found`', 'Check the account identifier.'],
              ['409', '`conflict` / `auth.email_gate.stale`', 'Read current state again. Do not repeat the write blindly.'],
              ['409', '`auth.password.setup_changed`', 'Discover the account state again.'],
              ['409', '`account_merge_manual_review`', 'Ask an administrator to review the source account.'],
              ['413', '`users.import.too_large`', 'Reduce the import request to at most 10 MiB.'],
              ['429', '`too_many_requests` / `too_many_attempts` / `rate_limited`', 'Wait according to retry information.'],
              ['502', '`email_delivery_failed` / `huawei_upstream_error`', 'Retry later or contact an administrator.'],
              ['503', '`moderation_unavailable` / `huawei_not_configured` / `oidc_not_configured`', 'Contact the deployment administrator.'],
              ['500', '`server_error`', 'Retain request correlation information before contacting an administrator.']
            ] },
            { type: 'p', text: 'Verification failures can also return `captcha.*`, `email_code.*`, or `auth.mfa.invalid`. Content rejection returns 400 `content_rejected`. Preserve specific server limits instead of replacing them with fixed generic guidance.' },
            { type: 'note', tone: 'warn', text: 'Side effects can precede an error. Registration, import, and email delivery do not guarantee complete rollback. Internal permanent-erasure failures permit a safe retry for the same user.' }
          ]
        },
        {
          id: 'glossary', title: 'Shared glossary', blocks: [
            { type: 'table', columns: ['简体中文', 'English', '繁體中文（台灣）'], rows: [
              ['服务器', 'server', '伺服器'], ['用户', 'user', '使用者'], ['账号', 'account', '帳號'],
              ['客户端', 'client', '用戶端'], ['应用', 'application', '應用程式'], ['配置', 'configuration', '設定'],
              ['凭据', 'credential', '憑證'], ['客户端密钥', 'client secret', '用戶端密鑰'],
              ['授权码', 'authorization code', '授權碼'], ['访问令牌', 'access token', '存取權杖'],
              ['刷新令牌', 'refresh token', '更新權杖'], ['权限范围', 'scope', '授權範圍'],
              ['声明', 'claim', '宣告'], ['会话', 'session', '工作階段'], ['回调地址', 'redirect URI', '回呼位址'],
              ['提供方', 'provider', '提供者'], ['验证器', 'authenticator', '驗證器'],
              ['验证码', 'verification code', '驗證碼'], ['恢复码', 'recovery code', '復原碼'],
              ['撤销', 'revoke', '撤銷'], ['永久注销', 'permanent account erasure', '永久刪除帳號']
            ] }
          ]
        }
      ]
    },
    'zh-TW': {
      title: 'VaultSSO API 文件',
      intro: '本文件說明 VaultSSO 目前實作的 API。應用程式透過 OAuth 2.0 取得存取權杖，透過 OpenID Connect 取得使用者身分。瀏覽器工作階段、OAuth 權杖與待完成驗證憑證具有不同用途。',
      sections: [
        {
          id: 'overview', title: '概觀', blocks: [
            { type: 'p', text: '範例使用 `https://sso.example.com`。請替換為部署的 `PUBLIC_BASE_URL`。此值也是權杖的 `iss`。路徑不含部署前綴。' },
            { type: 'table', columns: ['憑證', '用途', '傳送方式'], rows: [
              ['用戶端密鑰', '證明應用程式身分。所有權杖授權都需要此憑證。', '`Authorization: Basic ...` 或要求本文'],
              ['存取權杖', '呼叫獲准的資源端點。', '`Authorization: Bearer ACCESS_TOKEN`'],
              ['瀏覽器工作階段', '存取個人資料與管理端點。', 'HttpOnly `session` Cookie'],
              ['待完成驗證憑證', '繼續目前的登入驗證。不是存取權杖。', '`X-Oidc-Pending`、`pending_token` 或 `oidc_pending` Cookie']
            ] },
            { type: 'note', tone: 'warn', text: '目前沒有免密鑰的公開用戶端模式。PKCE 不能取代用戶端密鑰。請讓可信任的應用程式伺服器交換權杖。不要將密鑰放入網頁或原生應用程式。' },
            { type: 'p', text: '端點接受 JSON 或表單時，參數名稱不變。下文的 OAuth POST 範例使用表單。瀏覽器帳號寫入要求另受同源限制。' },
            { type: 'note', tone: 'info', text: '目前僅支援授權碼回應。不支援隱含授權、密碼權杖授權、裝置授權或動態用戶端註冊。' },
            { type: 'p', text: '回應範例可能節錄欄位。範例保留伺服器原始訊息，不隨文件語言翻譯。要求的 `scope` 以空格分隔，陣列設定的分隔規則另見用戶端章節。' },
            { type: 'p', text: '授權碼是供應用程式交換權杖的單次憑證。更新權杖用於更新存取權杖。ID Token 證明登入使用者的身分。授權範圍限制授權，宣告承載身分資料。' },
            { type: 'p', text: '多因素驗證（MFA）要求額外身分驗證。TOTP 是驗證器依時間產生的動態驗證碼。JWKS 是 JWT 簽章公開金鑰的集合。' },
            { type: 'p', text: '一般 JSON 與表單本文上限為 100 KiB。表單最多接受 100 個參數。匯入使用者另用 10 MiB 上限。' }
          ]
        },
        {
          id: 'quick-start', title: '快速開始：授權碼與 PKCE', blocks: [
            { type: 'list', ordered: true, items: [
              '請讓管理員建立用戶端。',
              '請安全儲存用戶端 ID 與密鑰。',
              '請為本次要求產生 PKCE 參數。',
              '請產生隨機的 `state` 與 `nonce`。',
              '請在瀏覽器中開啟授權位址。',
              '請在回呼中檢查 `state`。',
              '請在應用程式伺服器上交換授權碼。',
              '請驗證 ID Token 的簽章與宣告。',
              '請用存取權杖呼叫 UserInfo。'
            ] }
          ], children: [
            { id: 'quick-start-pkce', title: '產生 PKCE 參數', blocks: [
              { type: 'p', text: 'PKCE 將授權碼綁定到本次隨機原文。`code_verifier` 是該原文。`code_challenge` 是其 SHA-256 摘要。請使用不含填補字元的 base64url 編碼。' },
              { type: 'code', lang: 'js', code: 'const base64url = bytes => btoa(String.fromCharCode(...bytes))\n  .replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/, "");\nconst verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));\nconst digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));\nconst challenge = base64url(new Uint8Array(digest));\nconst state = base64url(crypto.getRandomValues(new Uint8Array(32)));\nconst nonce = base64url(crypto.getRandomValues(new Uint8Array(32)));' },
              { type: 'note', tone: 'warn', text: '此程式碼是串接範例，不會在文件中執行。請依登入交易儲存原文、`state` 與 `nonce`。每次登入都應產生新值。不要複製固定的摘要。' }
            ] },
            { id: 'quick-start-exchange', title: '要求、回呼與交換', blocks: [
              { type: 'code', lang: 'http', code: 'GET /oauth2/authorize?response_type=code&client_id=YOUR_CLIENT_ID&redirect_uri=https%3A%2F%2Fapp.example.com%2Fcallback&scope=openid%20profile%20email%20offline_access&state=RANDOM_STATE&nonce=RANDOM_NONCE&code_challenge=GENERATED_S256_CHALLENGE&code_challenge_method=S256 HTTP/1.1\nHost: sso.example.com' },
              { type: 'p', text: '登入成功後，瀏覽器返回已註冊的回呼位址。查詢參數包含 `code`。要求含非空 `state` 時，回呼也包含該值。' },
              { type: 'code', lang: 'http', code: 'POST /oauth2/token HTTP/1.1\nHost: sso.example.com\nAuthorization: Basic BASE64_OF_ENCODED_CLIENT_ID_COLON_ENCODED_SECRET\nContent-Type: application/x-www-form-urlencoded\n\ngrant_type=authorization_code&code=AUTHORIZATION_CODE&redirect_uri=https%3A%2F%2Fapp.example.com%2Fcallback&code_verifier=ORIGINAL_CODE_VERIFIER' },
              { type: 'p', text: '範例中的 `GENERATED_S256_CHALLENGE` 是預留文字。有效摘要必須恰好為 43 個字元。授權碼只能使用一次，有效期限為 5 分鐘。' },
              { type: 'list', ordered: true, items: [
                '請依 JWT 標頭的 `kid` 選擇 JWKS 公開金鑰。',
                '請只接受 `RS256` 簽章。',
                '請檢查 `iss` 是否為部署位址。',
                '請檢查 `aud` 是否為用戶端 ID。',
                '請檢查 `exp`。',
                '請檢查本次要求的 `nonce`。',
                '請檢查 UserInfo 與 ID Token 的 `sub` 一致。'
              ] }
            ] }
          ]
        },
        {
          id: 'discovery', title: '探索文件與公開金鑰', blocks: [
            { type: 'endpoint', method: 'GET', path: '/.well-known/openid-configuration', summary: '讀取 OpenID Connect 中繼資料。', auth: '公開。' },
            { type: 'endpoint', method: 'GET', path: '/.well-known/oauth-authorization-server', summary: '讀取 OAuth 授權伺服器中繼資料。兩個探索路徑傳回相同物件。', auth: '公開。' },
            { type: 'endpoint', method: 'GET', path: '/.well-known/jwks.json', summary: '讀取 RSA 公開簽章金鑰。回應包含目前金鑰與設定保留的舊金鑰。', auth: '公開。', response: { status: 200, body: '{ "keys": [{ "kty": "RSA", "kid": "KEY_ID", "use": "sig", "alg": "RS256", "n": "PUBLIC_MODULUS", "e": "AQAB" }] }' } },
            { type: 'code', lang: 'json', code: '{\n  "issuer": "https://sso.example.com",\n  "authorization_endpoint": "https://sso.example.com/oauth2/authorize",\n  "token_endpoint": "https://sso.example.com/oauth2/token",\n  "userinfo_endpoint": "https://sso.example.com/oauth2/userinfo",\n  "jwks_uri": "https://sso.example.com/.well-known/jwks.json",\n  "response_types_supported": ["code"],\n  "grant_types_supported": ["authorization_code", "refresh_token", "client_credentials"],\n  "token_endpoint_auth_methods_supported": ["client_secret_basic", "client_secret_post"],\n  "code_challenge_methods_supported": ["S256"],\n  "scopes_supported": ["openid", "profile", "email", "phone", "roles", "offline_access"]\n}' },
            { type: 'note', tone: 'info', text: '上例節錄中繼資料欄位。完整回應另含內省、撤銷與文件位址。目前 `claims_supported` 未列出擴充宣告 `description`、`role` 與 `isAdmin`。實際宣告請見下表。' }
          ]
        },
        {
          id: 'authorization', title: '授權入口', blocks: [
            { type: 'endpoint', method: 'GET', path: '/oauth2/authorize', summary: '開始授權碼流程。有效工作階段可直接取得授權碼。其他要求顯示登入頁。', auth: '公開。既有登入透過工作階段 Cookie 識別。', params: [
              { name: 'client_id', in: 'query', type: 'string', required: false, desc: 'OAuth 流程必填。須與 `redirect_uri` 一起提供。' },
              { name: 'redirect_uri', in: 'query', type: 'string', required: false, desc: 'OAuth 流程必填。須與已註冊位址完全一致。' },
              { name: 'response_type', in: 'query', type: 'string', required: false, desc: '僅接受 `code`。省略時使用 `code`。' },
              { name: 'scope', in: 'query', type: 'string', required: false, desc: '以空格分隔。省略或空白時使用 `openid`。用戶端設定須允許每一項。' },
              { name: 'state', in: 'query', type: 'string', required: false, desc: '用戶端產生的關聯值。最長 2048 個字元。請檢查回呼值。' },
              { name: 'nonce', in: 'query', type: 'string', required: false, desc: '用戶端產生的 ID Token 關聯值。最長 255 個字元。' },
              { name: 'code_challenge', in: 'query', type: 'string', required: false, desc: '預設必填。S256 摘要須符合 `[A-Za-z0-9_-]{43}`。' },
              { name: 'code_challenge_method', in: 'query', type: 'string', required: false, desc: '傳送摘要時必填。僅接受 `S256`。' },
              { name: 'response_mode', in: 'query', type: 'string', required: false, desc: '僅支援省略或 `query`。' }
            ] },
            { type: 'p', text: '省略 `client_id` 與 `redirect_uri` 時，入口僅供閘道登入。不會產生 OAuth 授權碼。目前沒有獨立的使用者同意步驟。' },
            { type: 'note', tone: 'warn', text: '伺服器不支援 `prompt`、`max_age` 或非 `query` 回應模式。它會拒絕這些 OAuth 要求。不要依賴 `prompt=login` 強制重新登入。' },
            { type: 'p', text: '用戶端預設要求 PKCE。管理員可設 `requirePkce: false`。此時應同時省略兩個 PKCE 參數。傳送任一參數時，伺服器仍要求完整的 S256 參數組。' },
            { type: 'endpoint', method: 'POST', path: '/oauth2/authorize', summary: '驗證本機帳號密碼。成功結果仍可能要求驗證碼或電子郵件驗證。', auth: '同源要求。支援 JSON 或 URL 編碼表單。此端點不要求用戶端密鑰。', params: [
              { name: 'username', in: 'body', type: 'string', required: true, desc: '使用者名稱或電子郵件地址。最長 255 個字元。' },
              { name: 'password', in: 'body', type: 'string', required: true, desc: '目前密碼。最多 72 個 UTF-8 位元組。' },
              { name: 'session_days', in: 'body', type: 'integer', required: false, desc: 'JSON 接受 `1`、`7` 或 `14`。省略時使用 `1`。表單接受對應的精確字串。' },
              { name: 'totp_code', in: 'body', type: 'string', required: false, desc: '直接驗證用的 TOTP 驗證碼或復原碼。' },
              { name: 'email_code', in: 'body', type: 'string', required: false, desc: '直接驗證用的登入電子郵件驗證碼。不能跳過強制電子郵件驗證步驟。' },
              { name: 'captcha_id', in: 'body', type: 'string', required: false, desc: '圖形驗證碼 ID。要求圖形驗證碼時提供。' },
              { name: 'captcha_code', in: 'body', type: 'string', required: false, desc: '圖形驗證碼答案。要求圖形驗證碼時提供。' },
              { name: 'captcha_surface', in: 'body', type: 'string', required: false, desc: '網頁 Turnstile 驗證使用 `web`。' },
              { name: 'turnstile_response', in: 'body', type: 'string', required: false, desc: 'Turnstile 憑證。啟用此方式時提供。' }
            ], response: { status: 200, body: '{ "redirect": "https://app.example.com/callback?code=AUTHORIZATION_CODE&state=RANDOM_STATE" }' } },
            { type: 'p', text: 'POST 的 OAuth 參數與 GET 相同，但放在本文中。請保留原始 `state`、`nonce` 與 PKCE 參數。未使用 PKCE 時，不要提交空白的 PKCE 欄位。' },
            { type: 'endpoint', method: 'GET', path: '/oauth2/consent', summary: '舊版轉送路徑。將字串查詢參數轉送至授權入口，不顯示獨立同意頁面。', auth: '公開。目標授權入口執行驗證。' },
            { type: 'p', text: '一般成功回應提供 `redirect`。待完成驗證回應提供 `mfa_url` 與 `pending_token`。HTTP 200 不一定表示登入完成。' }
          ], children: [
            { id: 'account-discovery', title: '帳號探索', blocks: [
              { type: 'endpoint', method: 'POST', path: '/oauth2/authorize', summary: '讀取帳號的下一步。此分支不登入、不寄信，也不建立憑證。', auth: '同源 JSON 要求。', params: [
                { name: 'discover_account', in: 'body', type: 'boolean', required: true, desc: '必須是 JSON 布林值 `true`。' },
                { name: 'username', in: 'body', type: 'string', required: true, desc: '使用者名稱或電子郵件地址。最長 255 個字元。可附原始 OAuth 參數。' }
              ], response: { status: 200, body: '{ "next": "set_password", "email_masked": "al***@example.com" }' } },
              { type: 'table', columns: ['結果', '意義'], rows: [
                ['`password`', '帳號有本機密碼，或輸入符合多個帳號。'],
                ['`set_password`', '帳號沒有密碼，但有可用電子郵件地址。僅此結果附遮罩地址。'],
                ['`contact_admin`', '帳號沒有密碼，也沒有可用電子郵件地址。'],
                ['404 `account_not_found`', '使用者名稱與電子郵件都沒有符合的帳號。']
              ] },
              { type: 'p', text: '帳號鎖定、停權與 OAuth 參數錯誤仍可能優先傳回。帳號探索不是身分憑證。它不能取代密碼或電子郵件證明。' }
            ] },
            { id: 'verification-probe', title: '原生用戶端驗證探測', blocks: [
              { type: 'endpoint', method: 'POST', path: '/oauth2/authorize', summary: '驗證密碼後，讀取後續驗證要求。不會建立待完成驗證憑證。', auth: '與密碼登入相同的同源邊界。', params: [
                { name: 'check_verification', in: 'body', type: 'boolean', required: true, desc: '必須是 JSON 布林值 `true`。' },
                { name: 'username', in: 'body', type: 'string', required: true, desc: '使用者名稱或電子郵件地址。' },
                { name: 'password', in: 'body', type: 'string', required: true, desc: '目前密碼。可附原始 OAuth 參數。' }
              ], response: { status: 200, body: '{ "verification_required": true, "factor": "totp", "code_sent": false, "captcha_required": false, "captcha_provider": "image" }' } },
              { type: 'note', tone: 'info', text: '探測會消耗密碼嘗試次數。選用的電子郵件因子可能寄信。強制電子郵件驗證步驟不會在此寄信。最終登入仍須通過全部驗證。' }
            ] }
          ]
        },
        {
          id: 'tokens', title: '權杖端點', blocks: [
            { type: 'p', text: '下列三種授權都呼叫 `POST /oauth2/token`。它們都要求有效且啟用的用戶端憑證。伺服器支援 JSON 與 URL 編碼表單。' },
            { type: 'table', columns: ['驗證方式', '傳送方式'], rows: [
              ['`client_secret_basic`', '請分別表單編碼 ID 與密鑰。請以冒號連接兩者。請對結果做 Base64 編碼。請傳送 `Authorization: Basic ...`。'],
              ['`client_secret_post`', '在本文中傳送 `client_id` 與 `client_secret`。']
            ] },
            { type: 'note', tone: 'warn', text: '請只使用一種用戶端驗證方式。Basic 要求不得再帶本文 `client_secret`。正式環境要求密鑰至少為 32 位元組。' }
          ], children: [
            { id: 'grant-authorization-code', title: '授權碼授權', blocks: [
              { type: 'endpoint', method: 'POST', path: '/oauth2/token', summary: '以單次授權碼交換權杖。', auth: '用戶端密鑰驗證。', params: [
                { name: 'grant_type', in: 'form', type: 'string', required: true, desc: '固定為 `authorization_code`。' },
                { name: 'code', in: 'form', type: 'string', required: true, desc: '本次回呼的授權碼。' },
                { name: 'redirect_uri', in: 'form', type: 'string', required: true, desc: '須與簽發授權碼時的回呼位址完全一致。' },
                { name: 'code_verifier', in: 'form', type: 'string', required: false, desc: '授權碼含 PKCE 摘要時必填。須為原始的 43–128 個字元。允許 `[A-Za-z0-9._~-]`。' }
              ], response: { status: 200, body: '{\n  "access_token": "ACCESS_TOKEN",\n  "token_type": "Bearer",\n  "expires_in": 3600,\n  "scope": "openid profile email offline_access",\n  "id_token": "ID_TOKEN",\n  "refresh_token": "REFRESH_TOKEN"\n}' } },
              { type: 'p', text: '只有 `openid` 授權會傳回 `id_token`。初次交換僅在授權含 `offline_access` 時傳回 `refresh_token`。範例時長是預設值。' },
              { type: 'p', text: '授權碼保留簽發時的 PKCE 要求。之後關閉用戶端 PKCE，不會取消該授權碼的原文檢查。權杖要求不能擴大授權碼的授權範圍。' }
            ] },
            { id: 'grant-refresh-token', title: '更新權杖授權', blocks: [
              { type: 'endpoint', method: 'POST', path: '/oauth2/token', summary: '交換更新權杖。每次成功都替換更新權杖。', auth: '原用戶端的密鑰驗證。', params: [
                { name: 'grant_type', in: 'form', type: 'string', required: true, desc: '固定為 `refresh_token`。' },
                { name: 'refresh_token', in: 'form', type: 'string', required: true, desc: '尚未使用的目前更新權杖。' },
                { name: 'scope', in: 'form', type: 'string', required: false, desc: '省略時保留原授權範圍。新值只能縮小原授權，且仍須獲用戶端設定允許。' }
              ], response: { status: 200, body: '{ "access_token": "NEW_ACCESS_TOKEN", "refresh_token": "NEW_REFRESH_TOKEN", "token_type": "Bearer", "expires_in": 3600, "scope": "openid profile" }' } },
              { type: 'code', lang: 'http', code: 'POST /oauth2/token HTTP/1.1\nAuthorization: Basic CLIENT_CREDENTIALS\nContent-Type: application/x-www-form-urlencoded\n\ngrant_type=refresh_token&refresh_token=CURRENT_REFRESH_TOKEN' },
              { type: 'note', tone: 'warn', text: '請以原子方式儲存新的更新權杖。舊值只能成功使用一次。目前更新回應不傳回 ID Token。即使縮小後不含 `offline_access`，伺服器仍傳回新更新權杖。' }
            ] },
            { id: 'grant-client-credentials', title: '用戶端憑證授權', blocks: [
              { type: 'endpoint', method: 'POST', path: '/oauth2/token', summary: '為應用程式本身簽發存取權杖。此授權不代表使用者。', auth: '用戶端密鑰驗證。', params: [
                { name: 'grant_type', in: 'form', type: 'string', required: true, desc: '固定為 `client_credentials`。' },
                { name: 'scope', in: 'form', type: 'string', required: false, desc: '以空格分隔已註冊的服務授權範圍。省略時使用空範圍。' }
              ], response: { status: 200, body: '{ "access_token": "SERVICE_ACCESS_TOKEN", "token_type": "Bearer", "expires_in": 3600, "scope": "YOUR_SERVICE_SCOPE" }' } },
              { type: 'code', lang: 'http', code: 'POST /oauth2/token HTTP/1.1\nAuthorization: Basic CLIENT_CREDENTIALS\nContent-Type: application/x-www-form-urlencoded\n\ngrant_type=client_credentials&scope=YOUR_SERVICE_SCOPE' },
              { type: 'p', text: '此授權不傳回更新權杖或 ID Token。伺服器拒絕 `openid`、`profile`、`email`、`roles` 與 `offline_access`。' },
              { type: 'note', tone: 'info', text: '目前拒絕清單未包含 `phone`。註冊允許時，它可能出現在服務權杖的範圍中。但這不提供使用者手機號碼，也不允許呼叫 UserInfo。' }
            ] }
          ]
        },
        {
          id: 'userinfo', title: 'UserInfo', blocks: [
            { type: 'endpoint', method: 'GET', path: '/oauth2/userinfo', summary: '讀取目前使用者獲准的宣告。僅支援 GET。', auth: '使用者存取權杖。權杖須包含 `openid`。', params: [
              { name: 'Authorization', in: 'header', type: 'string', required: true, desc: '固定前綴為 `Bearer `。後接存取權杖。' }
            ], response: { status: 200, body: '{ "sub": "USER_ID", "name": "Alice", "preferred_username": "alice", "username": "alice", "picture": "", "description": "", "updated_at": 1796860800, "email": "alice@example.com", "email_verified": true }' } },
            { type: 'p', text: '範例要求 `openid profile email`。伺服器檢查權杖簽章、資料庫紀錄、有效期限與用戶端狀態。已撤銷權杖或已停用用戶端不能使用此端點。' },
            { type: 'p', text: '回應僅傳回對應授權範圍的宣告。沒有儲存號碼時，即使要求 `phone`，回應也不含手機號碼宣告。請用 `sub` 識別使用者，不要用電子郵件作為穩定主鍵。' }
          ]
        },
        {
          id: 'token-control', title: '內省、撤銷與登出', blocks: [
            { type: 'endpoint', method: 'POST', path: '/oauth2/introspect', summary: '檢查本用戶端存取權杖的目前狀態。', auth: '用戶端密鑰驗證。', params: [
              { name: 'token', in: 'form', type: 'string', required: true, desc: '待檢查的存取權杖。' }
            ], response: { status: 200, body: '{ "active": true, "sub": "USER_OR_CLIENT_ID", "aud": "YOUR_CLIENT_ID", "scope": "openid profile", "exp": 1796864400, "iat": 1796860800 }' } },
            { type: 'p', text: '無效、過期、其他用戶端或不可用使用者的權杖傳回 `{ "active": false }`。此端點不內省更新權杖。目前實作不使用 `token_type_hint`。' },
            { type: 'endpoint', method: 'POST', path: '/oauth2/revoke', summary: '撤銷本用戶端的一個存取權杖或更新權杖。', auth: '用戶端密鑰驗證。', params: [
              { name: 'token', in: 'form', type: 'string', required: true, desc: '待撤銷的存取權杖或更新權杖。' }
            ] },
            { type: 'p', text: '撤銷成功傳回 HTTP 200，本文為空。無效權杖或其他用戶端權杖也收到相同結果。撤銷一個權杖不會自動撤銷另一類權杖。' },
            { type: 'endpoint', method: 'GET', path: '/oauth2/logout', summary: '結束目前的閘道瀏覽器工作階段。成功傳回 HTTP 302。', auth: '選用的工作階段 Cookie。', params: [
              { name: 'redirect', in: 'query', type: 'string', required: false, desc: '僅接受設定允許清單內的絕對位址。預設返回 `/oauth2/authorize`。' }
            ] },
            { type: 'note', tone: 'warn', text: '登出不會撤銷 OAuth 存取權杖或更新權杖。它也不是 OIDC RP-Initiated Logout 端點。不要傳送 `id_token_hint` 或 `post_logout_redirect_uri` 並期待標準行為。' },
            { type: 'p', text: '`LOGOUT_REDIRECT_HOSTS` 允許指定主機及其子網域。未設定時不重新導向外站。目標須使用 HTTPS，本機位址可使用 HTTP。登出也會移除目前的瀏覽器帳號項目。' }
          ]
        },
        {
          id: 'scopes-claims', title: '授權範圍與宣告', blocks: [
            { type: 'table', columns: ['授權範圍', '宣告或行為'], rows: [
              ['`openid`', '簽發 ID Token。允許使用者存取權杖呼叫 UserInfo。基礎使用者宣告是 `sub`。'],
              ['`profile`', '`name`、`preferred_username`、`username`、`picture`、`description`、`updated_at`。'],
              ['`email`', '`email` 與 `email_verified`。地址可能是 `@users.invalid` 預留值。'],
              ['`phone`', '存在儲存號碼時傳回 `phone_number` 與 `phone_number_verified`。號碼使用 E.164。'],
              ['`roles`', '擴充宣告 `role` 與 `isAdmin`。僅供明確獲准的用戶端使用。'],
              ['`offline_access`', '允許初次授權碼交換傳回更新權杖。'],
              ['自訂服務授權範圍', '管理員在用戶端設定中明確允許。不會自動增加使用者宣告。']
            ] },
            { type: 'p', text: '使用者宣告用於 UserInfo 與初次 ID Token。存取權杖包含 `sub`、`type`、`iss`、`aud`、`scope`、`jti`、`iat`、`exp` 與 `grant_type`。它不複製完整使用者資料。' },
            { type: 'p', text: '`updated_at`、`iat` 與 `exp` 使用 Unix 秒。`email_verified`、`phone_number_verified` 與 `isAdmin` 是布林值。`role` 的值為 `user` 或 `admin`。' },
            { type: 'note', tone: 'warn', text: '不要僅憑 JWT 解碼結果判定權杖有效。JWT 簽章無法反映資料庫撤銷狀態。需要立即撤銷檢查時，請呼叫本用戶端的內省端點。' }
          ]
        },
        {
          id: 'local-auth', title: '註冊、驗證碼與密碼', blocks: [
            { type: 'endpoint', method: 'GET', path: '/api/auth/config', summary: '讀取登入能力與目前密碼長度要求。', auth: '公開。', params: [
              { name: 'surface', in: 'query', type: 'string', required: false, desc: '網頁使用 `web`。其他要求使用圖形驗證碼設定。' },
              { name: 'client_id', in: 'query', type: 'string', required: false, desc: '用於應用程式層級的註冊策略。' }
            ], response: { status: 200, body: '{ "captchaLogin": false, "captchaRegister": false, "captchaProvider": "image", "turnstileSiteKey": "", "loginEmailCode": false, "registrationEnabled": true, "registrationDisabledReason": "", "passwordMinLength": 12 }' } },
            { type: 'endpoint', method: 'GET', path: '/api/captcha', summary: '取得單次圖形驗證碼。有效期限為 5 分鐘。', auth: '公開。', response: { status: 200, body: '{ "id": "CAPTCHA_ID", "image": "data:image/png;base64,PNG_BYTES", "expiresInMinutes": 5 }' } },
            { type: 'p', text: '新密碼預設至少 12 個字元。管理員可將最小長度設為 12–64。伺服器另檢查常見密碼、選用的字母數字組合與 72 位元組上限。設定值不是完整密碼規則。' },
            { type: 'endpoint', method: 'POST', path: '/api/email-verification/send', summary: '傳送註冊、密碼重設或首次密碼設定驗證碼。', auth: '同源要求。', params: [
              { name: 'purpose', in: 'body', type: 'string', required: true, desc: '僅接受 `register` 或 `password_reset`。' },
              { name: 'email', in: 'body', type: 'string', required: false, desc: '電子郵件模式必填。不得與 `username` 同時存在。' },
              { name: 'username', in: 'body', type: 'string', required: false, desc: '首次設定模式必填。`purpose` 須為 `password_reset`。目的地址取自帳號紀錄。' },
              { name: 'client_id', in: 'body', type: 'string', required: false, desc: '用於應用程式層級的註冊策略。' }
            ], response: { status: 200, body: '{ "message_key": "email_code.sent", "message": "验证码已发送", "deliveryMode": "smtp" }' } },
            { type: 'p', text: '未知重設地址與未知首次設定帳號收到通用確認。此確認不保證郵件已寄出。驗證碼預設有效 10 分鐘。同用途與地址的寄送間隔為 60 秒。' },
            { type: 'endpoint', method: 'POST', path: '/oauth2/register', summary: '以註冊電子郵件驗證碼建立帳號。成功後建立一天的瀏覽器工作階段。', auth: '同源要求。全域與應用程式策略須允許註冊。', params: [
              { name: 'email', in: 'body', type: 'string', required: true, desc: '有效的 ASCII 電子郵件地址。' },
              { name: 'email_code', in: 'body', type: 'string', required: true, desc: '六位註冊驗證碼。相容別名為 `verification_code`。' },
              { name: 'password', in: 'body', type: 'string', required: true, desc: '符合目前密碼規則的新密碼。' },
              { name: 'confirm_password', in: 'body', type: 'string', required: false, desc: '非空時必須與密碼一致。' },
              { name: 'username', in: 'body', type: 'string', required: false, desc: '明確指定的非空值限 1–255 個 ASCII 字母、數字或底線。不允許首尾空白。' },
              { name: 'name', in: 'body', type: 'string', required: false, desc: '顯示名稱。可使用中文。' }
            ], response: { status: 200, body: '{ "redirect": "/profile", "message_key": "auth.login_success", "message": "登录成功" }' } },
            { type: 'p', text: '省略或空白使用者名稱時，伺服器使用電子郵件地址。註冊也接受原始 OAuth 參數與要求的 CAPTCHA 參數。沒有 OAuth 參數時傳回個人資料位址。' },
            { type: 'note', tone: 'warn', text: '註冊端點先建立帳號與工作階段，才產生 OAuth 回應。請先檢查授權參數。錯誤回應不保證沒有建立帳號。' },
            { type: 'endpoint', method: 'POST', path: '/api/password-reset', summary: '重設密碼，或替無密碼帳號設定首次密碼。成功不會登入。', auth: '同源要求與用途相符的電子郵件驗證碼。', params: [
              { name: 'email', in: 'body', type: 'string', required: false, desc: '一般重設模式必填。不得與 `username` 同時存在。' },
              { name: 'username', in: 'body', type: 'string', required: false, desc: '首次設定模式必填。帳號必須仍沒有本機密碼。' },
              { name: 'email_code', in: 'body', type: 'string', required: true, desc: '`password_reset` 驗證碼。相容別名為 `verification_code`。' },
              { name: 'password', in: 'body', type: 'string', required: true, desc: '符合目前密碼規則的新密碼。' },
              { name: 'confirm_password', in: 'body', type: 'string', required: false, desc: '非空時必須與密碼一致。' }
            ], response: { status: 200, body: '{ "message_key": "auth.password_reset.updated", "message": "密码已重置，请使用新密码登录" }' } },
            { type: 'p', text: '首次設定模式每次重新讀取帳號地址。已有密碼時傳回 409。成功設定或重設後，伺服器撤銷該帳號的工作階段與 OAuth 憑證。' },
            { type: 'note', tone: 'info', text: '用戶端 ID 以 `qfli` 開頭時，電子郵件建立新帳號流程關閉。大小寫不影響判定。既有帳號的密碼重設與首次設定不受此註冊限制。' }
          ]
        },
        {
          id: 'login-continuation', title: '繼續登入驗證', blocks: [
            { type: 'p', text: '本機密碼登入先檢查密碼與要求的 CAPTCHA。啟用 TOTP 時，伺服器先驗證 TOTP。電子郵件缺失或未驗證時，仍須完成電子郵件驗證步驟。選用的電子郵件因子不取代這些步驟。' },
            { type: 'endpoint', method: 'GET', path: '/oauth2/mfa', summary: '顯示有效待完成登入的驗證頁面。沒有有效憑證時返回登入入口。', auth: '待完成驗證憑證，通常來自 Cookie。' },
            { type: 'endpoint', method: 'GET', path: '/api/v1/auth/oauth/oidc/pending', summary: '讀取目前待完成驗證的狀態。', auth: '`X-Oidc-Pending` 或 `oidc_pending` Cookie。', response: { status: 200, body: '{ "factor": "email_verify", "email": "al***@example.com", "login_url": "/oauth2/authorize", "email_gate": "verify", "mail_version": 0, "code_sent": false, "retry_after": 0 }' } },
            { type: 'table', columns: ['`factor`', '下一步'], rows: [
              ['`totp`', '提交 TOTP 驗證碼或單次復原碼。'],
              ['`email`', '提交伺服器寄送的登入電子郵件驗證碼。'],
              ['`email_bind`', '先寄送到新的可用電子郵件地址，再提交驗證碼。'],
              ['`email_verify`', '先寄送到帳號的既有電子郵件地址，再提交驗證碼。']
            ] },
            { type: 'endpoint', method: 'POST', path: '/api/v1/auth/oauth/oidc/email/send', summary: '為密碼登入的強制電子郵件步驟傳送驗證碼。', auth: '待完成驗證憑證。允許沒有瀏覽器來源標頭的機器要求。', params: [
              { name: 'X-Oidc-Pending', in: 'header', type: 'string', required: false, desc: '待完成驗證憑證。也可使用本文 `pending_token` 或 Cookie。' },
              { name: 'expected_mail_version', in: 'body', type: 'integer', required: true, desc: '目前 `mail_version`。必須為非負 JSON 整數。' },
              { name: 'email', in: 'body', type: 'string', required: false, desc: '`email_bind` 時必填。`email_verify` 使用目前帳號地址。' }
            ], response: { status: 200, body: '{ "sent": true, "email_gate": "verify", "email": "al***@example.com", "mail_version": 1, "code_sent": true, "retry_after": 60, "pending_token": "PENDING_TOKEN", "pending_header": "X-Oidc-Pending" }' } },
            { type: 'endpoint', method: 'POST', path: '/api/v1/auth/oauth/oidc/complete', summary: '完成目前的驗證碼步驟。結果可能進入下一步。', auth: '待完成驗證憑證。不是使用者存取權杖。', params: [
              { name: 'X-Oidc-Pending', in: 'header', type: 'string', required: false, desc: '建議的不使用 Cookie 傳送方式。' },
              { name: 'pending_token', in: 'body', type: 'string', required: false, desc: '標頭的替代方式。兩者皆無時使用 Cookie。' },
              { name: 'code', in: 'body', type: 'string', required: true, desc: '目前步驟的驗證碼或復原碼。' },
              { name: 'expected_mail_version', in: 'body', type: 'integer', required: false, desc: '強制電子郵件步驟必填。須等於最近寄送結果的版本。' }
            ], response: { status: 200, body: '{ "redirect": "/oauth2/authorize?client_id=YOUR_CLIENT_ID&redirect_uri=REGISTERED_URI" }' } },
            { type: 'code', lang: 'http', code: 'POST /api/v1/auth/oauth/oidc/complete HTTP/1.1\nX-Oidc-Pending: PENDING_TOKEN\nContent-Type: application/json\n\n{ "code": "123456" }' },
            { type: 'list', ordered: true, items: [
              '請讀取目前的 `factor`。',
              '電子郵件步驟請先手動寄送驗證碼。',
              '請儲存寄送結果的 `mail_version`。',
              '請提交目前步驟的驗證碼。',
              '出現 `next_step: true` 時，請儲存新憑證。',
              '請繼續處理新的驗證步驟。',
              '最終成功後，請使用回應的 `redirect`。'
            ] },
            { type: 'p', text: '本機 OAuth 登入完成驗證後，通常返回授權入口。瀏覽器繼續 GET 該位址才取得授權碼。華為與原生手機號碼 OAuth 流程可直接傳回 `authorization_code`。' },
            { type: 'note', tone: 'warn', text: '憑證通常最多有效 5 分鐘。密碼流程的後續步驟不會延長原期限。每個待完成步驟最多接受 5 次驗證嘗試。帳號安全資訊變更會使舊憑證失效。' },
            { type: 'p', text: '重新寄送電子郵件驗證碼會更新版本。舊版本傳回 409。寄送失敗也可能推進版本。請從失敗回應或 pending 端點讀取新狀態。完成要求不能變更儲存的登入時長。' }
          ]
        },
        {
          id: 'external-login', title: '外部 OIDC 與天翼帳號', blocks: [
            { type: 'endpoint', method: 'GET', path: '/api/v1/auth/oauth/oidc/config', summary: '讀取啟用的外部登入入口。回應不含提供者密鑰。', auth: '公開。', response: { status: 200, body: '{ "enabled": true, "providerName": "Example", "loginUrl": "https://sso.example.com/api/v1/auth/oauth/oidc/login?provider=example", "providers": [{ "key": "example", "providerName": "Example", "loginUrl": "https://sso.example.com/api/v1/auth/oauth/oidc/login?provider=example" }] }' } },
            { type: 'endpoint', method: 'GET', path: '/api/v1/auth/oauth/oidc/login', summary: '重新導向已設定的 OIDC 或天翼登入頁。', auth: '登入公開。綁定與合併要求同源的有效工作階段。', params: [
              { name: 'provider', in: 'query', type: 'string', required: false, desc: '提供者 key。多提供者部署應明確指定。' },
              { name: 'return_to', in: 'query', type: 'string', required: false, desc: '完成後的同源絕對路徑。預設 `/profile`。不允許 `//` 外站位址。' },
              { name: 'intent', in: 'query', type: 'string', required: false, desc: '一般登入省略。管理操作使用 `link` 或 `merge`。' },
              { name: 'session_days', in: 'query', type: 'string', required: false, desc: '精確值 `1`、`7` 或 `14`。預設 `1`。' },
              { name: 'client_id', in: 'query', type: 'string', required: false, desc: '閘道應用程式的註冊策略內容。此欄位本身不啟動閘道 OAuth 授權。' }
            ] },
            { type: 'p', text: '若要繼續閘道 OAuth 流程，請讓 `return_to` 指向含完整參數的同源授權入口。請對整個路徑做 URL 編碼。提供者的 `state` 與 `nonce` 由閘道產生。' },
            { type: 'endpoint', method: 'GET', path: '/api/v1/auth/oauth/oidc/callback', summary: '處理提供者回呼。不是應用程式本身的回呼位址。', auth: '相符的簽章狀態 Cookie 與提供者回應。', params: [
              { name: 'code', in: 'query', type: 'string', required: false, desc: 'OIDC 成功回呼必填。' },
              { name: 'state', in: 'query', type: 'string', required: false, desc: 'OIDC 回呼須與發起狀態相符。' },
              { name: 'error', in: 'query', type: 'string', required: false, desc: '提供者拒絕要求時的錯誤。' },
              { name: 'error_description', in: 'query', type: 'string', required: false, desc: '提供者的錯誤說明。' },
              { name: 'appId', in: 'query', type: 'string', required: false, desc: '天翼回呼使用。' },
              { name: 'paras', in: 'query', type: 'string', required: false, desc: '天翼的加密回呼參數。' },
              { name: 'sign', in: 'query', type: 'string', required: false, desc: '天翼回呼簽章。' }
            ] },
            { type: 'p', text: '狀態有效期限為 10 分鐘。失敗通常重新導向登入頁或個人資料頁。查詢參數為 `oidc_error` 與 `oidc_error_description`。成功仍可能先進入 MFA 頁。' },
            { type: 'note', tone: 'warn', text: '外部電子郵件相同不會自動綁定既有帳號。請先登入既有帳號，再明確綁定身分。天翼僅證明應用程式內的 openId，不證明手機號碼或電子郵件。天翼不支援 `merge`。' },
            { type: 'p', text: '綁定與合併入口要求登入未滿 5 分鐘。OIDC 合併另要求原工作階段在回呼與交易中保持近期狀態。僅可安全捨棄的一般來源帳號可合併。目標帳號保留本身資料與驗證器。' },
            { type: 'p', text: '合併會轉移身分與應用程式使用紀錄。伺服器撤銷目標帳號的其他工作階段及 OAuth 憑證。目前目標工作階段保留。已有密碼、驗證器、手機號碼或有效資料的來源帳號可能需要人工處理。' }
          ]
        },
        {
          id: 'huawei-login', title: '華為帳號一鍵登入', blocks: [
            { type: 'p', text: '原生應用程式先從華為 SDK 取得短期授權碼。應用程式伺服器再將該碼交給閘道。只有閘道向華為傳送提供者密鑰。不要將華為授權碼當成閘道授權碼。' },
            { type: 'endpoint', method: 'GET', path: '/api/v1/auth/oauth/huawei/config', summary: '讀取華為提供者與完成位址。', auth: '公開。', response: { status: 200, body: '{ "enabled": true, "providers": [{ "key": "huawei-main", "providerName": "华为账号" }], "quickLoginUrl": "https://sso.example.com/api/v1/auth/oauth/huawei/quick-login", "mfaCompleteUrl": "https://sso.example.com/api/v1/auth/oauth/oidc/complete", "phoneAutolink": true }' } },
            { type: 'endpoint', method: 'POST', path: '/api/v1/auth/oauth/huawei/quick-login', summary: '交換華為授權碼。傳回綁定選擇、MFA、瀏覽器工作階段或閘道授權碼。', auth: '機器要求。綁定與合併另需有效的閘道工作階段。', params: [
              { name: 'authorizationCode', in: 'body', type: 'string', required: true, desc: '華為 SDK 的新授權碼。相容別名為 `code`。同時傳送時必須一致。' },
              { name: 'provider', in: 'body', type: 'string', required: false, desc: '華為提供者 key。只有一個可用提供者時可省略。' },
              { name: 'intent', in: 'body', type: 'string', required: false, desc: '一般登入省略。`link` 綁定，`merge` 合併。' },
              { name: 'client_id', in: 'body', type: 'string', required: false, desc: 'OAuth 交接時必填。須與 `redirect_uri` 一起提供。' },
              { name: 'redirect_uri', in: 'body', type: 'string', required: false, desc: '已註冊的 OAuth 回呼。' },
              { name: 'scope', in: 'body', type: 'string', required: false, desc: 'OAuth 授權範圍。需要完整手機號碼時明確要求 `phone`。' },
              { name: 'state', in: 'body', type: 'string', required: false, desc: '閘道 OAuth 關聯值。' },
              { name: 'nonce', in: 'body', type: 'string', required: false, desc: '閘道 ID Token 關聯值。' },
              { name: 'code_challenge', in: 'body', type: 'string', required: false, desc: 'OAuth 交接使用的 S256 摘要。' },
              { name: 'code_challenge_method', in: 'body', type: 'string', required: false, desc: '使用 PKCE 時固定為 `S256`。' },
              { name: 'return_to', in: 'body', type: 'string', required: false, desc: '沒有 OAuth 交接的 MFA 完成路徑。預設 `/profile`。' },
              { name: 'session_days', in: 'body', type: 'integer', required: false, desc: '瀏覽器工作階段使用 `1`、`7` 或 `14`。預設 `1`。' }
            ] },
            { type: 'table', columns: ['結果', '回應欄位與處理'], rows: [
              ['綁定選擇', '`binding_required: true`、`binding_token`、`phone_available`、`phone_status`。尚未建立帳號。'],
              ['MFA', '`mfa_required: true`、`factor`、`email`、`pending_token`、`pending_header`。請完成驗證。'],
              ['OAuth 交接', '`authorization_code`、`state`、`redirect_uri`、`redirect`、`user`、`phone`、`phoneStatus`、`phoneBinding`。不建立閘道工作階段。'],
              ['工作階段登入', '`user`、`phone`、`phoneStatus`、`phoneBinding`，另設工作階段 Cookie。'],
              ['直接綁定', '`linked: true`，附使用者與手機號碼結果。'],
              ['合併', '`merged: true`，附使用者與手機號碼結果。已屬於目標時傳回 `merged: false`、`linked: true`。']
            ] },
            { type: 'endpoint', method: 'POST', path: '/api/v1/auth/oauth/huawei/bind', summary: '將待綁定華為身分綁定到已驗證的既有帳號。', auth: '同一 OAuth 用戶端的使用者存取權杖，且包含 `openid`。', params: [
              { name: 'Authorization', in: 'header', type: 'string', required: true, desc: '`Bearer ACCESS_TOKEN`。不能改用工作階段 Cookie。' },
              { name: 'binding_token', in: 'body', type: 'string', required: true, desc: '本次待綁定憑證。成功後消耗。' }
            ], response: { status: 200, body: '{ "linked": true }' } },
            { type: 'endpoint', method: 'POST', path: '/api/v1/auth/oauth/huawei/skip', summary: '依待綁定身分建立或解析帳號，再繼續登入。', auth: '機器要求與待綁定憑證。', params: [
              { name: 'binding_token', in: 'body', type: 'string', required: true, desc: '本次待綁定憑證。' },
              { name: 'client_id', in: 'body', type: 'string', required: false, desc: '須與初次要求一致。OAuth 流程須重送完整授權參數。' },
              { name: 'redirect_uri', in: 'body', type: 'string', required: false, desc: 'OAuth 流程使用原回呼位址。另須重送範圍、狀態與 PKCE 參數。' }
            ] },
            { type: 'p', text: '待綁定憑證最多有效 5 分鐘。它僅儲存在目前程序記憶體中。程序重新啟動會遺失此憑證。`skip` 仍受全域註冊開關限制。' },
            { type: 'p', text: '最終 `phone` 僅表示此次華為交換確認的完整號碼。`phoneStatus` 為 `verified`、`conflict`、`unverified` 或 `not_returned`。OAuth 未獲准 `phone` 時為 `scope_not_granted`。' },
            { type: 'p', text: 'OAuth 未獲准手機號碼範圍時，使用者物件的手機號碼欄位也會清空。號碼衝突時，伺服器不覆寫原號碼。儲存號碼可能與此次確認號碼不同。' },
            { type: 'note', tone: 'warn', text: 'QFLI 用戶端要求此次交換傳回已驗證的完整手機號碼。否則快速登入、直接綁定、bind 與 skip 傳回 403 `huawei_verified_phone_required`。合併操作除外。其他用戶端沒有此強制要求。' },
            { type: 'p', text: '`phoneAutolink` 控制依相同已驗證號碼比對帳號。目前新部署預設啟用。請讀取實際值。號碼重新分配可能影響帳號歸屬，部署方應評估此策略。' },
            { type: 'p', text: '華為 UnionID 僅在相同且非空的 `huaweiUnionScope` 內跨應用程式比對。每個應用程式保留獨立 OpenID 紀錄。既有不同帳號的綁定衝突不會自動合併。' },
            { type: 'p', text: '`intent: merge` 要求目標工作階段未滿 5 分鐘，並要求新的華為授權碼。來源帳號若有密碼、驗證器、點數或修改後的資料，伺服器要求人工處理。' },
            { type: 'p', text: '華為 MFA 完成回應遵守相同的 OAuth 交接與手機號碼範圍規則。沒有 OAuth 交接時，完成回應建立工作階段並傳回使用者及號碼結果。待完成回應不是最終使用者資料。' },
            { type: 'p', text: '`phoneBinding` 是本機號碼寫入結果：`none`、`unverified`、`conflict`、`bound`、`verified` 或 `unchanged`。合併回應另可能包含 `phoneTransferred`。' },
            { type: 'note', tone: 'warn', text: '請先檢查完整 OAuth 參數。華為身分與號碼處理可能先於授權回應驗證。錯誤回應不保證沒有寫入帳號綁定。' },
            { type: 'note', tone: 'info', text: '華為快速登入另限制每 IP 每 10 分鐘 30 次。上游無效碼傳回 400，缺少權限傳回 403，設定錯誤傳回 503，上游故障傳回 502。' }
          ]
        },
        {
          id: 'phone-login', title: '電信業者號碼與簡訊登入', blocks: [
            { type: 'p', text: '這些端點使用已設定的阿里雲號碼驗證服務。它們僅接受完整的中國大陸手機號碼。公開設定決定通道是否可用。天翼帳號授權屬於上一節，不提供號碼證明。' },
            { type: 'endpoint', method: 'GET', path: '/api/auth/phone/config', summary: '讀取 H5、App 與簡訊通道的能力。', auth: '公開。', params: [
              { name: 'client_id', in: 'query', type: 'string', required: false, desc: '用於應用程式層級的建立新帳號策略。' }
            ], response: { status: 200, body: '{ "h5": { "enabled": false, "available": false, "sdkUrl": "" }, "app": { "enabled": false, "available": false }, "sms": { "enabled": false, "available": false, "resendSeconds": 60 }, "registrationEnabled": false }' } },
            { type: 'table', columns: ['登入內容參數', '說明'], rows: [
              ['`session_days`', 'JSON 整數 `1`、`7` 或 `14`。預設 `1`。'],
              ['`return_to`', '同源完成路徑。預設 `/profile`。'],
              ['OAuth 參數', '`client_id`、`redirect_uri`、`scope`、`state`、`nonce`、`response_type` 與 PKCE 參數。驗證規則與授權入口相同。']
            ] },
            { type: 'endpoint', method: 'POST', path: '/api/auth/phone/h5/token', summary: '取得 H5 SDK 權杖與登入驗證 ID。本文可攜帶登入內容。', auth: '同源瀏覽器要求。', response: { status: 200, body: '{ "accessToken": "H5_PROVIDER_TOKEN", "jwtToken": "H5_PROVIDER_JWT", "challengeId": "CHALLENGE_ID" }' } },
            { type: 'endpoint', method: 'POST', path: '/api/auth/phone/h5/login', summary: '以 H5 SDK 證明繼續登入。', auth: '同源瀏覽器要求。', params: [
              { name: 'challengeId', in: 'body', type: 'string', required: true, desc: 'H5 token 回應的驗證 ID。' },
              { name: 'spToken', in: 'body', type: 'string', required: true, desc: '使用者完成電信業者授權後，SDK 傳回的證明。' }
            ] },
            { type: 'endpoint', method: 'POST', path: '/api/auth/phone/app/login', summary: '以原生 SDK 證明登入。本文可攜帶登入內容。', auth: '機器要求。', params: [
              { name: 'accessToken', in: 'body', type: 'string', required: true, desc: '電信業者原生 SDK 權杖。不是閘道存取權杖。' }
            ] },
            { type: 'endpoint', method: 'POST', path: '/api/auth/phone/sms/send', summary: '傳送簡訊登入驗證碼。本文可攜帶登入內容。', auth: '機器要求或同源瀏覽器要求。', params: [
              { name: 'phone', in: 'body', type: 'string', required: true, desc: '完整中國大陸手機號碼。建議使用 `+86` 開頭的 E.164。' }
            ], response: { status: 200, body: '{ "challengeId": "CHALLENGE_ID", "retryAfter": 60, "expiresIn": 300 }' } },
            { type: 'endpoint', method: 'POST', path: '/api/auth/phone/sms/login', summary: '驗證目前的簡訊登入要求。', auth: '機器要求或同源瀏覽器要求。', params: [
              { name: 'challengeId', in: 'body', type: 'string', required: true, desc: '本次簡訊寄送回應的驗證 ID。' },
              { name: 'code', in: 'body', type: 'string', required: true, desc: '精確的六位數字字串。' }
            ] },
            { type: 'p', text: '登入可能先傳回 MFA 憑證。原生 OAuth 成功傳回授權碼，不建立閘道工作階段。瀏覽器流程建立工作階段並傳回 `redirect`。手機號碼揭露仍要求獲准的 `phone` 範圍。' },
            { type: 'note', tone: 'warn', text: '已綁定但未驗證的號碼不能直接取得帳號。新號碼建帳須同時獲全域與號碼通道註冊策略允許。QFLI 用戶端不能透過此方式建立新帳號。' },
            { type: 'p', text: '簡訊與 H5 驗證要求最多有效 5 分鐘。簡訊間隔為 60 秒，同號碼每小時最多傳送 10 次。每個驗證要求最多嘗試 5 次。新簡訊會使舊簡訊驗證要求失效。' },
            { type: 'endpoint', method: 'POST', path: '/api/profile/phone/sms/send', summary: '向目前帳號的已綁定號碼傳送驗證簡訊。', auth: '同源要求與工作階段 Cookie。不需本文號碼。', response: { status: 200, body: '{ "challengeId": "CHALLENGE_ID", "retryAfter": 60, "expiresIn": 300 }' } },
            { type: 'endpoint', method: 'POST', path: '/api/profile/phone/sms/verify', summary: '驗證目前帳號的已綁定號碼。不會替換號碼。', auth: '發起要求的同一有效工作階段。', params: [
              { name: 'challengeId', in: 'body', type: 'string', required: true, desc: '本人號碼簡訊寄送結果的驗證 ID。' },
              { name: 'code', in: 'body', type: 'string', required: true, desc: '精確的六位數字字串。' }
            ] }
          ]
        },
        {
          id: 'account', title: '工作階段帳號與個人資料', blocks: [
            { type: 'endpoint', method: 'GET', path: '/api/me', summary: '讀取目前帳號與其外部身分。', auth: '工作階段 Cookie。回應為 `{ user }`。' },
            { type: 'endpoint', method: 'GET', path: '/api/profile', summary: '與 `/api/me` 傳回相同的目前帳號投影。', auth: '工作階段 Cookie。' },
            { type: 'p', text: '使用者物件包含 ID、使用者名稱、電子郵件、名稱、頭像、角色與狀態。另含手機號碼、驗證旗標、時間與外部身分。不包含密碼或用戶端密鑰。此物件不採用 OAuth 範圍篩選。' },
            { type: 'table', columns: ['使用者欄位', '說明'], rows: [
              ['`id`、`username`、`email`、`name`、`avatar`', '帳號識別值與基本資料。使用者名稱用於登入。名稱用於顯示。'],
              ['`role`、`isAdmin`、`status`、`banned`', '角色、管理員旗標、`active` 或 `deleted` 狀態與停權旗標。'],
              ['`emailVerified`、`totpEnabled`、`captchaRequired`', '電子郵件、驗證器與 CAPTCHA 狀態旗標。'],
              ['`phoneCountryCode`、`phoneNationalNumber`、`phoneE164`、`phoneMasked`', '電話國碼、國內號碼、E.164 完整值與顯示遮罩。'],
              ['`phoneVerified`、`phoneVerifiedAt`', '號碼驗證狀態與時間。沒有時間時為 null。'],
              ['`description`、`credits`、`lastLoginIp`、`createdAt`、`updatedAt`', '簡介、點數、最近登入 IP 與資料時間。'],
              ['`identities`', '讀取端點附加的外部身分陣列。含提供者、主要與次要識別值、資料快照及時間。']
            ] },
            { type: 'endpoint', method: 'PUT', path: '/api/profile', summary: '更新本人資料。部分安全變更會撤銷舊憑證。', auth: '同源要求與工作階段 Cookie。', params: [
              { name: 'name', in: 'body', type: 'string', required: false, desc: '非空顯示名稱。變更須通過內容審查。' },
              { name: 'description', in: 'body', type: 'string', required: false, desc: '個人簡介。最多 500 個字元。變更須通過內容審查。' },
              { name: 'email', in: 'body', type: 'string', required: false, desc: '新電子郵件地址。首次要求先寄信，不直接儲存。' },
              { name: 'email_code', in: 'body', type: 'string', required: false, desc: '確認新電子郵件地址時提供。' },
              { name: 'newPassword', in: 'body', type: 'string', required: false, desc: '新密碼。已有密碼時須提供目前密碼。' },
              { name: 'currentPassword', in: 'body', type: 'string', required: false, desc: '目前密碼。舊工作階段變更電子郵件或號碼時也需要。' },
              { name: 'phone', in: 'body', type: 'string', required: false, desc: '完整號碼。空字串或 null 表示解除綁定。' },
              { name: 'phoneCountryCode', in: 'body', type: 'string', required: false, desc: '分開提交號碼時的國際電話國碼。' },
              { name: 'phoneNumber', in: 'body', type: 'string', required: false, desc: '與國碼一起提交的國內號碼。' }
            ] },
            { type: 'p', text: '使用者名稱為唯讀。頭像只能重複提交原值，不能修改。一般使用者提交 `phoneVerified` 不會驗證號碼。新號碼會清除舊驗證狀態。' },
            { type: 'p', text: '變更電子郵件或號碼要求登入未滿 5 分鐘，或提供目前密碼。變更密碼、電子郵件或號碼會撤銷舊工作階段與 OAuth 憑證。替換的目前工作階段保留原到期時間。' },
            { type: 'p', text: '電子郵件變更先傳回 `require_email_code: true`。請攜帶新地址與驗證碼再次提交。目前程式碼未在最終資料更新中明確設定 `emailVerified: true`。不要假定回應一定標記為已驗證。' },
            { type: 'endpoint', method: 'GET', path: '/api/account/identities', summary: '讀取本人的外部身分。回應為 `{ identities }`。', auth: '工作階段 Cookie。' },
            { type: 'endpoint', method: 'DELETE', path: '/api/account/identities/:id', summary: '解除本人的一個外部身分綁定。成功傳回 204。', auth: '同源要求與工作階段 Cookie。', params: [
              { name: 'id', in: 'path', type: 'string', required: true, desc: '本人身分紀錄 ID。必須保留至少一個外部身分。' }
            ] },
            { type: 'endpoint', method: 'GET', path: '/api/account/applications', summary: '讀取本人的應用程式使用紀錄與身分綁定摘要。', auth: '工作階段 Cookie。回應含 `applications` 與 `bindings`。' }
          ], children: [
            { id: 'account-sessions', title: '工作階段管理', blocks: [
              { type: 'endpoint', method: 'GET', path: '/api/account/sessions', summary: '列出本人的有效工作階段。每項含 ID、IP、裝置與到期時間。', auth: '工作階段 Cookie。' },
              { type: 'endpoint', method: 'POST', path: '/api/account/sessions/revoke-others', summary: '撤銷本人的其他瀏覽器工作階段。不會撤銷 OAuth 權杖。', auth: '同源要求與工作階段 Cookie。' },
              { type: 'endpoint', method: 'DELETE', path: '/api/account/sessions/:id', summary: '撤銷本人的一個工作階段。成功傳回 204。', auth: '同源要求與工作階段 Cookie。', params: [
                { name: 'id', in: 'path', type: 'string', required: true, desc: '本人工作階段紀錄 ID。可選擇目前工作階段。' }
              ] }
            ] },
            { id: 'browser-accounts', title: '瀏覽器帳號清單', blocks: [
              { type: 'endpoint', method: 'GET', path: '/api/auth/accounts', summary: '讀取此瀏覽器儲存的有效帳號。最多保留 5 個。', auth: '已簽章的 HttpOnly 瀏覽器帳號 Cookie。', response: { status: 200, body: '{ "accounts": [{ "id": "USER_ID", "username": "alice", "name": "Alice", "current": true }], "currentAccountId": "USER_ID" }' } },
              { type: 'endpoint', method: 'POST', path: '/api/auth/accounts/switch', summary: '切換至此瀏覽器已儲存的有效帳號。不會延長工作階段。', auth: '同源要求與有效的已儲存工作階段證明。', params: [
                { name: 'accountId', in: 'body', type: 'string', required: true, desc: '清單傳回的帳號 ID。' }
              ] },
              { type: 'endpoint', method: 'POST', path: '/api/auth/accounts/remove', summary: '移除瀏覽器帳號，並撤銷對應的儲存工作階段。', auth: '同源要求與有效的已儲存工作階段證明。', params: [
                { name: 'accountId', in: 'body', type: 'string', required: true, desc: '清單傳回的帳號 ID。不是刪除閘道帳號。' }
              ] }
            ] }
          ]
        },
        {
          id: 'authenticators', title: 'TOTP 驗證器', blocks: [
            { type: 'p', text: '下列端點使用工作階段 Cookie。寫入要求須同源。綁定要求最多有效 5 分鐘。驗證器安全變更會撤銷其他工作階段與 OAuth 憑證，但保留目前工作階段。' },
            { type: 'endpoint', method: 'GET', path: '/api/account/totp', summary: '讀取啟用狀態、剩餘復原碼數量與驗證器清單。', auth: '工作階段 Cookie。' },
            { type: 'endpoint', method: 'POST', path: '/api/account/totp/authenticators/setup', summary: '建立驗證器綁定要求。傳回 `id`、`secret`、`otpauthUri`、`qrDataUrl` 與 `expiresAt`。', auth: '工作階段 Cookie。首次綁定要求近期登入，後續綁定要求既有驗證器證明。', params: [
              { name: 'name', in: 'body', type: 'string', required: true, desc: '驗證器名稱。最長 64 個字元。' },
              { name: 'code', in: 'body', type: 'string', required: false, desc: '已啟用 TOTP 時必填。使用既有動態碼或復原碼。' }
            ] },
            { type: 'endpoint', method: 'POST', path: '/api/account/totp/authenticators/:id/confirm', summary: '驗證新裝置動態碼並啟用。首次啟用會傳回復原碼。', auth: '發起綁定的同一工作階段。', params: [
              { name: 'id', in: 'path', type: 'string', required: true, desc: '綁定要求 ID。' },
              { name: 'code', in: 'body', type: 'string', required: true, desc: '新驗證器的動態碼。' }
            ] },
            { type: 'endpoint', method: 'DELETE', path: '/api/account/totp/authenticators/:id', summary: '刪除驗證器或本工作階段的待綁定要求。', auth: '工作階段 Cookie。', params: [
              { name: 'id', in: 'path', type: 'string', required: true, desc: '驗證器 ID。舊裝置使用 `legacy`。' },
              { name: 'code', in: 'body', type: 'string', required: false, desc: '刪除已啟用裝置時必填。使用動態碼或復原碼。' }
            ] },
            { type: 'endpoint', method: 'POST', path: '/api/account/totp/recovery-codes', summary: '產生 10 個新復原碼。舊復原碼全部失效。', auth: '工作階段 Cookie 與有效 TOTP 動態碼。', params: [
              { name: 'code', in: 'body', type: 'string', required: true, desc: '驗證器動態碼。此端點不接受復原碼取代。' }
            ] },
            { type: 'endpoint', method: 'POST', path: '/api/account/totp/disable', summary: '停用全部驗證器並清除復原碼。', auth: '同源工作階段。', params: [
              { name: 'code', in: 'body', type: 'string', required: false, desc: 'TOTP 已啟用時必填。使用動態碼或復原碼。' }
            ] },
            { type: 'endpoint', method: 'POST', path: '/api/account/totp/setup', summary: '舊版首次綁定入口。不需裝置名稱。已啟用 TOTP 時傳回衝突。', auth: '同源近期工作階段。' },
            { type: 'endpoint', method: 'POST', path: '/api/account/totp/enable', summary: '確認舊版首次綁定要求。', auth: '發起綁定的同一工作階段。', params: [
              { name: 'code', in: 'body', type: 'string', required: true, desc: '新驗證器動態碼。' }
            ] },
            { type: 'note', tone: 'warn', text: '請離線儲存復原碼。伺服器僅在產生時傳回明文。不要記錄 QR Code、共用密鑰、動態碼或復原碼。' }
          ]
        },
        {
          id: 'client-registration', title: '管理員建立用戶端', blocks: [
            { type: 'p', text: '目前沒有公開動態註冊端點。管理員透過管理頁面或下列 API 設定用戶端。所有寫入要求都需要同源的管理員工作階段。' },
            { type: 'endpoint', method: 'GET', path: '/api/clients', summary: '列出用戶端。清單不傳回密鑰。', auth: '管理員工作階段。' },
            { type: 'endpoint', method: 'POST', path: '/api/clients', summary: '建立用戶端。省略密鑰時，伺服器產生隨機密鑰。', auth: '同源管理員工作階段。', params: [
              { name: 'id', in: 'body', type: 'string', required: true, desc: '2–128 個字元。首字為 ASCII 字母或數字。後續允許字母、數字、連字號與底線。' },
              { name: 'name', in: 'body', type: 'string', required: true, desc: '非空名稱。最長 255 個字元。' },
              { name: 'secret', in: 'body', type: 'string', required: false, desc: '32–256 位元組。省略或空白時自動產生。' },
              { name: 'redirectUris', in: 'body', type: 'string[] | string', required: true, desc: '至少 1 個，最多 30 個回呼位址。字串以換行或逗號分隔。' },
              { name: 'scopes', in: 'body', type: 'string[] | string', required: true, desc: '至少 1 項，最多 50 項。字串以換行或逗號分隔，不用空格。' },
              { name: 'logoUrl', in: 'body', type: 'string', required: false, desc: 'HTTPS 圖片位址。不得包含帳號密碼。' },
              { name: 'isActive', in: 'body', type: 'boolean', required: false, desc: '預設 `true`。' },
              { name: 'requirePkce', in: 'body', type: 'boolean', required: false, desc: '預設 `true`。應保持啟用。' }
            ], response: { status: 201, body: '{ "client": { "id": "example-app", "name": "Example app", "redirectUris": ["https://app.example.com/callback"], "scopes": ["openid", "profile"], "isActive": true, "requirePkce": true }, "clientSecret": "SAVE_THIS_SECRET" }' } },
            { type: 'endpoint', method: 'PUT', path: '/api/clients/:id', summary: '替換用戶端設定。不是任意欄位的局部更新。', auth: '同源管理員工作階段。', params: [
              { name: 'id', in: 'path', type: 'string', required: true, desc: '既有用戶端 ID。' },
              { name: 'name', in: 'body', type: 'string', required: true, desc: '完整設定中的名稱。' },
              { name: 'redirectUris', in: 'body', type: 'string[] | string', required: true, desc: '完整回呼位址清單。' },
              { name: 'scopes', in: 'body', type: 'string[] | string', required: true, desc: '完整授權範圍清單。' },
              { name: 'secret', in: 'body', type: 'string', required: false, desc: '非空時更換密鑰。省略或空白時保留原密鑰。' },
              { name: 'isActive', in: 'body', type: 'boolean', required: false, desc: '省略時保留現值。' },
              { name: 'requirePkce', in: 'body', type: 'boolean', required: false, desc: '省略時保留現值。' },
              { name: 'logoUrl', in: 'body', type: 'string', required: false, desc: '省略會清空。僅變更 PKCE 時也應重複原值。' }
            ] },
            { type: 'endpoint', method: 'DELETE', path: '/api/clients/:id', summary: '刪除用戶端。傳回確認 JSON。', auth: '同源管理員工作階段。', params: [
              { name: 'id', in: 'path', type: 'string', required: true, desc: '既有用戶端 ID。' }
            ] },
            { type: 'p', text: '回呼位址必須精確相符。正式環境僅接受 HTTPS。開發環境僅對回送主機允許 HTTP。位址不能含帳號密碼或片段，長度不得超過 2048。' },
            { type: 'note', tone: 'warn', text: '建立或明確更換密鑰時，回應才提供可用明文。新密鑰以加鹽雜湊儲存。請立即安全儲存明文。清單與後續讀取無法還原它。' },
            { type: 'p', text: '更新會撤銷用戶端的存取權杖與更新權杖。一般也撤銷授權碼。僅 PKCE 設定變更時保留已簽發授權碼，其原檢查規則仍有效。' }
          ]
        },
        {
          id: 'admin-api', title: '管理員使用者與權杖端點', blocks: [
            { type: 'p', text: '下列端點要求管理員工作階段。Bearer 存取權杖不能取代該工作階段。讀取不存在的資源通常傳回 404。寫入要求須同源。' },
            { type: 'endpoint', method: 'GET', path: '/api/users', summary: '傳回完整使用者陣列與外部身分。沒有伺服器分頁參數。', auth: '管理員工作階段。' },
            { type: 'endpoint', method: 'GET', path: '/api/users/:id', summary: '讀取指定使用者。回應為 `{ user }`。', auth: '管理員工作階段。', params: [{ name: 'id', in: 'path', type: 'string', required: true, desc: '使用者 ID。' }] },
            { type: 'endpoint', method: 'PUT', path: '/api/users/:id', summary: '更新角色、停權、資料或驗證狀態。', auth: '同源管理員工作階段。', params: [
              { name: 'id', in: 'path', type: 'string', required: true, desc: '使用者 ID。' },
              { name: 'role', in: 'body', type: 'string', required: false, desc: '`user` 或 `admin`。不能移除自己的管理員權限。' },
              { name: 'banned', in: 'body', type: 'boolean', required: false, desc: '停權狀態。不能停權目前管理員。' },
              { name: 'name', in: 'body', type: 'string', required: false, desc: '非空顯示名稱。' },
              { name: 'email', in: 'body', type: 'string', required: false, desc: '有效電子郵件地址。' },
              { name: 'emailVerified', in: 'body', type: 'boolean', required: false, desc: '管理員聲明的電子郵件驗證狀態。' },
              { name: 'phone', in: 'body', type: 'string', required: false, desc: '完整號碼。也可使用 `phoneCountryCode` 與 `phoneNumber`。' },
              { name: 'phoneVerified', in: 'body', type: 'boolean', required: false, desc: '嚴格布林值。`true` 要求有效的已綁定號碼。' },
              { name: 'captchaRequired', in: 'body', type: 'boolean', required: false, desc: '要求後續密碼登入提供 CAPTCHA。' },
              { name: 'avatar', in: 'body', type: 'string', required: false, desc: '管理員設定的頭像值。與本人資料端點不同。' },
              { name: 'description', in: 'body', type: 'string', required: false, desc: '簡介。最多 500 個字元。' },
              { name: 'credits', in: 'body', type: 'integer', required: false, desc: '大於或等於零的整數。' }
            ] },
            { type: 'p', text: '安全欄位變更會撤銷使用者的工作階段與 OAuth 憑證。管理員修改本人時保留目前工作階段。管理員不能移除最後一位管理員。號碼變更預設清除驗證，明確指定 `phoneVerified: true` 除外。' },
            { type: 'endpoint', method: 'DELETE', path: '/api/users/:id', summary: '刪除使用者。不能刪除目前或最後一位管理員。成功傳回 204。', auth: '同源管理員工作階段。', params: [{ name: 'id', in: 'path', type: 'string', required: true, desc: '使用者 ID。此端點不同於永久刪除帳號服務。' }] },
            { type: 'endpoint', method: 'GET', path: '/api/users/:id/identities', summary: '讀取指定使用者的外部身分。', auth: '管理員工作階段。', params: [{ name: 'id', in: 'path', type: 'string', required: true, desc: '使用者 ID。' }] },
            { type: 'endpoint', method: 'POST', path: '/api/users/:id/revoke-sessions', summary: '撤銷該使用者全部工作階段與 OAuth 憑證。', auth: '同源管理員工作階段。', params: [{ name: 'id', in: 'path', type: 'string', required: true, desc: '使用者 ID。' }] },
            { type: 'endpoint', method: 'POST', path: '/api/users/:id/totp/reset', summary: '重設該使用者全部 TOTP 裝置與復原碼。', auth: '同源管理員工作階段。', params: [{ name: 'id', in: 'path', type: 'string', required: true, desc: '使用者 ID。操作撤銷 OAuth 憑證與其他工作階段。' }] },
            { type: 'endpoint', method: 'GET', path: '/api/admin/account-bindings', summary: '讀取帳號、外部身分與應用程式使用摘要。', auth: '管理員工作階段。回應為 `{ accounts }`。' },
            { type: 'endpoint', method: 'GET', path: '/api/tokens', summary: '列出存取權杖稽核資訊。不傳回權杖明文。', auth: '管理員工作階段。' },
            { type: 'endpoint', method: 'DELETE', path: '/api/tokens/:id', summary: '刪除一個存取權杖。成功傳回 204。不會刪除更新權杖。', auth: '同源管理員工作階段。', params: [{ name: 'id', in: 'path', type: 'string', required: true, desc: '存取權杖紀錄 ID。不是權杖字串。' }] }
          ], children: [
            { id: 'user-import', title: '匯入使用者', blocks: [
              { type: 'endpoint', method: 'POST', path: '/api/users/import', summary: '匯入 UTF-8 CSV 或 JSON 使用者資料。', auth: '同源管理員工作階段。', params: [
                { name: 'Content-Type', in: 'header', type: 'string', required: true, desc: '檔案使用 `application/octet-stream`。貼上文字使用 `application/json`。' },
                { name: 'content', in: 'body', type: 'string', required: false, desc: 'JSON 模式的 CSV 或 JSON 文字。原始檔案模式直接傳送檔案位元組。' }
              ], response: { status: 200, body: '{ "createdCount": 1, "skippedCount": 0, "importedWithoutEmail": [{ "row": 1, "username": "alice" }], "created": [{ "id": "USER_ID", "username": "alice" }], "skipped": [] }' } },
              { type: 'p', text: '範例節錄建立成功的使用者欄位。總要求上限為 10 MiB，即 10485760 位元組。上限內沒有固定資料列數限制。' },
              { type: 'p', text: 'JSON 文字可為使用者陣列，或包含 `users` 陣列的物件。CSV 無標頭時依 `username,email,name,password,role` 讀取。重複帳號按列略過，不覆寫原使用者。' },
              { type: 'p', text: 'CSV 支援欄位為 `username`、`email`、`name`、`password`、`role`、`nickname`、`photo`、`description`、`credits`、`qq_login_openid`、`ip`、`ischeck`、`state`、`create_time` 與 `update_time`。' },
              { type: 'p', text: '僅有使用者名稱的紀錄也可匯入。缺失電子郵件會儲存為未綁定預留值，並列入 `importedWithoutEmail`。非空無效地址會略過。沒有密碼且沒有可用地址的帳號須聯絡管理員。' },
              { type: 'note', tone: 'warn', text: '匯入按列寫入，不是整批原子交易。錯誤或連線中斷可能發生在部分紀錄建立後。請檢查結果並安全重試。' }
            ] }
          ]
        },
        {
          id: 'admin-settings', title: '管理員執行環境設定', blocks: [
            { type: 'p', text: '這些端點用於部署管理，不用於應用程式登入。所有端點要求管理員工作階段。所有寫入要求須同源。密鑰讀取僅傳回存在旗標。' },
            { type: 'endpoint', method: 'GET', path: '/api/admin/security', summary: '讀取註冊、CAPTCHA、MFA、密碼與華為號碼策略。', auth: '管理員工作階段。' },
            { type: 'endpoint', method: 'PUT', path: '/api/admin/security', summary: '更新指定的安全設定。未提供欄位保留原值。', auth: '同源管理員工作階段。', params: [
              { name: 'captchaLogin', in: 'body', type: 'boolean', required: false, desc: '登入 CAPTCHA 開關。' },
              { name: 'captchaRegister', in: 'body', type: 'boolean', required: false, desc: '註冊 CAPTCHA 開關。' },
              { name: 'loginEmailCode', in: 'body', type: 'boolean', required: false, desc: '選用的登入電子郵件因子。' },
              { name: 'registrationEnabled', in: 'body', type: 'boolean', required: false, desc: '全域註冊開關。' },
              { name: 'totpAllowed', in: 'body', type: 'boolean', required: false, desc: '驗證器綁定開關。' },
              { name: 'passwordRequireMixed', in: 'body', type: 'boolean', required: false, desc: '新密碼須含字母與數字。' },
              { name: 'anomalyDetection', in: 'body', type: 'boolean', required: false, desc: '異常登入偵測。' },
              { name: 'huaweiPhoneAutolink', in: 'body', type: 'boolean', required: false, desc: '以相同已驗證號碼綁定華為身分。' },
              { name: 'passwordMinLength', in: 'body', type: 'integer', required: false, desc: '12–64。' },
              { name: 'loginMaxAttempts', in: 'body', type: 'integer', required: false, desc: '1–100。' },
              { name: 'loginLockoutMinutes', in: 'body', type: 'integer', required: false, desc: '1–1440 分鐘。' }
            ] },
            { type: 'endpoint', method: 'GET', path: '/api/admin/security/logs', summary: '讀取近期登入與管理員操作紀錄。', auth: '管理員工作階段。', params: [{ name: 'limit', in: 'query', type: 'integer', required: false, desc: '預設 50。儲存層限制為 1–200。' }] },
            { type: 'endpoint', method: 'GET', path: '/api/admin/smtp', summary: '讀取 SMTP 主機、連接埠、帳號、寄件者與 `hasPassword`。', auth: '管理員工作階段。' },
            { type: 'endpoint', method: 'PUT', path: '/api/admin/smtp', summary: '儲存 SMTP 設定，重新啟動後保留。', auth: '同源管理員工作階段。', params: [
              { name: 'host', in: 'body', type: 'string', required: false, desc: 'SMTP 主機。最長 253 個字元。' },
              { name: 'port', in: 'body', type: 'integer', required: false, desc: '1–65535。' },
              { name: 'user', in: 'body', type: 'string', required: false, desc: 'SMTP 帳號。最長 320 個字元。' },
              { name: 'from', in: 'body', type: 'string', required: false, desc: '寄件者。最長 320 個字元。' },
              { name: 'password', in: 'body', type: 'string', required: false, desc: '新密碼。空值保留現值。最長 4096 個字元。' },
              { name: 'clearPassword', in: 'body', type: 'boolean', required: false, desc: '設為 `true` 時清除密碼。' }
            ] },
            { type: 'endpoint', method: 'POST', path: '/api/admin/smtp/test', summary: '以目前 SMTP 設定寄送測試郵件。', auth: '同源管理員工作階段。', params: [{ name: 'to', in: 'body', type: 'string', required: true, desc: '有效收件電子郵件地址。' }] },
            { type: 'endpoint', method: 'GET', path: '/api/admin/turnstile', summary: '讀取 `siteKey` 與 `hasSecretKey`。', auth: '管理員工作階段。' },
            { type: 'endpoint', method: 'PUT', path: '/api/admin/turnstile', summary: '儲存或清除 Turnstile 設定。', auth: '同源管理員工作階段。', params: [
              { name: 'siteKey', in: 'body', type: 'string', required: false, desc: '網站金鑰。與私密金鑰配套設定。' },
              { name: 'secretKey', in: 'body', type: 'string', required: false, desc: '驗證私密金鑰。空白保留現值。' },
              { name: 'clear', in: 'body', type: 'boolean', required: false, desc: '`true` 同時清除兩項。' }
            ] },
            { type: 'endpoint', method: 'GET', path: '/api/admin/phone-auth', summary: '讀取號碼通道設定、密鑰存在旗標與就緒狀態。', auth: '管理員工作階段。' },
            { type: 'endpoint', method: 'PUT', path: '/api/admin/phone-auth', summary: '儲存號碼驗證設定。空白密鑰保留原值。', auth: '同源管理員工作階段。' },
            { type: 'table', columns: ['號碼設定欄位', '說明'], rows: [
              ['`h5Enabled`、`appEnabled`、`smsEnabled`、`allowRegistration`', '通道與建立新帳號開關。'],
              ['`accessKeyId`、`accessKeySecret`、`securityToken`', '僅供管理員設定的阿里雲憑證。'],
              ['`clearAccessKeySecret`、`clearSecurityToken`', '明確清除對應密鑰。'],
              ['`sceneCode`、`h5Origin`、`h5Url`、`h5SdkUrl`', 'H5 情境、來源、頁面與 SDK 位址。'],
              ['`smsSchemeName`、`smsSignName`、`smsTemplateCode`、`smsTemplateParam`', '簡訊方案、簽名、範本與參數物件。']
            ] },
            { type: 'endpoint', method: 'GET', path: '/api/admin/oidc', summary: '讀取提供者清單、儲存來源與 `callbackUrl`。', auth: '管理員工作階段。' },
            { type: 'endpoint', method: 'POST', path: '/api/admin/oidc', summary: '建立或覆寫提供者設定。不是通用的局部更新。', auth: '同源管理員工作階段。', params: [
              { name: 'providerKey', in: 'body', type: 'string', required: true, desc: '2–128 個小寫字母、數字、底線或連字號。首字須為字母或數字。' },
              { name: 'providerName', in: 'body', type: 'string', required: true, desc: '非空顯示名稱。' },
              { name: 'providerType', in: 'body', type: 'string', required: false, desc: '`oidc`、`huawei_quicklogin`、`tianyi_web` 或 `tianyi_h5`。' },
              { name: 'clientId', in: 'body', type: 'string', required: false, desc: '提供者應用程式 ID。不是閘道用戶端 ID。天翼必須設定。' },
              { name: 'clientSecret', in: 'body', type: 'string', required: false, desc: '新提供者必填。既有提供者空白時保留原密鑰。' },
              { name: 'huaweiUnionScope', in: 'body', type: 'string', required: false, desc: '華為可信任主體群組。最多 128 個 `[A-Za-z0-9._:-]` 字元。' }
            ] },
            { type: 'table', columns: ['其他提供者欄位', '說明'], rows: [
              ['`enabled`、`pkceEnabled`、`validateIdToken`、`requireEmailVerified`', '布林開關。提交完整設定。'],
              ['`issuerUrl`、`discoveryUrl`、`authorizeUrl`、`tokenUrl`、`userinfoUrl`、`jwksUrl`', '提供者位址。正式環境要求 HTTPS。'],
              ['`scopes`、`tokenAuthMethod`、`allowedAlgorithms`、`clockTolerance`', '上游範圍、驗證方式、演算法與 0–120 秒時鐘誤差。清單接受陣列或空格分隔字串。'],
              ['`userinfoIdPath`、`userinfoSecondaryIdPath`、`userinfoEmailPath`、`emailVerifiedPath`、`userinfoUsernamePath`', '上游宣告擷取路徑。'],
              ['`userinfoMethod`、`userinfoTokenIn`', '`GET` 或 `POST`，以及 `header` 或 `body_form`。'],
              ['`frontendCallbackPath`', '安全的同源前端完成路徑。']
            ] },
            { type: 'endpoint', method: 'DELETE', path: '/api/admin/oidc/:providerKey', summary: '刪除提供者設定。成功傳回 204。原身分紀錄保留。', auth: '同源管理員工作階段。', params: [{ name: 'providerKey', in: 'path', type: 'string', required: true, desc: '提供者 key。' }] }
          ]
        },
        {
          id: 'service-extensions', title: '受限服務擴充', blocks: [
            { type: 'note', tone: 'warn', text: '本節不是標準 OIDC。管理員必須明確授予專用權限。永久刪除影響使用者在所有應用程式中的統一帳號，不只影響呼叫程式。' },
            { type: 'endpoint', method: 'PUT', path: '/oauth2/profile', summary: '透過使用者存取權杖修改名稱與簡介。', auth: '使用者 Bearer 權杖，包含 `openid profile`。', params: [
              { name: 'name', in: 'body', type: 'string', required: false, desc: '非空名稱。原始長度最多 64。須通過審查。' },
              { name: 'description', in: 'body', type: 'string', required: false, desc: '簡介。最多 200 個字元。須通過審查。' }
            ] },
            { type: 'p', text: '此端點拒絕其他本文欄位。回應含目前獲准的使用者宣告與 `description`。它不同於工作階段資料端點的欄位及長度規則。' },
            { type: 'endpoint', method: 'GET', path: '/oauth2/public-profile/:id', summary: '讀取指定使用者的公開資料。名稱中的 public 不表示匿名存取。', auth: '用戶端密鑰驗證。用戶端設定須含 `qfli_public_profile`。', params: [{ name: 'id', in: 'path', type: 'string', required: true, desc: '閘道使用者 ID。建議用 Basic 標頭驗證，不要在查詢中放密鑰。' }] },
            { type: 'endpoint', method: 'POST', path: '/oauth2/account/erase', summary: '永久刪除統一帳號並撤銷全部使用者憑證。', auth: '啟用的 QFLI 用戶端密鑰，且設定含 `qfli_account_erase`。不是使用者 Bearer 驗證。', params: [
              { name: 'user_id', in: 'body', type: 'string', required: true, desc: '閘道使用者 UUID，即使用者 ID Token 的 `sub`。' },
              { name: 'reason', in: 'body', type: 'string', required: false, desc: '最多 255 個字元。目前僅驗證此欄位，不儲存它。' },
              { name: 'request_id', in: 'body', type: 'string', required: false, desc: '稽核關聯值。最多 64 個字元。不是冪等主鍵。' }
            ], response: { status: 200, body: '{ "user_id": "USER_UUID", "status": "deleted", "deleted_at": "2026-12-10T00:00:00.000Z", "tokens_revoked": true }' } },
            { type: 'p', text: '重複刪除傳回 `already_deleted` 與原刪除時間。冪等性取決於使用者墓碑紀錄。不存在的使用者傳回 404。同時處理相同帳號傳回 409。法定日誌保留，但使用者識別值會去識別化。' },
            { type: 'p', text: '永久刪除每 IP 每分鐘限 120 次，每用戶端每分鐘限 30 次。它使用獨立的 IP 限流計數。請僅在確認使用者的刪除要求後呼叫。' }
          ]
        },
        {
          id: 'security', title: '安全要求與有效期限', blocks: [
            { type: 'table', columns: ['物件', '預設或固定時長', '設定與行為'], rows: [
              ['授權碼', '5 分鐘', '固定。單次使用。'],
              ['存取權杖與初次 ID Token', '1 小時', '`TOKEN_EXPIRY`。請讀取 `expires_in` 或 `exp`。'],
              ['更新權杖', '7 天', '`REFRESH_TOKEN_EXPIRY`。每次更新重新簽發。'],
              ['新瀏覽器工作階段', '1 天', '登入入口可選 1、7 或 14 天。活動不延長到期時間。'],
              ['舊版工作階段絕對上限', '12 小時', '`SESSION_ABSOLUTE_EXPIRY`，僅供舊版相容。'],
              ['一般電子郵件驗證碼', '10 分鐘', '`EMAIL_CODE_EXPIRY`。預設最多嘗試 5 次。'],
              ['待完成登入與綁定', '最多 5 分鐘', '帳號變更、消耗或到期後失效。'],
              ['外部登入狀態', '10 分鐘', '綁定發起瀏覽器。']
            ] },
            { type: 'list', ordered: false, items: [
              '請在正式環境使用 HTTPS。',
              '請保持用戶端 PKCE S256 啟用。',
              '請精確註冊回呼位址。',
              '請檢查 `state` 與 `nonce`。',
              '請將密鑰儲存在應用程式伺服器。',
              '請安全儲存權杖。',
              '請限制日誌內容。',
              '請遵守 `Retry-After`。',
              '請依回應狀態處理驗證步驟。'
            ] },
            { type: 'p', text: '瀏覽器帳號與管理寫入端點要求同源。沒有來源標頭的機器要求僅對明確的機器入口放行。OAuth token、introspect 與 revoke 可由應用程式伺服器直接呼叫。' },
            { type: 'p', text: '公開 CORS 僅允許 `PUBLIC_BASE_URL` 對應來源。跨站瀏覽器不能透過機器端點繞過限制。請使用應用程式伺服器進行跨站串接，不要偽造瀏覽器來源標頭。' },
            { type: 'p', text: '一般敏感要求每 IP 每分鐘最多 120 次。電子郵件寄送為每分鐘 10 次，圖形驗證碼為 30 次。帳號、提供者與號碼另可有額外限制。' },
            { type: 'note', tone: 'info', text: '授權範圍、用戶端狀態與資料庫紀錄仍決定權限。簽章尚未過期，不代表帳號、工作階段或權杖尚未撤銷。' }
          ]
        },
        {
          id: 'errors', title: '錯誤與處理', blocks: [
            { type: 'p', text: 'JSON 錯誤通常含 `error` 與 `error_description`。部分錯誤另含 `error_key`。不是每條路徑都提供相同欄位。請先檢查 HTTP 狀態與機器錯誤值。' },
            { type: 'code', lang: 'json', code: '{ "error": "invalid_grant", "error_key": "oauth.pkce.verifier_invalid", "error_description": "Invalid code verifier" }' },
            { type: 'table', columns: ['HTTP', '錯誤或鍵', '處理'], rows: [
              ['400', '`invalid_request`', '請檢查欄位型別、必要參數與要求格式。'],
              ['400', '`invalid_redirect_uri`', '請使用完整且完全相符的註冊位址。'],
              ['400', '`unsupported_response_type`', '請使用 `response_type=code`。'],
              ['400', '`unsupported_grant_type`', '請使用已列出的三種授權。'],
              ['400', '`invalid_scope`', '請檢查用戶端允許範圍及原授權範圍。'],
              ['400', '`invalid_grant`', '請重新開始授權。授權碼或更新權杖可能已使用。'],
              ['400', '`oauth.pkce.verifier_invalid`', '請傳送本次授權的原始 PKCE 原文。'],
              ['400', '`validation.password.weak`', '請依實際錯誤說明更換新密碼。'],
              ['400', '`validation.username.invalid_format`', '註冊使用者名稱請只用 ASCII 字母、數字或底線。'],
              ['400 / 401', '`invalid_client`', '請檢查用戶端驗證與密鑰。'],
              ['401', '`invalid_token`', '請取得新的有效存取權杖。'],
              ['401', '`unauthorized` / `auth.required`', '請建立有效瀏覽器工作階段。'],
              ['401', '`auth.mfa.expired`', '請重新開始登入。'],
              ['403', '`access_denied` / `forbidden`', '請檢查用戶端狀態、角色與同源要求。'],
              ['403', '`insufficient_scope`', '請取得此端點要求的授權範圍。'],
              ['403', '`account_banned`', '請聯絡管理員。'],
              ['403', '`password_not_set`', '請先完成帳號的首次密碼設定。'],
              ['403', '`reauthentication_required`', '請重新登入目標帳號。'],
              ['403', '`huawei_verified_phone_required`', '請使用此次能傳回已驗證號碼的華為帳號。'],
              ['404', '`account_not_found`', '請檢查帳號輸入。'],
              ['409', '`conflict` / `auth.email_gate.stale`', '請重新讀取目前狀態，不要盲目重複寫入。'],
              ['409', '`auth.password.setup_changed`', '請重新探索帳號狀態。'],
              ['409', '`account_merge_manual_review`', '請聯絡管理員處理來源帳號。'],
              ['413', '`users.import.too_large`', '請將匯入要求縮小至 10 MiB 以內。'],
              ['429', '`too_many_requests` / `too_many_attempts` / `rate_limited`', '請依重試提示等待。'],
              ['502', '`email_delivery_failed` / `huawei_upstream_error`', '請稍後重試或聯絡管理員。'],
              ['503', '`moderation_unavailable` / `huawei_not_configured` / `oidc_not_configured`', '請聯絡部署管理員。'],
              ['500', '`server_error`', '請保留要求關聯資訊，再聯絡管理員。']
            ] },
            { type: 'p', text: '驗證碼錯誤另可能傳回 `captcha.*`、`email_code.*` 或 `auth.mfa.invalid`。內容審查拒絕傳回 400 `content_rejected`。請保留伺服器給出的具體限制，不要以固定文案覆蓋。' },
            { type: 'note', tone: 'warn', text: '副作用可能先於錯誤發生。註冊、匯入與郵件寄送不保證整次要求完全回復。永久刪除帳號的內部錯誤則允許對相同使用者安全重試。' }
          ]
        },
        {
          id: 'glossary', title: '統一術語', blocks: [
            { type: 'table', columns: ['简体中文', 'English', '繁體中文（台灣）'], rows: [
              ['服务器', 'server', '伺服器'], ['用户', 'user', '使用者'], ['账号', 'account', '帳號'],
              ['客户端', 'client', '用戶端'], ['应用', 'application', '應用程式'], ['配置', 'configuration', '設定'],
              ['凭据', 'credential', '憑證'], ['客户端密钥', 'client secret', '用戶端密鑰'],
              ['授权码', 'authorization code', '授權碼'], ['访问令牌', 'access token', '存取權杖'],
              ['刷新令牌', 'refresh token', '更新權杖'], ['权限范围', 'scope', '授權範圍'],
              ['声明', 'claim', '宣告'], ['会话', 'session', '工作階段'], ['回调地址', 'redirect URI', '回呼位址'],
              ['提供方', 'provider', '提供者'], ['验证器', 'authenticator', '驗證器'],
              ['验证码', 'verification code', '驗證碼'], ['恢复码', 'recovery code', '復原碼'],
              ['撤销', 'revoke', '撤銷'], ['永久注销', 'permanent account erasure', '永久刪除帳號']
            ] }
          ]
        }
      ]
    }
  }
};
