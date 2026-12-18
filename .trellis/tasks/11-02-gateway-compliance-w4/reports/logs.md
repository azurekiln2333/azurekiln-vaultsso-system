# Worker 简报：任务3 登录/注册审计日志（logs）

分支 `compliance/w4-logs`，基线 `fix/admin-mfa-polish` @ 4955375。
工作目录 `../azurekiln-oauth2-w4-logs`（独立 worktree，未 push、未部署）。

## 提交

| 短哈希 | 提交信息 |
| --- | --- |
| `da6a02e` | `feat(audit): record login platform, type, IP and source port for 365 days` |

无任何署名行（无 `Co-Authored-By`、无 `Generated with`）。10 files changed, 552 insertions(+), 51 deletions(-)。

## 改动

### 新增 `services/request-source.js`（可信代理与源端口）

导出 `readRequestSource(req, trustedProxies)` → `{ ip, port, proxy }`、`isTrustedProxy`、`normalizePort`、`normalizeIp`、`compileProxyEntry`。

| socket 对端 | IP 来源 | 端口来源 |
| --- | --- | --- |
| 属于 `TRUST_PROXY` 的可信反代 | `req.ip`（Express trust proxy 逐跳回溯） | `X-Real-Port`（须为 1–65535 整数），否则 `req.socket.remotePort` |
| 不可信 / 直连客户端 | `req.ip`（即 socket 地址） | 仅 `req.socket.remotePort`，**忽略** `X-Real-Port` |

- **不读 `X-Forwarded-For` 首段**，`X-Real-IP` 也不作为 IP 来源（IP 继续由 Express trust proxy 决定）。
- CIDR 判定自行实现（IPv4 / IPv6 / `::ffff:a.b.c.d` 映射地址），因为不新增依赖；与 `config/runtime.js` 的 `TRUST_PROXY` 解析规则一致，端口 1–65535 之外或非数字一律丢弃并回退 socket 端口。

### `server.js`

- `getClientSource(req)` / `getClientSourcePort(req)` 委托给 `readRequestSource`。
- `recordLoginLog()` 新增写入 `source_port`、`platform`、`login_type`；`ip` 取自 `readRequestSource().ip`。
- `resolveLoginPlatform(req, username)`：`req.body.client_id` → `req.query.client_id` → 用户名 `oauth-client:` 前缀 → `req.authSession.client_id` → `X-Client-Id`，都没有则记 `web`。
- `resolveLoginType(result, detail)`：`register` → `register`；`admin_action` → `admin`；detail 含 huawei → `huawei`；含 oidc / "External identity" → `oidc`；其余 `password`。
- `bootstrap()` 的 60s 清理 join 了 `LoginLog.deleteExpired()`。
- `GET /api/admin/security/logs` 返回新增 `userId`、`sourcePort`、`platform`、`loginType` 字段（原有字段不变，向后兼容）。

### `models/LoginLog.js`

- `create()` 支持 `platform` / `loginType` / `sourcePort`，端口经 `normalizeSourcePort` 归一化。
- 新增 `deleteExpired(now)`：只删除 `created_at < now - 365d` 的记录（无更短清理、不做去标识化），返回删除行数。
- 导出常量 `RETENTION_DAYS = 365`、`RETENTION_MS`；`RESULTS` 结果白名单。
- `findRecent` / `findRecentByUserId` 的列清单加入 `source_port, platform, login_type`。

### `db/init.js`（幂等迁移）

- `CREATE TABLE login_logs` 增加 `source_port INT NULL`、`platform VARCHAR(64) DEFAULT NULL`、`login_type VARCHAR(32) DEFAULT NULL`。
- 对既有库用 `ensureColumn` 逐列补齐（`AFTER ip` / `AFTER source_port` / `AFTER platform`），重复执行无副作用。

**另外修复了一个会改变迁移行为的既有缺陷**：`ensureColumn` / `ensureUsersRoleColumn` / `ensureIndex` 原先使用 `connection.query('SHOW COLUMNS ... LIKE ?')`。mysql2 的 `query()` 不做占位符代入，`?` 会被原样发出，因此每次都返回空结果 —— 这意味着**此前每次 `npm run init-db` 都会重新执行所有 ALTER/ADD INDEX**。已改为 `connection.execute()`，并新增测试证明第二次迁移不再产生任何 `ALTER TABLE login_logs`。

### 管理后台

- `views/admin/security.html`：日志面板加一行字段说明（用户ID、登录平台、登录类型、IP、源端口、时间；留存 365 天），脚本版本号更新为 `20261102-log-audit-1`。
- `public/js/pages/admin/security.js`：每条日志显示「平台 · 登录类型」、`IP:源端口`、时间；新增 `LOGIN_TYPE_LABELS` 映射。

### 测试

- 新增 `tests/login-audit.test.js`（8 例）：
  1. 密码登录成功记录 userId / platform=web / loginType=password / IP / 真实 socket 源端口（1–65535）/ 时间；
  2. 网页注册记录新账号 userId / platform=web / loginType=register / IP / 端口；
  3. 带 `client_id`+`redirect_uri`+PKCE 的应用注册把 client_id 记为 platform；
  4. **伪造 `X-Forwarded-For` + `X-Real-IP` + `X-Real-Port` 时记录的 IP 仍是 socket 地址，且 `source_port` 不等于伪造的 1234**（同时校验 `users.last_login_ip`）；
  5. 单测 `readRequestSource`：可信对端接受 `X-Real-Port=54321`、不可信对端忽略它、非法端口（70000/0/65535+/非数字）回退 socket 端口；
  6. 单测 CIDR 匹配：IPv4 / IPv6 `::1` / `::ffff:127.0.0.1` / `/8` 网段 / 空列表；
  7. 留存：364 天前的记录保留、366 天前的删除，`RETENTION_DAYS === 365`；
  8. 管理后台日志接口返回 `userId` / `platform` / `loginType` / `ip` / `sourcePort` / `createdAt`。
- `tests/schema.test.js`：断言 `login_logs` 建表含三列、迁移会探测三列、以及在"老表只有 detail"的场景下三条 `ALTER` 各执行一次且第二次迁移零 ALTER；桩对象改用 `execute`。
- `tests/support/memory-db.js`：适配新的 INSERT 列清单、SELECT 列清单和 `DELETE FROM login_logs WHERE created_at < ?`。

### 文档

- 重写 `.trellis/spec/backend/proxy-addresses.md`：新增源端口信任矩阵、`readRequestSource` 契约、**Nginx 必须设置的 `proxy_set_header` 片段**、错误矩阵、Good/Base/Bad、测试要求，以及 `query()` vs `execute()` 的迁移陷阱。

## 测试结果

| 命令 | 结果 |
| --- | --- |
| `node --test tests/login-audit.test.js` | 8 pass / 0 fail |
| `node --test tests/schema.test.js` | 3 pass / 0 fail |
| `node --test tests/login-audit.test.js tests/schema.test.js tests/security.test.js tests/proxy-ip.test.js tests/huawei.test.js` | 103 pass / 0 fail |
| `npm run check:syntax` | 通过（110 files） |
| **`npm run check`（syntax + e2e 全量）** | **337 pass / 0 fail**（约 200s） |

未运行 `npm run check:browser`：本次前端改动只是管理后台日志列表的文本渲染，没有新增交互或选择器契约；如果集成者要做浏览器回归可一并跑。

## 需用户处理的事项

### 1. Nginx 必须增加的两行（否则端口记录不到真实客户端端口）

```nginx
location / {
    proxy_pass http://127.0.0.1:3146;
    proxy_set_header Host              $host;
    proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    # 合规审计：真实客户端地址与 TCP 源端口
    proxy_set_header X-Real-IP         $remote_addr;
    proxy_set_header X-Real-Port       $remote_port;
}
```

- `TRUST_PROXY` 必须包含 Nginx 连进来的地址，缺省 `127.0.0.1/32,::1/128` 已覆盖宝塔本机反代；若 Nginx 在容器/另一台机器，需要显式加该地址。
- 只加 `X-Real-Port` 不够：如果 `TRUST_PROXY` 不含 Nginx 地址，网关会把 socket 对端当成客户端，端口记成 Nginx 的源端口。
- 改完 Nginx 建议验证：登录一次后看管理后台「安全设置 → 登录审计日志」是否显示 `IP:真实端口`。

### 2. 数据库迁移

线上需执行一次 `npm run init-db`（幂等，可重复执行）来补 `login_logs.source_port/platform/login_type` 三列。注意本次一并修掉了 `query()`→`execute()` 的问题，因此这次迁移**不会**再重复执行历史 ALTER/ADD INDEX。

### 3. 历史数据口径

- 迁移前写入的日志 `source_port`/`platform`/`login_type` 为 NULL，管理后台会显示「未知平台 / 未知类型」并不显示端口；无法回溯补齐。
- 365 天清理只对 `created_at < now-365d` 生效，第一次上线后会一次性删掉超期历史，属预期行为。

### 4. 部署

本分支未 push、未部署、未改动任何线上环境，也未修改 `D:\安全评估报告`。由集成者 p5 合并到 `compliance/gateway-w4` 后统一处理。

## 未完成项 / 已知边界

- `login_type` 由日志的 `detail` 文本推断（`huawei` / `oidc` / 其它按密码）。若后续华为/OIDC 分支的 detail 文案变化，分类可能退化；已在代码注释和 spec 里写明，建议后续改为显式传参（`recordLoginLog({ loginType })` 已支持，只是调用点尚未逐个标注）。本任务刻意不逐个改动 30+ 调用点，避免与并行分支（huawei / erase / moderation）冲突。
- `platform` 对原生 App 直连（华为 quick-login 等）通常为 `web`，因为这些端点不带 `client_id`。若需要按应用区分原生调用，需要调用方传 `X-Client-Id` 或 `client_id`——留给集成者与 qflistudio 对齐后决定。
- 未做日志表的按月分区/归档；现有 `idx_login_logs_created` 索引 + 365 天删除足以支撑当前量级。
- 未运行浏览器回归（见上）。
