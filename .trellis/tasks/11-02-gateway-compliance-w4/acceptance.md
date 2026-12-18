# W4 网关合规整改 · 验收记录

- 任务：`.trellis/tasks/11-02-gateway-compliance-w4`（来源 `docs/compliance/2026-11-网关整改任务.md`）
- 分支：`compliance/gateway-w4`（基线 `fix/admin-mfa-polish` @ `4955375`）
- 验收执行：2026-11-02，在本地主工作区
- 验收方式：**隔离 fixture**（内存数据库适配器 + 真实 Express HTTP 服务 + 本地 HTTP 上游桩），不使用线上数据库、线上账号或线上环境；未部署、未 push。
- 验收脚本：`.artifacts/w4-acceptance.cjs`（输出见 `.artifacts/w4-acceptance-output.log`）
- 结果：**12/12 通过**

## 环境与前提

| 项 | 值 |
| --- | --- |
| Node | v24.15.0（`engines` 要求 ≥22） |
| 数据库 | 内存适配器 `tests/support/memory-db.js`（真实 MySQL 语义未经线上验证，见「未完成项」） |
| 代理信任 | fixture 默认 `TRUST_PROXY=""`（不信任任何代理），用于验证伪造头无效 |
| 上游桩 | 本地 `http://127.0.0.1:<随机端口>`，严格实现华为 quick-login 官方 POST+JSON 契约、内容审核 SDK 契约 |
| 内容审核 SDK | `@azurekiln/moderation-client@0.1.0`（仓库内 `vendor/*.tgz`，已随部署包打包） |

---

## A1 没有手机号的华为账号无法建号（**仅 QFLI 客户端**）

> **范围变更（补充任务 a）**：本条最初对所有客户端生效，会破坏网关上其他接入应用的建号与登录。现按「不得影响网关上接入的其他应用」改为**只对 QFLI 客户端**（`client_id` 以 `qfli` 开头）生效；其他客户端与无 `client_id` 的页面登录恢复整改前行为。详细验收见 **A9**。下列三条拒绝场景现均以 QFLI 客户端身份复现。

- **方法**：本地华为上游桩分别返回三种「无可用手机号」身份（完全无号码 / `loginMobileValid=false` / 只有掩码号码），再以「已核验号码」身份对照；以 QFLI 客户端 `client_id` 调用真实 `/api/v1/auth/oauth/huawei/quick-login`。
- **结果**：通过
- **证据**：
  - 无号码 → `403` `huawei_verified_phone_required`
  - 号码无效 → `403` `huawei_verified_phone_required`
  - 仅掩码 → `403` `huawei_verified_phone_required`
  - 固定提示文案：`请使用已绑定手机号的华为账号`
  - 三次拒绝后 `users` 行数未增加（0）
  - 已核验号码对照 → `200`（证明桩与被测链路有效）
- **补充（A1b）skip 路径**：注入整改前遗留的无手机号待绑定凭据后调用 `/api/v1/auth/oauth/huawei/skip` → `403` `huawei_verified_phone_required`，且凭据被立即消费（`pendingHuaweiBindings` 中已删除），防止历史凭据重放。

## A2 qflistudio 客户端不能用邮箱注册新账号，其他应用不受影响

- **方法**：真实调用 `/api/email-verification/send`（`purpose=register`）与 `/oauth2/register`，分别使用 `qflistudio-gateway`、`QFLIStudio-Gateway`（大写）、`unrelated-partner-app`、以及无 `client_id` 四种场景。
- **结果**：通过
- **证据**：
  - `qfli`：发信 `403 forbidden`；注册 `403` `auth.registration.oauth_only`；**未创建账号**
  - 大写 `QFLI...`：注册 `403`（判定大小写不敏感）
  - 其他应用 `unrelated-partner-app`：发信 `200`，注册链路正常（`400` 为脚本未带 CAPTCHA，属既有校验），**账号已创建 = true**
  - 判定发生在 CAPTCHA 消费与邮箱验证码校验/计数之前（`tests/qfli-registration.test.js` 已逐项断言 `captchaAnswers`、`proof.attempts`、`consumed_at` 均未变）
- **补充（A2b）**：`GET /api/auth/config?client_id=…`
  - qfli → `registrationEnabled=false`、`registrationDisabledReason="oauth_only"`
  - 其他应用 → `registrationEnabled=true`、`registrationDisabledReason=""`

## A3 登录、注册日志包含 IP 和端口，保留期 365 天

- **方法**：真实密码登录后直接读取 `login_logs` 最新行；另以伪造请求头验证 IP 不被篡改；再以 364/366 天前的记录验证清理边界。
- **结果**：通过
- **证据**：
  - 日志行：`user_id=ec28f30f…`、`platform=web`、`login_type=password`、`ip=127.0.0.1`、`source_port=52028`、`created_at` 已写入
  - 注册路径：`tests/login-audit.test.js` 断言 `login_type=register`、`platform=web` 或 `client_id`
  - `RETENTION_DAYS=365`；364 天前记录保留、366 天前记录删除、删除条数 1

## A3b 伪造 `X-Forwarded-For` 不改变记录下来的 IP

- **方法**：登录请求同时伪造 `X-Forwarded-For: 198.51.100.99, 203.0.113.20`、`X-Real-IP: 198.51.100.88`、`X-Real-Port: 1234`。
- **结果**：通过
- **证据**：`login_logs.ip=127.0.0.1`（socket 真实地址）、`users.last_login_ip=127.0.0.1`、`source_port` 仍是真实 socket 端口而非伪造的 1234。
- **可信反代正向场景**（localhost Nginx 转发 → 记录真实客户端 IP、忽略更早伪造跳）：由 `tests/proxy-ip.test.js` 覆盖并通过。

## A4 注销接口可用：注销后无法登录，令牌失效

- **方法**：账号完成授权码换票（得到 `access_token` / `refresh_token` / 浏览器会话）后，用 QFLI client credentials 调用 `POST /oauth2/account/erase`，随后逐项复测。
- **结果**：通过
- **证据**：
  - `erase=200`，`status=deleted`，`tokens_revoked=true`
  - 重新登录 → `401`
  - `refresh_token` 换票 → `400`
  - `introspect(access_token).active` → `false`
  - 旧浏览器会话 `GET /api/profile` → `401`
  - 用户行 `status=deleted`（墓碑）
- **A4b 幂等与日志去标识化**：
  - 重复注销 → `200` `already_deleted`
  - 墓碑 `email=deleted_<32hex>@users.invalid`、`password=""`
  - 该用户 `login_logs` 改为 `username=deleted_user`、`user_id` 替换为 `HMAC-SHA256(JWT_SECRET, "account-erasure:"+id)` 截断值（示例 `d3ae37f5…`），**IP、源端口、时间保留**
- **A4c 鉴权边界**：
  - 非 `qfli` 前缀客户端（持有 `qfli_account_erase` scope）→ `403 access_denied`
  - `qfli` 客户端但无 `qfli_account_erase` scope → `403 insufficient_scope`
  - 两种拒绝下目标账号均未被删除

## A5 昵称、简介命中敏感词时被拦截

- **方法**：
  1. 包装真实 `moderation.assertProfileUpdates` 观察调用，并在未配置审核服务时调用 `PUT /api/profile`。
  2. 真实 SDK 命中/人工审核决策由 `tests/moderation-sdk.test.js` 用真实 `@azurekiln/moderation-client` + 本地 HTTP 服务桩验证。
- **结果**：通过
- **证据**：
  - `PUT /api/profile` 修改昵称时，审核入口被调用 1 次，传入字段 `["name"]`（简介同理走 `description`）
  - 未配置审核服务 → `503 moderation_unavailable`，提示 `审核服务暂不可用`，资料未被写入
  - 真实 SDK `block` / `review` → `400 content_rejected`，且响应不泄露 `reviewId`、命中词 ID、提交原文或 API key（`tests/moderation-sdk.test.js`：4/4 通过）
- **A5b 头像**：`views/account/profile.html` 无文件上传控件、无 `avatar` 输入字段（网关无图片上传实现，按要求关闭手动头像输入）；`services/moderation.js` 只 `require('@azurekiln/moderation-client')`，不含本地词库或审核算法。

## A6 测试全部通过

| 命令 | 结果 |
| --- | --- |
| `npm run check:syntax` | 通过（117 files） |
| `npm run check`（syntax + e2e 全量 API 测试） | **388 / 388 pass，0 fail** |
| `npm run check:browser` | 12 个套件中 **11 个通过**；`icon-font-loading-browser.cjs` 失败（见下） |
| `node .artifacts/w4-acceptance.cjs` | **12 / 12 通过** |

**关于 `icon-font-loading-browser.cjs` 失败**：断言 `warm navigation uses the actual cached font bytes`。
已在基线 `4955375`（未合并任何 W4 分支）上单独复现，**同样失败** → 属既有问题，非本次整改引入。本次改动未触及字体/图标资源（`public/assets` 未被修改）。

## A7 提交信息符合规范且没有署名

- **方法**：`git log 4955375..HEAD` 全量导出 `%B`，检索 `Co-Authored-By`、`Co-authored-by`、`Generated with`、`claude`、`Codex`、`Anthropic`、`OpenAI`。
- **结果**：通过（`NONE FOUND`）
- **证据**：11 条提交全部为 Conventional Commits（`feat(...)` / `fix(...)` / `merge: ...`），无任何 trailer 或生成标记。

## A8 已部署到线上

- **结果**：**未执行（未完成）**
- **说明**：本次任务明确要求「不要部署或改动任何线上环境」，仅生成本地部署包 `dist/azurekiln-oauth2.zip`（83 文件，`build-deploy` 校验通过）。线上部署与线上复测列为用户事项。

---

## 与任务书验收项的对照

| 任务书验收条目 | 本记录对应 | 结果 |
| --- | --- | --- |
| 没有手机号的华为账号无法建号 | A1 / A1b | 通过 |
| qflistudio 客户端不能用邮箱注册新账号 | A2 / A2b | 通过 |
| 其他应用不受影响 | A2 / A2b / A4c | 通过 |
| 登录、注册日志包含 IP 和端口 | A3 | 通过 |
| 日志保留期 365 天 | A3c | 通过 |
| 伪造 `X-Forwarded-For` 不改变记录 IP | A3b | 通过 |
| 注销接口可用：注销后无法登录、令牌失效 | A4 / A4b / A4c | 通过 |
| 昵称、简介命中敏感词时被拦截 | A5 | 通过（真实词库待审核服务侧配置） |
| 测试全部通过 | A6 | 通过（浏览器字体套件为基线既有失败） |
| 提交信息符合规范且没有署名 | A7 | 通过 |
| 已部署到线上 | A8 | 未执行（任务禁止部署） |

---

## A9 其他应用华为登录不受影响（补充任务 a）

- **背景**：任务1 最初把「华为必须有已核验手机号」实施为对**所有**客户端生效，会破坏网关上除 QFLI 之外的接入应用的建号与登录。按「不得影响网关上接入的其他应用」，该要求改为只对 QFLI 客户端生效。
- **方法**：
  - 提交 `abb907a` `fix(auth): scope the Huawei phone requirement to QFLI clients`。判定函数 `requiresVerifiedHuaweiPhone(clientId)` 依据**本次华为请求的 `client_id`**：空 `client_id` 不算 QFLI；否则用 `services/qfli-integration.js` 的 `isQfliClient` 查字符串前缀与已登记客户端记录（与任务2 注册限制同一判定）。判定结果写进待绑定条目 `requireVerifiedPhone`，`/skip`、`/bind` 复用，避免两个阶段结论不一致。
  - 运行 `node --test tests/huawei.test.js`，逐条核对 QFLI 与非 QFLI 两侧的用例。
- **结果**：通过。QFLI 侧保持拒绝（无号码 / 未核验 / 仅掩码 / link intent / 存量无手机号身份 / 历史待绑定凭据），非 QFLI 侧恢复到整改前行为。
- **证据**：`tests/huawei.test.js` **61 / 61 pass，0 fail**，其中非 QFLI 回归用例如下（均通过）：

| 用例 | 断言的行为 |
| --- | --- |
| 其他客户端无手机号时仍可 skip 建号 | 普通 client 拿到 `binding_required`，`/skip` 建号成功并走正常授权码交接，且不伪造手机号 |
| 无 client_id 的网关页面登录仍可无手机号 skip 建号 | 页面登录无 `client_id`，`/skip` 建号并下发 7 天会话 Cookie |
| 其他客户端无手机号时仍可 bind 到已登录账号 | 普通 client 用已有账号的 bearer token 完成绑定 |
| 其他客户端的存量无手机号华为账号可以照常登录 | 存量无手机号身份连续两次登录都命中同一账号 |
| 无 client_id 的存量无手机号华为账号可以照常登录 | 页面登录同上 |
| 同一待绑定凭据在其他客户端下不受手机号闸门影响 | `requireVerifiedPhone: false` 的待绑定条目照常绑定 |

- **同时新增的 QFLI 侧护栏用例**（同一套件内，均通过）：QFLI 客户端无号码不签发待绑定凭据、三种拒绝形态、link intent 被拒且不写身份、存量无手机号身份仍被拒且不写成功日志、历史待绑定凭据被 `/skip` 与 `/bind` 双重拒绝。
- **全量门禁**：`npm run check` **394 / 394 pass，0 fail**；`npm run build:deploy` 通过（83 文件）。
- **真实 MySQL 验证**（补充任务 a 要求，本机 WSL `qfli-terminal-test` 内安装 MySQL 8.0.46 执行）：
  - `npm run init-db` 在空库上成功，重复执行幂等 → 24 / 24 项通过。
  - 登录日志实测写入：`ip=127.0.0.1`、`source_port=61970`、`platform=<client_id>`、`login_type=password`、`created_at` 为本次时间（10 / 10 项通过）。
  - 注销流程实测：非 QFLI 客户端被拒 403、不存在用户 404、正常注销 200 `deleted`、`tokens_revoked=true`、墓碑 `status=deleted` 且昵称/邮箱被清除、重复注销 `already_deleted`。
  - 华为流程实测：不可达上游返回 502 `huawei_upstream_error` 且零建号；提供方配置持久化。
  - **过程中发现并修复一个阻塞级缺陷**：`db/init.js` 用 `SHOW COLUMNS ... LIKE ?` 探测列，MySQL 8.0 不接受该占位符（`ER_PARSE_ERROR`，`query()` 与 `execute()` 都一样），导致**全新库上 `npm run init-db` 直接失败**，W4 的新表根本建不出来。已改为查 `information_schema.COLUMNS`（参数化，不拼标识符），并同步 `tests/schema.test.js` 的桩。该缺陷在基线 `4955375` 上就存在，非 W4 引入。
- **未覆盖**：「伪造 `X-Forwarded-For` 不改变记录 IP」的真实 MySQL 场景未在本机复现为对抗用例——验证进程本身在 `127.0.0.1`（属 `TRUST_PROXY` 白名单），采信该头是**预期行为**；不可信来源的伪造由 `tests/proxy-ip.test.js` 单元用例覆盖（11 / 11 通过）。

