# 集成与验收简报（integrate）

- 日期：2026-11-02
- 角色：集成与验收者（主工作区 `D:\MyNewWebProjects\azurekiln-oauth2`，未建 worktree）
- 分支：`compliance/gateway-w4`（从 `fix/admin-mfa-polish` @ `4955375` 创建）
- 未 push、未部署、未改动任何线上环境、未修改 `D:\安全评估报告`

## 1. 全部提交（短哈希 + 提交信息）

| 短哈希 | 提交信息 | 来源 |
| --- | --- | --- |
| `b889200` | `feat(auth): require a verified Huawei phone for account creation and binding` | `compliance/w4-huawei` |
| `da6a02e` | `feat(audit): record login platform, type, IP and source port for 365 days` | `compliance/w4-logs` |
| `4481d00` | `feat(auth): add permanent QFLI account erasure` | `compliance/w4-erase` |
| `d1ecf6b` | `feat(auth): close email registration for QFLI clients only` | `compliance/w4-register` |
| `52d740b` | `feat(profile): integrate shared content moderation` | `compliance/w4-moderation` |
| `62da25c` | `merge: integrate login and registration audit logging` | 集成合并 |
| `8c5b39d` | `merge: require verified Huawei phone for account creation` | 集成合并 |
| `8d5262e` | `merge: close email registration for QFLI clients` | 集成合并 |
| `be1a05c` | `merge: add QFLI permanent account erasure` | 集成合并（解决冲突） |
| `4c04ff5` | `merge: integrate shared content moderation` | 集成合并（解决冲突） |
| `0fdcc7b` | `fix(integration): align QFLI detection and login log test adapter after merges` | 集成修复 |

**署名检查**：对 `4955375..HEAD` 全部提交执行 `git log --format='%B'` 检索 `Co-Authored-By` / `Co-authored-by` / `Generated with` / `claude` / `Codex` / `Anthropic` / `OpenAI` → **NONE FOUND**。

合并后总改动：46 files changed, 3039 insertions(+), 356 deletions(-)。

## 2. 合并冲突与解决

| 文件 | 冲突性质 | 解决 |
| --- | --- | --- |
| `services/qfli-integration.js` | register 与 erase 各自定义了 `isQfliClient`；moderation 另加 `moderation` 引用 | 统一为单一实现（前缀 `qfli`，大小写不敏感，**不 trim**），同时保留 `erasedLogUserId` 引用与 `moderation` 引用；导出 `isQfliClient` + `QFLI_CLIENT_PREFIX` |
| `db/init.js` | logs 新增三列 vs erase 的 `MODIFY detail VARCHAR(1024)` | 两者并存，保持幂等（`ensureColumn` + `MODIFY`） |
| `server.js` | `recordLoginLog` 内部：logs 的 IP/端口/平台/类型 vs erase 的墓碑去标识化 + 生命周期锁 | 合并为一份实现：`write()` 保留 `source.ip` / `sourcePort` / `platform` / `loginType` 与墓碑匿名化逻辑，并在 `Authenticator.withUser` 锁内写入 |
| `tests/schema.test.js` | schema 版本与断言写法 | 采用 `SCHEMA_VERSION = 8`，同时保留 logs 三列断言与 erase 的 schema 断言 |
| `.trellis/spec/backend/index.md` | 两份新 spec 条目 | 同时登记 Account Erasure 与 Profile Moderation |

### 合并后暴露的两个真实集成缺陷（已在 `0fdcc7b` 修复）

1. **`isQfliClient` 语义冲突**：register 分支用 `id.trim().toLowerCase().startsWith('qfli')`，erase 分支用 `/^qfli/i`（不 trim）。合并后 `' qfli'` 被判为 QFLI 客户端，导致 `tests/account-erasure.test.js` 的严格断言失败。统一为不 trim 的前缀判定（带前导空白的 id 不是已登记客户端），并同步修订 `tests/qfli-registration.test.js` 的期望值。
2. **内存 DB 适配器 `INSERT INTO login_logs` 列清单不匹配**：logs 分支把写入扩为 10 列（含 `source_port/platform/login_type`），erase 分支的注销审计只写 7 列基础列，适配器只认 10 列 → 注销全部走 500。改为按实际列名解析 INSERT，缺省列补 `null`。

### 依赖安装

`compliance/w4-moderation` 新增依赖 `@azurekiln/moderation-client`（`file:vendor/azurekiln-moderation-client-0.1.0.tgz`）。合并后需重装依赖，已执行 `npm ci --ignore-scripts`。

## 3. 测试结果

| 命令 | 结果 |
| --- | --- |
| `npm run check:syntax` | 通过（117 files） |
| `npm run check`（syntax + 全量 API 测试） | **388 / 388 pass，0 fail** |
| `npm run check:browser` | 12 套件中 **11 通过**；`icon-font-loading-browser.cjs` 失败 |
| 验收脚本 `node .artifacts/w4-acceptance.cjs` | **12 / 12 通过** |
| `npm run build:deploy` | 通过，ZIP 83 files，前后归档校验一致 |

### 关于 `icon-font-loading-browser.cjs` 失败

断言 `warm navigation uses the actual cached font bytes`。已 `git switch --detach 4955375`（基线，未合并任何 W4 分支）单独复现 → **同样失败**。属既有问题，非本次整改引入；本次未触及 `public/assets`（字体/图标资源）。

通过的 11 个套件：`browser-smoke`、`account-bindings-browser`、`auth-feedback-browser`（含新增 QFLI 隐藏注册入口检查）、`account-first-login-browser`、`session-duration-browser`、`login-email-gate-browser`、`user-import-upload-browser`、`password-mfa-browser`、`multi-authenticator-browser`、`turnstile-browser`、`user-table-sort-browser`。

## 4. 验收执行

逐条验收记录见 `.trellis/tasks/11-02-gateway-compliance-w4/acceptance.md`（每条的**方法 / 结果 / 证据**）。摘要：

| 验收项 | 结果 |
| --- | --- |
| 没有手机号的华为账号无法建号 | PASS（3 种无手机号身份均 403 且零写入；skip 路径同样拒绝并消费凭据） |
| qflistudio 客户端不能用邮箱注册 | PASS（发信与注册均 403，未建号） |
| 其他应用不受影响 | PASS（发信/注册/`/api/auth/config` 行为不变） |
| 登录注册日志含 IP + 源端口 | PASS（`user_id/platform/login_type/ip/source_port/created_at` 齐全） |
| 日志保留 365 天 | PASS（364 天保留、366 天删除） |
| 伪造 XFF 不改变记录 IP | PASS（记录 socket 真实地址，伪造端口未采用） |
| 注销后无法登录、令牌失效 | PASS（登录 401 / refresh 400 / introspect inactive / 旧会话 401 / 墓碑） |
| 注销幂等 + 日志去标识化 | PASS（`already_deleted`；`deleted_user` + HMAC 截断 id，IP/端口/时间保留） |
| 注销鉴权边界 | PASS（非 QFLI → 403 access_denied；缺 scope → 403 insufficient_scope） |
| 昵称/简介命中敏感词被拦截 | PASS（走审核 SDK；真实 `block/review` → 400 content_rejected；不可用 → 503） |
| 头像 | PASS（无上传实现，手动头像输入已关闭） |
| 提交信息规范且无署名 | PASS |
| 已部署线上 | **未执行**（任务禁止部署） |

## 5. 打包结果

- 产物：`dist/azurekiln-oauth2.zip`（347,505 字节，**83 files**）
- 前一份归档已保留：`.artifacts/deployment-backups/azurekiln-oauth2-2026-11-02T00-55-01-807Z.zip`
- 已确认包内包含关键新文件：`services/request-source.js`、`services/account-erasure.js`、`services/moderation.js`、`services/qfli-integration.js`、`vendor/azurekiln-moderation-client-0.1.0.tgz`、`package.json`、`package-lock.json`、`.env.example`、`db/init.js`、`public/js/pages/admin/security.js`、`views/admin/security.html`、`views/auth/login.html`、`views/account/profile.html`
- `build-deploy` 已完成 HTML/CSS 资源引用校验与前后归档一致性校验
- **未上传、未部署**

## 6. 需用户处理事项

1. **部署（P0）**：按现有通道上传 `dist/azurekiln-oauth2.zip` 并发布。本任务明确禁止部署，未执行。
2. **数据库迁移（P0，部署前）**：线上执行一次 `npm run init-db`（幂等）。需补齐：
   - `login_logs.source_port / platform / login_type`
   - `users.status`、`users.deleted_at`
   - `login_logs.detail` 扩至 `VARCHAR(1024)`
   - schema 版本升至 8
   注意：本次一并修复了 `query()` 应改 `execute()` 的既有缺陷，**不会再重复执行历史 ALTER/ADD INDEX**。
3. **Nginx 反向代理（P0，否则端口记不到真实客户端端口）**：
   ```nginx
   proxy_set_header X-Real-IP   $remote_addr;
   proxy_set_header X-Real-Port $remote_port;
   proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
   ```
   并确认 `TRUST_PROXY` 覆盖 Nginx 来源地址（缺省 `127.0.0.1/32,::1/128` 已覆盖宝塔本机反代；容器/异地需显式添加）。
4. **QFLI 客户端配置（P0）**：
   - 核对线上 `clients` 表中 QFLI 客户端 id **是否真以 `qfli` 开头**。若不是，只需改 `services/qfli-integration.js` 的 `QFLI_CLIENT_PREFIX`（注册限制与注销接口共用该判定），其余逻辑无需改动。
   - 给 QFLI 服务端客户端追加 scope `qfli_account_erase`（保留原 scopes）。注销接口使用 client credentials，不接受 bearer token。
5. **内容审核服务配置（P0）**：审核服务部署后提供网关专用 `appId` 与 ≥32 字符 API key，设置 `MODERATION_BASE_URL`、`MODERATION_APP_ID`、`MODERATION_API_KEY`。生产地址须 HTTPS（或本机 loopback HTTP）；含密钥的文件不进部署包。
6. **审核策略配置**：在审核服务侧为网关租户配置词库与 `profile_name` / `profile_description` 场景策略。`review` 决策在网关侧同样拒绝发布。
7. **线上存量数据核查**：整改前允许无手机号建号，这类账号现在无法登录。建议排查：
   ```sql
   SELECT u.id, u.username, u.created_at FROM users u
   JOIN user_identities i ON i.user_id = u.id
   WHERE u.phone_e164 IS NULL;
   ```
   由用户决定补绑手机号或人工清理。
8. **对外口径同步**：qflistudio 及其他接入应用若硬编码了「跳过建号」入口需一并移除；新错误码 `huawei_verified_phone_required` 建议在应用侧映射为直白引导文案。
9. **通知对接方**：注销接口契约已冻结（见 `design.md`），路径 `POST /oauth2/account/erase`，需同步给 `qflistudio-5d`（W2 调用方）与 `claude-df`（复测方）。
10. **线上复测**：部署后需在真实环境复测 A1–A5（本记录全部基于隔离 fixture）。

## 7. 未完成项

1. **线上部署与线上复测**（A8）——任务明确禁止，未执行。
2. **真实 MySQL 验证**：所有测试使用内存适配器；命名锁、事务回滚、唯一键竞态、`GET_LOCK` 语义未经真实数据库验证，须在用户授权的数据库环境执行迁移并复测。
3. **浏览器字体套件 `icon-font-loading-browser.cjs` 失败**——基线既有问题，非本次引入，未修复（不在 W4 范围）。
4. **QFLI 真实 client_id 形态无法从代码确认**——需线上 `clients` 表核对（见用户事项 4）。
5. **`login_type` 由日志 `detail` 文本推断**——华为/OIDC 分支若改动 detail 文案，分类可能退化；建议后续改为显式传参（`recordLoginLog({ loginType })` 已支持）。
6. **无 `client_id` 的注册仍开放**——现有协议无服务端可信的「当前客户端」来源；若合规口径要求「不传 client_id 也必须拦」，需先确认识别方案。
7. **worktree 日志/截图**：各 worker 在 worktree 内的 `.artifacts` 产物随 worktree 删除（worktree 已 `remove --force`，分支全部保留）。

## 8. 清理结果

```
git worktree list
D:/MyNewWebProjects/azurekiln-oauth2  0fdcc7b [compliance/gateway-w4]

git branch --list "compliance/*"
* compliance/gateway-w4
  compliance/w4-erase
  compliance/w4-huawei
  compliance/w4-logs
  compliance/w4-moderation
  compliance/w4-register
```

5 个 worker worktree 已全部移除（移除前确认无未提交改动），对应分支保留。主工作区当前位于 `compliance/gateway-w4`，仅有未跟踪的 `.trellis/tasks/11-02-gateway-compliance-w4/` 与 `docs/compliance/`（任务资料，未纳入代码提交）。

## 9. c 处理：合并提交信息改写为 git 默认格式

- 时间：2026-11-02（补办，分支未 push，可安全改写历史）
- 备份标签：`w4-backup-before-c` → 原 `0fdcc7b`
- 做法：从 `fix/admin-mfa-polish`（`4955375`）重建 `compliance/gateway-w4`，按原顺序重新执行 `git merge --no-ff --no-edit`（logs → huawei → register → erase → moderation），冲突文件用 `git checkout <原合并提交> -- <文件>` 取回原合并结果，最后 `git cherry-pick 0fdcc7b`。
- 合并信息：全部改为 git 默认格式 `Merge branch 'compliance/w4-<名>' into compliance/gateway-w4`。

### 新提交列表

| 短哈希 | 提交信息 |
| --- | --- |
| `822e08c` | `Merge branch 'compliance/w4-logs' into compliance/gateway-w4` |
| `30803b8` | `Merge branch 'compliance/w4-huawei' into compliance/gateway-w4` |
| `aa1ca23` | `Merge branch 'compliance/w4-register' into compliance/gateway-w4` |
| `b8e0e1b` | `Merge branch 'compliance/w4-erase' into compliance/gateway-w4` |
| `20f8213` | `Merge branch 'compliance/w4-moderation' into compliance/gateway-w4` |
| `1c1efbc` | `fix(integration): align QFLI detection and login log test adapter after merges` |

底层 5 个 worker 提交哈希不变：`b889200`、`da6a02e`、`4481d00`、`d1ecf6b`、`52d740b`。

### 冲突处理（结果与原合并一致）

| 重新合并 | 冲突文件 | 取回来源 |
| --- | --- | --- |
| erase | `db/init.js`、`server.js`、`services/qfli-integration.js`、`tests/schema.test.js` | `be1a05c` |
| moderation | `.trellis/spec/backend/index.md`、`services/qfli-integration.js` | `4c04ff5` |

### 校验

| 校验项 | 结果 |
| --- | --- |
| `git diff w4-backup-before-c HEAD` | **空**（`git diff` 无任何输出） |
| tree 哈希对比 | `w4-backup-before-c^{tree}` = `HEAD^{tree}` = `4ffe03e90a1c59fe10fae662a809483a20c65512` |
| 署名检查（`4955375..HEAD`，检索 `Co-Authored-By` / `Co-authored-by` / `Generated with` / `claude` / `Codex` / `Anthropic` / `OpenAI`） | **NONE FOUND** |
| `npm run check` | **388 / 388 pass，0 fail**（syntax 117 files；`deploy-package` 测试未因缺 zip 失败，`dist/azurekiln-oauth2.zip` 已存在） |

- 未 push、未部署、未改动任何线上环境。
- `dist/azurekiln-oauth2.zip` 为改写前的同一份树产物（tree 哈希一致，故包内容无变化）。
- 备份标签 `w4-backup-before-c` 保留，确认无误后可执行 `git tag -d w4-backup-before-c` 删除。
