# 设计

## 并行与集成
各 worker 在独立 git worktree（`../azurekiln-oauth2-w4-<名>`，分支 `compliance/w4-<名>`，基于 `fix/admin-mfa-polish` 当前 HEAD）实现并提交。集成者 p5 依次合并到分支 `compliance/gateway-w4`，解决冲突、跑全量测试。

## 客户端识别
QFLI 客户端：`client.id` 以 `qfli` 开头（不区分大小写）。抽成单一辅助函数 `isQfliClient(client|clientId)`，放在 `services/qfli-integration.js` 导出，供注册限制与注销接口共用（先完成者创建，后者复用）。

## 日志（任务 3）
- `login_logs` 新增 `source_port INT NULL`、`platform VARCHAR(64)`（client_id 或 web）、`login_type VARCHAR(32)`（password/huawei/oidc/register 等），迁移写进 `db/init.js` 并保持幂等。
- 端口：仅当 socket 对端属于 `RUNTIME.trustedProxies` 时读取反代设置的 `X-Real-Port`（校验 1–65535），否则用 `req.socket.remotePort`。IP 继续用 Express `trust proxy` 解析结果；不读 XFF 第一段。
- 留存：清理任务只删除 `created_at < now-365d` 的登录/注册日志（若当前无清理则不加更短的清理；如有更短清理需改为 365 天）。
- 更新 `.trellis/spec/backend/proxy-addresses.md`。

## 注销接口契约（任务 4，已发给 qflistudio-5d）
```
POST /oauth2/account/erase
Authorization: Basic base64(client_id:client_secret)   # 或 body client_id/client_secret
Content-Type: application/json
{ "user_id": "<网关用户ID，即 id_token sub>", "reason": "user_request", "request_id": "<可选，≤64，幂等/追踪用>" }
```
鉴权：client credentials；客户端须为 QFLI 客户端且拥有 scope `qfli_account_erase`。

成功 200：
```
{ "user_id": "...", "status": "deleted" | "already_deleted", "deleted_at": "ISO8601", "tokens_revoked": true }
```
错误（JSON `{error, error_description}`）：
| HTTP | error | 场景 |
|---|---|---|
| 400 | invalid_request | user_id 缺失/格式错误、reason/request_id 超长 |
| 401 | invalid_client | 客户端凭据缺失或错误 |
| 403 | access_denied | 客户端停用或非 QFLI 客户端 |
| 403 | insufficient_scope | 缺少 `qfli_account_erase` |
| 404 | user_not_found | 用户从不存在 |
| 409 | conflict | 同一用户注销正在进行 |
| 429 | rate_limited | 频率超限 |
| 500 | server_error | 内部错误，可重试（幂等） |

效果（单事务）：吊销该用户全部 access/refresh token、授权码、会话；删除外部身份绑定（华为等）、TOTP/认证器、邮箱验证码、应用使用记录；用户行保留为墓碑（status=deleted，清空 username→`deleted_<随机>`、email、phone、name、description、avatar、密码哈希等个人信息）；墓碑用户不可登录、不出现在 public-profile（404）。日志保留但去标识化：login_logs 中该用户的 username 改为 `deleted_user`，user_id 改为 HMAC-SHA256(服务端密钥, user_id) 截断值，IP/端口/时间/平台保留。注销后同一华为账号/手机号可重新注册为新账号。写一条 `admin_action` 审计日志（含 client_id、request_id）。

## 内容审核（任务 5）
依赖 `D:\MyNewProjects\azurekiln-moderation`（README 契约、`packages/client` SDK）。网关只在 `services/moderation.js` 薄封装 SDK 调用，用于 `/api/profile` 和 `/oauth2/profile` 的 name/description。命中返回 400 `content_rejected`。审核服务不可用时的策略按契约（契约未定则拒绝修改并返回 503）。服务地址/密钥走环境变量，加入 `.env.example` 与 `check-config`。
