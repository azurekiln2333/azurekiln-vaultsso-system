# W4 任务2：QFLI 客户端关闭邮箱开放注册 — 简报

- 分支：`compliance/w4-register`（基于 `fix/admin-mfa-polish` @ `4955375`）
- worktree：`D:\MyNewWebProjects\azurekiln-oauth2-w4-register`
- 提交：`d1ecf6b` `feat(auth): close email registration for QFLI clients only`
- 未 push、未部署、未改动任何线上环境，未触碰 `D:\安全评估报告`。

## 需用户处理 / 关注事项（重要）

1. **无法从代码确认 qfli 客户端的真实 id 形态。** 仓库里没有任何硬编码的 QFLI client_id，也不存在「当前登录所属客户端」的 cookie/state 上下文（`/oauth2/authorize` 只是把 `client_id` 当 JWT audience 传给客户端）。
   实际形态只能在线上 `clients` 表确认，请核对该表里 QFLI 客户端的 id 是否真的以 `qfli` 开头。若不是，只需把 `services/qfli-integration.js` 的 `QFLI_CLIENT_PREFIX`（或 `isQfliClient` 实现）改成真实前缀，其余判定逻辑无需改动。
2. 由于注册接口没有可信的会话级客户端上下文，识别依据是**请求自带**的 `client_id`（body / query / HTTP Basic）。
   - 若 QFLI 的 App 在注册请求里不传 `client_id`，则该请求会被当作「无客户端场景」，注册仍然开放。
   - 后端 `/oauth2/register` 在无客户端时（`buildAuthorizationResponse` 返回 `/profile` 分支）本来就不校验 `client_id`；这是既有行为，本次未改动。
   - 如果要求「即使不传 client_id 也必须拦截」，需要另外约定一种服务端可信来源（例如按来源域名/来源 App 白名单），请确认是否需要补充。
3. 线上需要在 `clients` 表中确认至少存在一个 `qfli*` 客户端，否则前端 `/api/auth/config?client_id=...` 会因为 `clientId` 校验不到而走「非 QFLI」分支——不过我们的判定是**字符串前缀优先**，所以即使该 client 记录不存在，也能拦下来。
4. OIDC 建号路径的客户端上下文通过 `/api/v1/auth/oauth/oidc/login?client_id=...` 传入，并写入签名的 state cookie。如果 QFLI 走的是华为一键登录（`/api/v1/auth/oauth/huawei/quick-login`），那条路径属于「经华为账号建号」，本次**未拦截**，符合任务书口径。
5. 部署前请确认 `npm run init-db` 不需要执行：本次**无 schema 变更**（未改 `db/init.js`）。

## 识别与实现

### `isQfliClient`（`services/qfli-integration.js`）
```js
const QFLI_CLIENT_PREFIX = 'qfli';
function isQfliClient(candidate) {
  const id = typeof candidate === 'string' ? candidate : candidate?.id;
  return typeof id === 'string' && id.trim().toLowerCase().startsWith(QFLI_CLIENT_PREFIX);
}
module.exports.isQfliClient = isQfliClient;
module.exports.QFLI_CLIENT_PREFIX = QFLI_CLIENT_PREFIX;
```
只认字符串或 `{ id }` 记录；`null`/`undefined`/数字/`{clientId}` 一律 `false`，保证无客户端场景零影响。

### `server.js` 改点

| 位置 | 行为 |
| --- | --- |
| `GET /api/auth/config` | `registrationEnabled` 对 QFLI 客户端强制 `false`，新增 `registrationDisabledReason: 'oauth_only' \| ''`；其它字段不变。 |
| `POST /oauth2/register` | 在 `registration_enabled` 判断之后、**CAPTCHA 消费 / 邮箱验证码校验与计数 / 建号之前**返回 `403 { error:'forbidden', error_key:'auth.registration.oauth_only' }`。 |
| `POST /api/email-verification/send` | `purpose=register` 的请求在**写验证码行、发信、以及「邮箱已被注册」检查之前**返回同一 403（避免枚举已注册邮箱）。`hasUsernameField`（账号绑定首次设密码）与 `password_reset` / `login_gate` / `email_change` 不受影响。 |
| OIDC 回调建号（`findOrCreateOidcUser`） | 新增 `clientContextId` 入参；未知主体建号前若满足「请求携带的 `client_id` 是 QFLI」或「provider 配置的 `clientId` 是 QFLI」或「该 `client_id` 对应已登记的 QFLI 客户端记录」则抛错，回调以 `oidc_error=login_failed` 重定向，不产生 user/identity/session。已存在的身份匹配与绑号流程不变。 |
| `/api/v1/auth/oauth/oidc/login` | 把 `req.query.client_id` 写入签名 state cookie（`clientId` 字段），供回调建号判断。 |

客户端 id 来源合并顺序：body `client_id` → query `client_id` → HTTP Basic 客户端认证。任一命中即判定为 QFLI。

### 前端
- `public/js/pages/auth/login.js`：`/api/auth/config` 请求带上当前 OAuth `client_id`；`registrationEnabled=false` 时隐藏注册 tab 与分隔符，若正处于注册卡片则回退登录卡片；`setMode('register')` 在注册关闭时强制走 `login`；`registrationDisabledReason === 'oauth_only'` 时显示提示。
- `views/auth/login.html`：新增 `#oauthOnlyRegistrationNotice`（`hidden` 默认），文案走 `data-i18n`。
- `public/js/shared/i18n.js`：新增 `auth.registration.oauth_only`（zh / en / zh-TW）。

## 测试结果

全部通过（worktree 内本地执行）：

| 命令 | 结果 |
| --- | --- |
| `node --test tests/qfli-registration.test.js` | 6/6 通过 |
| `npm run check`（syntax + e2e 全量） | 334/334 通过（基线 328 + 新增 6） |
| `node tests/auth-feedback-browser.cjs` | 通过（含新增 `checkQfliRegistrationEntry`） |

### 新增 `tests/qfli-registration.test.js`（6 个用例）
1. `isQfliClient` 大小写/前后空格/记录形态/非字符串边界。
2. QFLI 注册验证码被拒（body / 大写 id / Basic 三种方式），`mails` 与 `emailVerificationCodes` 均为 0；`password_reset` 仍可发信；其它客户端仍可注册并发信；无客户端场景不变。
3. `/oauth2/register` 被拒发生在 CAPTCHA 消费与验证码尝试计数之前：`captchaAnswers` 为 0、`proof.attempts` 为 0、`consumed_at` 为 null、`users/sessions/authCodes/accessTokens/refreshTokens/loginLogs` 全空、无 Cookie。
4. 其它客户端 / 无 `client_id` 的注册行为逐字段不变。
5. `/api/auth/config`：QFLI（原文、大写、带前缀的已登记记录）→ `false` + `oauth_only`；其它客户端与匿名 → `true` + `''`；管理员全局开关仍以 `registrationEnabled:false` + 空 reason 体现；`captchaRegister` 等其它字段未被影响。
6. OIDC 回调：QFLI → `oidc_error=login_failed` 且零 user/identity/session；其它客户端与匿名 → 正常建号并跳 `/profile`。

### `tests/auth-feedback-browser.cjs` 新增 `checkQfliRegistrationEntry`
桌面 1440 与移动 390 两个视口 × 三种上下文（匿名 / `QfliStudio-Gateway` / `unrelated-partner-app`），走真实 `/oauth2/authorize`：
- QFLI：注册 tab `hidden`、注册卡片保持折叠、`#oauthOnlyRegistrationNotice` 可见且包含「华为账号」；强制把 tab 显形后点击仍回退到登录卡片。
- 匿名与其它客户端：注册 tab 可见，点击后注册表单正常展开。
- 断言无 `pageerror`；截图写入 `.artifacts/qfli-registration/`（已 gitignore）。

## 规格更新
- `.trellis/spec/backend/registration-policy.md`
  - Signatures 增补 `registrationDisabledReason`、`isQfliClient`、注册验证码发信路径。
  - Contracts 新增「Client-scoped email registration closure (QFLI)」小节：判定来源、四条被关闭的建号路径、执行顺序（早于 CAPTCHA/验证码/枚举检查）、与全局开关正交、明确**不得**下沉到 `User.create`/import/华为建号。
  - Validation & Error Matrix 增 5 行；Good/Bad 增客户端策略正反例；Tests Required 增两个测试文件；Wrong vs Correct 增一对。
- `.trellis/spec/backend/index.md`：Registration Policy 描述行同步。

## 未完成项及原因
- **无法从代码确认真实 qfli client_id**（见「需用户处理」第 1 条）。已按要求把判定收敛到单一 `isQfliClient`，改前缀即可。
- **无客户端上下文时的注册仍开放**。现有协议里没有可信的「当前客户端」来源；若合规口径要求「不传 client_id 也必须拦」，需要业务方先确认来源识别方案（第 2 条）。
- 未部署、未 push：按任务要求留给集成者/用户。
