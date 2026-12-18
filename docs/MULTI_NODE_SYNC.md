# 多节点双向同步运维说明

本文档说明 VaultSSO 的**多节点双向 API 同步**能力：每台机器各自保留一个独立的 MySQL，节点之间通过 HTTPS 互推变更、互拉补偿，并自动解决冲突。

> 该能力**默认关闭**（`SYNC_ENABLED=false`）。关闭时进程不会监听 `/internal/sync/*`，也不会产生任何出站请求。

---

## 1. 架构

```
Node A（本机 MySQL A）                                  Node B（本机 MySQL B）
┌──────────────────────────────────┐                    ┌──────────────────────────────────┐
│ 业务写入 → sync_outbox（同事务）  │                    │ /internal/sync/events   (POST/GET)│
│        └─ 提交后 → SyncEngine     │                    │ /internal/sync/snapshot (GET)     │
│            ├─ 立即推送（合并 25ms）│── HTTPS + HMAC ───►│ /internal/sync/status   (GET)     │
│            ├─ 失败退避重试        │◄──────────────────┤                                    │
│            └─ 定时拉取（15s）      │                    │ 验签 → 复制上下文内 applyBatch     │
└──────────────────────────────────┘                    └──────────────────────────────────┘
```

核心不变量：

1. **事务性发件箱**：业务写入与其同步事件写入 `sync_outbox` 在同一连接/事务内完成；事务提交后才触发推送，回滚则不会产生任何事件。
2. **回放不成环**：对端事件在本机复制上下文（`runAsReplicator`）中应用，此时所有写入捕获立即失效，远端数据不会再次生成发件箱记录。
3. **整行状态事件**：事件携带规范化后的整行数据，而不是 SQL 文本；应用时按外键顺序重放，因此两台机器可以独立解析同一实体。
4. **共享加密前提**：集群内所有节点必须使用**同一** `JWT_SECRET` 与 `OIDC_SIGNING_KEY_FILE`，并各自配置一个独立于 JWT 密钥的 `SYNC_SHARED_SECRET`。

---

## 2. 前置条件

| 项目 | 说明 |
| --- | --- |
| 数据库结构版本 | 所有节点必须升级到 `SCHEMA_VERSION = 9`（包含 `sync_*` 五张表与 `pending_huawei_bindings`） |
| `JWT_SECRET` | 集群内完全一致，否则签发出的令牌在其它节点无法验证 |
| `OIDC_SIGNING_KEY_FILE` | 集群内指向同一份 RSA 私钥（同一 JWKS），否则 ID Token 校验会随节点漂移 |
| `SYNC_SHARED_SECRET` | 每个节点独立配置、集群内**共享同一个值**；≥32 字节、≥10 个不同字符，且不得与 `JWT_SECRET` 相同 |
| 网络 | 节点之间必须能互相访问对方的 `/internal/sync/*`；生产环境非回环地址强制 `https://` |

生成同步密钥：

```bash
openssl rand -hex 32
```

---

## 3. 配置项

全部为环境变量，详见 `.env.example` 中的 `SYNC_*` 段落。

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `SYNC_ENABLED` | `false` | 总开关，`true` 时才启动引擎与 `/internal/sync/*` 路由 |
| `SYNC_NODE_ID` | 空 | 本节点唯一标识，`^[a-zA-Z0-9._-]{1,64}$`；启用时必填 |
| `SYNC_SHARED_SECRET` | 空 | HMAC-SHA256 共享密钥；启用时必填，不得等于 `JWT_SECRET` |
| `SYNC_PEERS` | 空 | 对端列表，`nodeId=https://host:port` 逗号分隔；禁止包含自身节点 ID 或重复节点 ID |
| `SYNC_ALLOW_PRIVATE_HTTP` | `false` | 生产环境下允许指向私网 / 链路本地地址（如 WireGuard `10.x` / `192.168.x`）的 `http://` 对端；仅应在可信内网开启 |
| `SYNC_ALLOWED_IPS` | 空 | `/internal/sync/*` 可选 IP / CIDR 白名单；为空表示只校验 HMAC |
| `SYNC_PUSH_DEBOUNCE_MS` | `25` | 本地变更合并窗口（`0..5000`），越小越实时 |
| `SYNC_PULL_INTERVAL_MS` | `15000` | 定时拉取间隔（`1000..300000`） |
| `SYNC_REQUEST_TIMEOUT_MS` | `5000` | 单次对端请求超时（`500..60000`） |
| `SYNC_OUTBOX_RETENTION_DAYS` | `7` | 已处理发件箱 / 已应用事件保留天数（`1..90`） |
| `SYNC_INCLUDE_RATE_LIMITS` | `false` | 是否同步 `rate_limits` 计数（默认关闭） |

### 3.1 两节点示例

节点 A（`sso-a.example.com`）：

```dotenv
SYNC_ENABLED=true
SYNC_NODE_ID=node-a
SYNC_SHARED_SECRET=<同一个 64 位十六进制密钥>
SYNC_PEERS=node-b=https://sso-b.example.com
```

节点 B（`sso-b.example.com`）：

```dotenv
SYNC_ENABLED=true
SYNC_NODE_ID=node-b
SYNC_SHARED_SECRET=<同一个 64 位十六进制密钥>
SYNC_PEERS=node-a=https://sso-a.example.com
```

### 3.2 三节点示例

```dotenv
# node-a
SYNC_PEERS=node-b=https://sso-b.example.com,node-c=https://sso-c.example.com

# node-b
SYNC_PEERS=node-a=https://sso-a.example.com,node-c=https://sso-c.example.com

# node-c
SYNC_PEERS=node-a=https://sso-a.example.com,node-b=https://sso-b.example.com
```

每个节点只需配置它能够直连的对端；配置完成前可先运行 `npm run check:config` 做无泄露的配置预检。

### 3.3 Docker + WireGuard 内网多节点（N 节点全互联）

当 3 台（或未来 N 台）机器通过 WireGuard 组网、各自用 Docker 运行本服务时，**每台机器都必须把其余 N-1 台全部写进 `SYNC_PEERS`**（互为对端，单向配置不会建立反向通道）：

| 节点 | WireGuard 内网 IP | `SYNC_NODE_ID` | `SYNC_PEERS`（N-1 个） |
| --- | --- | --- | --- |
| 机器 A | `10.8.0.1` | `node-a` | `node-b=http://10.8.0.2:10493,node-c=http://10.8.0.3:10493` |
| 机器 B | `10.8.0.2` | `node-b` | `node-a=http://10.8.0.1:10493,node-c=http://10.8.0.3:10493` |
| 机器 C | `10.8.0.3` | `node-c` | `node-a=http://10.8.0.1:10493,node-b=http://10.8.0.2:10493` |

节点 A 的 `.env` 示例：

```dotenv
SYNC_ENABLED=true
SYNC_NODE_ID=node-a
SYNC_SHARED_SECRET=<三台机器完全相同的 64 位十六进制密钥>
SYNC_PEERS=node-b=http://10.8.0.2:10493,node-c=http://10.8.0.3:10493
# WireGuard 内网没有公网证书，需显式允许私网 http://（仅可信隧道内开启）
SYNC_ALLOW_PRIVATE_HTTP=true
# 只接受来自 WireGuard 网段的同步请求
SYNC_ALLOWED_IPS=10.8.0.0/24
```

要点：

- `SYNC_ALLOW_PRIVATE_HTTP=true` 只是**解除生产环境对私网 `http://` 的限制**，仍需 `SYNC_SHARED_SECRET` 验签通过；请勿把该开关用在可被公网/办公网直连的网卡上。
- WireGuard 网段请统一（例如 `10.8.0.0/24`），每台机器只需 `AllowedIPs` 放行对端隧道地址（`/32`）即可。
- `SYNC_ALLOWED_IPS` 填整个隧道网段，应用层再按 `10.8.0.0/24` 过滤一次；外层仍应由防火墙限制只有 `wg0` 接口能访问 `10493`。

#### Docker 网络暴露方式（二选一）

`docker-compose.yaml` 默认使用 `network_mode: host`，并通过 `HOST: "${HOST:-127.0.0.1}"` 让容器只监听回环地址。节点之间要互访，必须在下面两种方式中选一种：

**方式一（推荐，简单）：`HOST=0.0.0.0` + 防火墙只放行 WireGuard 接口**

```dotenv
# 节点 A 的 .env
HOST=0.0.0.0
PORT=10493
```

```bash
# 只允许 wg0 访问 10493，公网网卡一律拒绝（ufw 示例）
ufw allow in on wg0 to any port 10493 proto tcp
ufw deny 10493/tcp
```

此时公网只暴露 Nginx 的 443，`10493` 仅能从 `wg0` 到达；配合 `SYNC_ALLOWED_IPS=10.8.0.0/24` 形成双层限制。

**方式二：应用继续只监听 `127.0.0.1:10493`，由本机 Nginx 监听 WireGuard IP 反代**

```nginx
# 节点 A：只监听 WireGuard 地址，不监听公网地址
server {
    listen 10.8.0.1:10493;
    server_name _;

    # 仅同步接口走这个 server，其余路径不对外
    location /internal/sync/ {
        proxy_pass http://127.0.0.1:10493;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        # 验签基于原始请求体与路径，不要改写请求体或 URI 前缀
        client_max_body_size 5m;
        proxy_request_buffering on;
    }
}
```

此方式下 `.env` 保持 `HOST=127.0.0.1`，`SYNC_PEERS` 里的端口仍填 `:10493`（Nginx 监听端口）。注意 Nginx 必须**保留原始路径与查询串**，不能追加或去掉前缀，否则 HMAC 验签会失败；同时 `proxy_set_header X-Forwarded-For` 不会影响验签（验签只使用节点头）。

---

## 4. 网络与反向代理

- `/internal/sync/*` 使用 `X-Sync-Node-Id`、`X-Sync-Timestamp`、`X-Sync-Nonce`、`X-Sync-Signature` 四个请求头做 HMAC-SHA256 验签，时间戳偏差超过 60 秒或 nonce 重复会被拒绝。
- **不要**把 `/internal/sync/*` 暴露给公网匿名访问。推荐做法：
  1. 在 Nginx / 防火墙只放行对端节点 IP；
  2. 同时配置 `SYNC_ALLOWED_IPS` 作为应用层第二道校验；
  3. 该路径不需要浏览器 Cookie，也不参与浏览器 CSRF 校验（使用节点 HMAC 鉴权）。
- 使用 WireGuard 内网部署时，`SYNC_ALLOW_PRIVATE_HTTP=true` 只影响「私网地址能否用 `http://`」这一条校验，不会跳过 HMAC 验签；请同时用 `SYNC_ALLOWED_IPS` 与防火墙（仅 `wg0`）限制来源。
- 反向代理需要保留原始路径与查询串（验签基于 `method\npathWithQuery\ntimestamp\nnonce\nsha256(rawBody)`），不要改写 `/internal/sync/` 前缀。
- `POST /internal/sync/events` 的请求体上限为 5 MB，代理侧的 `client_max_body_size` 需不小于该值。
- 若使用负载均衡，请为集群内每个节点保留独立域名（或独立端口），**不要**把多个节点挂在同一域名的轮询池后面：同步请求必须精确落到某一个具体节点。

---

## 5. 冲突规则

冲突处理是确定性的，不依赖两端时钟先后之外的随机因素：

| 实体 | 规则 |
| --- | --- |
| `users` | `status='deleted'` 墓碑永远胜出；`totp_last_counter` / `totp_revision` 取单调最大值；其余列按 HLC 后写者胜；`username` / `email` / `phone_e164` 唯一键冲突写入 `sync_conflicts` 隔离 |
| `sessions` | `revoked_at IS NOT NULL` 永远胜出；两端都有效时 `expires_at` 按 HLC 取舍 |
| `email_verification_codes` | `consumed_at IS NOT NULL` 永远胜出；`attempts` 取最大值 |
| `auth_codes` / `access_tokens` / `refresh_tokens` | 删除或撤销永远胜出，否则按 HLC 插入/更新 |
| `user_authenticators` | `last_counter` 取最大值；`activated_at` 非空优先 |
| `user_app_usage` | `first_used_at` 取最早、`last_used_at` 取最晚，`client_name` 取较新者 |
| `pending_huawei_bindings` / `captcha_challenges` | 删除（已消费）永远胜出 |
| `rate_limits` | 同一时间窗取 `hits = GREATEST(local, incoming)`，否则取较新的 `expires_at` |
| 其余配置类实体 | 按 HLC 后写者胜 |

无法自动落地的唯一键冲突会进入 `sync_conflicts`，并在管理后台 **「节点同步」** 页面列出，由管理员选择 **保留本地（`keep_local`）** 或 **忽略（`dismissed`）**。

**账号注销（account erasure）** 以 `account_erasure` 事件整体下发，在单机事务内一次性重放多张表，保证各节点的日志与别名化结果一致。

---

## 6. 冷启动 / 全量重同步

新节点上线，或某节点停机时间过长导致对端发件箱已清理（拉取游标小于对端 `min_seq`）时：

1. 引擎在拉取时发现游标落后，会**自动**回退到全量快照（`GET /internal/sync/snapshot`）。
2. 也可以由管理员在「节点同步」页面点击某个对端的 **Full Resync**，确认对话框后手动触发。
3. 快照导入在复制上下文中按外键顺序（rank 0 → 2）重放全部 17 类实体，并同步写入 `admin_settings` 的加密文档，然后更新对端游标水位。

建议操作顺序：

1. 先让目标节点以 `SYNC_ENABLED=true`、`SYNC_PEERS` 指向一个**健康对端**启动；
2. 等待首次拉取/快照完成，在节点同步页面确认冲突列表为空；
3. 再补齐其余对端配置并重启（或等待下一轮 15 秒拉取）。

---

## 7. 管理后台

路径：`/admin/sync`（「运行与审计 → 节点同步」）。

- **停用状态**：显示需要配置的键（`SYNC_ENABLED`、`SYNC_NODE_ID`、`SYNC_SHARED_SECRET`、`SYNC_PEERS`）。
- **启用状态**：
  - 顶部指标：节点 ID、发件箱序号（`latestSeq`）、已连接节点数、未解决冲突数；
  - 对端账本：`node_id` / `base_url` / 状态 / 已推送序号 / 已拉取序号 / 延迟 / 最近错误，逐行提供 **Push**、**Pull**、**Full Resync**；
  - 冲突表：`entity_type`、`entity_key`、`conflict_type`、`origin_node_id`、`reason`、`created_at`，逐行提供 **保留本地** / **忽略**。

页面操作结果只在状态栏显示，不会把"加载了 N 个节点"之类的噪声写进状态栏。

---

## 8. 排障

| 现象 | 排查方向 |
| --- | --- |
| 页面显示"多节点同步未启用" | 检查 `SYNC_ENABLED=true` 是否生效，以及进程是否重启；可用 `npm run check:config` 查看解析结果 |
| 对端状态 `error`，最近错误为 401/403 | 两节点的 `SYNC_SHARED_SECRET` 是否完全一致；`SYNC_ALLOWED_IPS` 是否漏掉对端出口 IP |
| 对端状态 `error`，最近错误含 `SYNC_PEERS` | 对端 URL 是否写成 `https://host/path` 或带账号密码；生产环境非回环地址必须使用 `https://`（或私网地址配合 `SYNC_ALLOW_PRIVATE_HTTP=true`） |
| 时间戳偏差告警 | 两台机器系统时间必须同步（NTP），验签允许 60 秒偏差 |
| 拉取游标长期不前进 | 对端发件箱是否被清理（`SYNC_OUTBOX_RETENTION_DAYS` 过小）；可手动执行一次 **Full Resync** |
| 冲突持续堆积 | 查看冲突 `reason`，多数为唯一键（用户名 / 邮箱 / 手机号）在两台机器被不同用户占用；保留本地或忽略后继续 |
| 登录令牌在另一节点失效 | 检查 `JWT_SECRET` 与 `OIDC_SIGNING_KEY_FILE` 是否在集群内完全一致 |

---

## 9. 安全边界

- 同步通道只承载已在上游完成鉴权的节点请求，不依赖浏览器来源校验；因此**必须**通过 HTTPS 与 IP 白名单共同保护。
- `SYNC_SHARED_SECRET` 只用于同步头签名，不得复用 `JWT_SECRET`（配置校验会直接拒绝相同值）。
- 事件载荷为整行数据，可能包含用户邮箱等个人信息；请确保同步链路全程加密，并遵守与主库相同的数据保留策略。
- `/internal/sync/*` 不参与浏览器 CSRF 豁免规则之外的分发：`/api/admin/sync/*` 仍由管理员会话与同源校验保护。
