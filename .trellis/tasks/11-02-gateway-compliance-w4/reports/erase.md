# 任务 4：统一账号永久注销简报

日期：2026-11-02。范围仅为任务 4；遵循已冻结的 `design.md` 契约。

## 提交

- `4481d00` — `feat(auth): add permanent QFLI account erasure`
- 完整哈希：`4481d0018dcf7890b60e3f22bf01d72a321dd1e7`
- 分支：`compliance/w4-erase`
- 独立 worktree：`D:\MyNewWebProjects\azurekiln-oauth2-w4-erase`
- 基线：`fix/admin-mfa-polish` / `4955375`。
- 提交仅包含本任务 16 个代码、测试和规范文件；提交信息无署名或生成标记。

## 改动

- 实现 `POST /oauth2/account/erase`，复用 Basic/body client credentials，要求客户端启用、`client.id` 以 `qfli` 开头（大小写不敏感）并具有 `qfli_account_erase` scope。自行在 `services/qfli-integration.js` 导出 `isQfliClient`，保留原 installer API，供任务 2 集成时合并复用。
- 成功响应为 `{user_id,status,deleted_at,tokens_revoked:true}`；重复请求返回 `already_deleted` 和原删除时间。实现全部冻结错误码：400/401/403/404/409/429/500。
- 单连接、单事务清除账号个人信息，保留 `status=deleted` 墓碑；原邮箱替换为随机内部占位邮箱以满足现有非空唯一约束，密码哈希清空。清除手机号、姓名、简介、头像、历史登录 IP、TOTP/恢复码等。
- 删除目标账号在所有应用的 access/refresh token、授权码、会话、外部身份、认证器、邮箱验证码/持久化 MFA 证明和应用使用记录。注销后原华为身份及手机号可创建不同 ID 的新账号。
- 法定登录日志保留，账号标识替换为 `deleted_user` 和 `HMAC-SHA256(JWT_SECRET, 'account-erasure:' + user_id)` 前 36 位十六进制值；清除该用户的 user agent/detail，保留 IP、源端口、时间、平台等字段。兼容旧匿名失败日志及历史管理员详情的 255 字符截断和字面通配符。新增管理员目标审计使用 HMAC 标识，防止晚到请求恢复用户名。
- 在事务内写一条含完整 `client_id`、`request_id` 的 `admin_action`；失败整体回滚。墓碑防更新/硬删除，保证持久幂等。
- 与现有账号生命周期锁共用命名锁，注销采用非阻塞获取并返回 409；最终登录、授权码和 refresh 换票重新检查账号。补充晚到身份、验证码、会话、令牌写入与日志保护，避免注销后重新产生个人信息或凭据。
- 独立限流：每 IP 120 次/分钟、每已鉴权客户端 30 次/分钟，返回 `rate_limited` 和 `Retry-After`；不占用其他应用的普通登录限流桶。大小写/尾斜杠路径使用相同保护。
- Schema v8：新增 `users.status`、`users.deleted_at DATETIME(3)`，`login_logs.detail` 扩为 `VARCHAR(1024)`。仅显式初始化迁移，启动不自动改库。
- 新增 `.trellis/spec/backend/account-erasure.md` 并登记至 `backend/index.md`。无新增依赖、第三方服务或密钥。

## 测试结果

以下最终结果全部通过，退出码均为 0：

| 命令 | 结果 |
| --- | --- |
| `node --test tests/account-erasure.test.js tests/schema.test.js tests/app-usage.test.js` | 28/28；其中注销专项 19 项 |
| `node --test tests/huawei.test.js` | 49/49 |
| `npm run check` | 语法/脚本引用检查 111 文件通过；全量测试 347/347 通过 |
| `git diff --check HEAD`（提交前） | 通过 |

覆盖注销后无法登录/发现账号、旧会话失效、access/refresh introspect inactive、refresh 失败、未消费授权码失效、public-profile 404、同账号重试、完整错误码矩阵、事务失败回滚及重试、确定性并发 409、延迟登录/换票/日志交错、长审计字段、限流隔离、其他用户与 machine token 不受影响、原华为账号及手机号重新注册。

独立复审已完成，发现的历史截断审计日志遗漏已修复并有先失败后通过的回归证据。既有 CAS/华为并发测试仍保留实际交错及持久化断言，已适配新增的删除状态 SQL 条件。

## 需用户或集成者处理

1. 合并 `compliance/w4-erase`；与任务 2 统一 `isQfliClient` 同名导出，与任务 3 合并 `db/init.js` 的 schema/version 及日志变更，与其他 worker 协调 `server.js` / `qfli-integration.js` 冲突。
2. 在用户控制的集成/上线流程中，给指定启用的 QFLI 客户端追加 `qfli_account_erase`，保留原 scopes。调用仍使用 client credentials，不接受 bearer token 代替。
3. 在用户授权的数据库环境显式执行迁移（`npm run init-db`），验证真实 MySQL 命名锁、事务和重复迁移，再与 QFLI W2 联调。当前测试均使用隔离内存适配器和本地模拟的身份/邮件服务，没有连接线上数据库。

## 未完成项与边界

- 本 worker 的实现、规范、要求的测试与提交均已完成，无已知待修复缺陷。
- 真实 MySQL 验证、跨分支集成、线上联调和部署未执行，留给用户控制的后续流程。
- 未 push，未部署，未改动任何线上环境，未访问或修改 `D:\安全评估报告`。
- 主工作区仍为 `fix/admin-mfa-polish` / `4955375`；除本简报外，未修改其代码或任务契约。独立 worktree 保留供集成；其中复制的任务/合规资料未纳入代码提交。
