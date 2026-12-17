# Worker 简报：任务1 华为手机号强制（huawei）

分支 `compliance/w4-huawei`，基线 `fix/admin-mfa-polish` @ 4955375。
工作目录 `../azurekiln-oauth2-w4-huawei`（独立 worktree，未 push）。

## 提交

| 短哈希 | 提交信息 |
| --- | --- |
| `b889200` | `feat(auth): require a verified Huawei phone for account creation and binding` |

无任何署名行（无 `Co-Authored-By`、无 `Generated with`）。5 files changed, 284 insertions(+), 65 deletions(-)。

## 改动

### server.js

新增单一判定谓词与固定错误响应：

- `hasVerifiedHuaweiPhone(identity)`：`identity.phoneVerified === true` 且 `identity.phone.e164` 非空。`phoneNumberValid=0`、只有掩码号码、无号码都不满足。
- `HUAWEI_VERIFIED_PHONE_REQUIRED` = `请使用已绑定手机号的华为账号`，`error` = `huawei_verified_phone_required`，状态码 403。
- `respondHuaweiVerifiedPhoneRequired(res)` 统一输出。

闸门在**任何写入之前**生效（用户行、`user_identities`、待绑定凭据、`login_logs`、会话）：

1. `POST /api/v1/auth/oauth/huawei/quick-login`：身份解析完成后立即判定（`linkIntent` 或不带 intent）。因此无手机号身份永远不会拿到 `binding_required` 凭据。
2. `findOrCreateHuaweiUser` / `resolveHuaweiUser`：建号路径兜底抛同一固定消息，`User.create` 不会执行。
3. `POST /api/v1/auth/oauth/huawei/skip`：调用 `findOrCreateHuaweiUser` 前判定；拒绝时删除待绑定凭据。
4. `POST /api/v1/auth/oauth/huawei/bind`：在访问令牌校验通过后判定；拒绝时同样删除凭据，防止整改前签发的凭据被重放。

`intent: "merge"` 明确豁免：它只把已存在的源身份并入刚完成认证的目标账号，不会新建身份。

`module.exports` 追加 `__pendingHuaweiBindings`，仅用于让测试能注入整改前的历史待绑定凭据（跨进程不可达，故不必做环境开关）。

### 测试 `tests/huawei.test.js`

- `beforeEach` 清空待绑定缓存（进程级状态，不属于 fixture）。
- 新增：无手机号时不签发待绑定凭据也不建号；三种拒绝形态（无号码 / `phoneNumberValid=0` / 只有掩码）参数化用例；`intent:"link"` 无手机号被拒且不写身份；整改前遗留的无手机号华为绑定无法登录且不写成功日志；`skip` 与 `bind` 对历史待绑定凭据一律 403 并消费凭据，同一路径下带已核验手机号的凭据仍能正常绑定。
- 改写受口径影响的既有用例：原「未获得手机号时先等待绑定，只有跳过才创建新账号」「华为未返回手机号时仍可登录」「官方 phoneNumberValid=0 不自动关联已有账号」现在都断言 403 与零写入。
- 身份形状用例（跨 App UnionID、OpenID-only、并发锁、Provider key 复用、主/次标识冲突、历史重复 UnionID、号码绑定竞态）改用 `huaweiIdentity()`，即带华为已核验号码，以继续覆盖其原本语义；需要多个独立账号的用例用 `distinctPhone()` 分配不同号码，避免手机号自动关联把它们并成一个账号。
- `quickLogin()` 辅助函数的自动 skip 分支保留（现已不可达），作为回归护栏。

### 文档

- `.trellis/spec/backend/account-bindings.md`：新增「Verified Huawei phone is mandatory」小节，写入谓词、四条受控路径、凭据消费规则、merge 豁免、错误矩阵行、Good/Base/Bad 用例、测试要求与 Wrong/Correct 反例。
- `README.md`：快速登录断言表「绑定决策」行限定为「已返回已核验手机号」，新增「手机号强制要求」段落与调用示例注释。
- `views/docs/api.html`：响应表新增 `Phone required` 行，Bind Or Skip 段落补充强制说明。`npm run build:deploy` 校验通过。

## 测试结果

| 命令 | 结果 |
| --- | --- |
| `node --test tests/huawei.test.js` | 55 pass / 0 fail |
| `node --test tests/huawei-native-mfa.test.js tests/huawei-phone-parser.test.js` | 9 pass / 0 fail |
| 三个 huawei 套件合计 | 64 pass / 0 fail |
| `npm run check:syntax` | 通过（108 files） |
| `npm run check`（syntax + e2e 全量） | **334 pass / 0 fail**（约 190s） |
| `npm run build:deploy` | 通过，ZIP 77 files |

未运行 `npm run check:browser`：本次改动不涉及前端脚本、样式或需要浏览器断言的交互；`account-bindings-browser.cjs` 与 huawei 绑定页无关。

## 需用户处理事项

1. **线上存量数据核查**：整改前允许无手机号建号，这类账号（`email` 形如 `*@users.invalid` 的华为账号）现在无法登录。需要确认线上是否存在，并决定是联系用户补绑手机号还是人工清理。可用 `SELECT u.id, u.username, u.created_at FROM users u JOIN user_identities i ON i.user_id = u.id WHERE u.phone_e164 IS NULL;` 排查。
2. **对外口径同步**：qflistudio 及其余接入应用若在客户端硬编码了「跳过建号」入口，需要一并去掉；新错误码 `huawei_verified_phone_required` 建议在应用侧映射为直白的引导文案。该错误码在 design.md 的契约里未列出，集成者合并时请留意与任务4/任务5 的接口文档一致性。
3. **部署**：本分支未 push、未部署。由集成者 p5 合并到 `compliance/gateway-w4` 后统一处理。
4. `D:\安全评估报告` 未改动。

## 未完成项

无本任务范围内的未完成项。范围外但仍开放的风险：

- 华为号码「运营商二次放号」导致新机主认领旧账号的残留风险未变，仍由 `huawei_phone_autolink` 开关承担，本次未改动。
- `tests/huawei.test.js` 仍依赖内存 DB 适配器，MySQL 真实锁语义与唯一键竞态没有线上级验证（沿用既有约定，非本次引入）。
- `__pendingHuaweiBindings` 是测试钩子，若后续要做代码整洁化，可改为依赖注入。

---

# a 处理：把手机号要求限定到 QFLI 客户端

## 提交

| 短哈希 | 提交信息 |
| --- | --- |
| `abb907a` | `fix(auth): scope the Huawei phone requirement to QFLI clients` |

7 files changed, 274 insertions(+), 97 deletions(-)。无任何署名行，未 push、未部署、未改写已有历史（直接提交在 `compliance/gateway-w4` 上）。

## 动机

任务书要求「不得影响网关上接入的其他应用」。任务1 最初把「华为必须有已核验手机号」实施为对所有客户端生效，后果是：任何非 QFLI 的接入应用，只要华为账号没绑手机号，就无法建号、无法绑定、存量无手机号账号也登不进去。已向公安承诺的实名口径只针对 QFLIStudio+，因此该要求必须按客户端收窄。

## 实现

新增 `requiresVerifiedHuaweiPhone(clientId)`（`server.js`）：

- 空 `client_id` → `false`（网关自身页面登录不属于 QFLI 客户端）。
- 否则 `isQfliClient(id)` 查字符串前缀，`isQfliClient(await Client.findById(id))` 查已登记记录 —— 与任务2 的注册限制、任务4 的注销鉴权用同一个判定函数，语义不会漂移。
- 判定依据是**本次华为请求的 `client_id`**，不是提供方配置（一个华为 provider 服务所有应用）。

判定只算一次，结果写进待绑定条目：

```js
pendingHuaweiBindings.set(bindingToken, {
  identity, config, clientId, requireVerifiedPhone, sessionDays, createdAt, inProgress
});
```

`/huawei/skip` 与 `/huawei/bind` 读 `entry.requireVerifiedPhone`，不再各自重新判断，因此签发与执行两个阶段不可能结论不一致。

四道闸门都改为条件生效：

1. `quick-login`（含 `intent: "link"`）— `if (requireVerifiedPhone && (linkIntent || !mergeIntent) && !hasVerifiedHuaweiPhone(identity))`
2. 建号路径 `resolveHuaweiUser` — `if (settings.requireVerifiedPhone && !hasVerifiedHuaweiPhone(identity)) throw ...`，`findOrCreateHuaweiUser` 新增第 5 个参数 `requireVerifiedPhone`
3. `/huawei/skip` — `if (entry.requireVerifiedPhone && !hasVerifiedHuaweiPhone(entry.identity))`
4. `/huawei/bind` — 同上

`intent: "merge"` 对所有客户端继续豁免（只并入已存在的源身份，不新建身份）。

非 QFLI 侧完全没有新代码路径 —— 只是把原本无条件执行的检查条件化，因此行为回到 `fix/admin-mfa-polish` 的原样。

## 测试

`tests/huawei.test.js`：**61 / 61 pass，0 fail**。

新增 QFLI 侧护栏（原先的用例改成显式带 QFLI `client_id`）：

- 「QFLI 客户端未获得手机号时不签发待绑定凭据，也不创建账号」
- 参数化三种拒绝形态：无号码 / `phoneNumberValid=0` / 只有掩码
- 「QFLI 客户端 link intent 在无已核验手机号时不会绑定到已登录账号」
- 「QFLI 客户端的存量无手机号华为账号仍然无法登录」（手工构造历史 `user_identities`，断言不写成功日志）
- 「QFLI 客户端下 skip 与 bind 对没有已核验手机号的历史待绑定凭据一律拒绝」（注入 `__pendingHuaweiBindings`，断言两个入口都 403 且消费凭据）

新增非 QFLI 侧回归（本次核心）：

- 「其他客户端无手机号时仍可 skip 建号」— 普通 client 拿到 `binding_required`，`/skip` 建号成功并走正常授权码交接，且不伪造手机号
- 「无 client_id 的网关页面登录仍可无手机号 skip 建号」— 下发 7 天会话 Cookie
- 「其他客户端无手机号时仍可 bind 到已登录账号」
- 「其他客户端的存量无手机号华为账号可以照常登录」/「无 client_id 的存量无手机号华为账号可以照常登录」
- 「同一待绑定凭据在其他客户端下不受手机号闸门影响」— `requireVerifiedPhone: false` 的条目照常绑定
- 「官方 phoneNumberValid=0 不自动关联已有账号，QFLI 客户端也不再建号」— 同一条测试里同时验证两侧：QFLI 403 且零写入，其他客户端 200 且按原逻辑单独建号

辅助函数：新增 `createQfliClient()`（`qfli-` 前缀）与 `signInExistingAccount(app)`（走真实密码登录 + 授权码交接拿 bearer token）。

## 全量门禁

| 命令 | 结果 |
| --- | --- |
| `node --test tests/huawei.test.js` | 61 pass / 0 fail |
| `npm run check`（syntax + e2e） | **394 pass / 0 fail** |
| `node --test tests/proxy-ip.test.js tests/login-audit.test.js` | 11 pass / 0 fail |
| `node --test tests/schema.test.js` | 3 pass / 0 fail |
| `npm run build:deploy` | 通过，ZIP 83 files |

## 文档同步

- `.trellis/spec/backend/account-bindings.md`：小节改名「Verified Huawei phone is mandatory for QFLI clients」，写入 `requiresVerifiedHuaweiPhone` 的判定来源、四条受控路径、`requireVerifiedPhone` 随待绑定条目传递、以及非 QFLI 保持原行为；错误矩阵、Good/Base/Bad、Tests Required、Wrong/Correct 全部补上双侧口径。
- `README.md`：「手机号强制要求（仅 QFLI 客户端）」+ 新增「其他接入应用不受此限制」段落；「绑定决策」行的触发条件改为「QFLI 客户端还需已核验手机号」；调用示例注释说明只有 `qfli` 前缀会收到 403。
- `views/docs/api.html`：`Binding decision` / `Phone required` 两行加限定，Bind Or Skip 段落重写为双侧口径。

## MySQL 真实环境验证（已执行）

本机 Windows 上没有 docker，也没有 MySQL。找到 WSL 发行版 `qfli-terminal-test` 内有可用的 docker daemon 和 `mysql:8.4` 镜像，但：

1. 容器内 MySQL 的端口发布在容器 PID 命名空间里，Windows 与 WSL 宿主都访问不到；
2. 更关键的是，容器会在调用它的 WSL 会话结束时收到 SIGTERM 而退出（多次复现，`docker logs` 里可见 `Received SHUTDOWN from user <via user signal>`）。

于是改为在 WSL 宿主内直接 `apt-get install mysql-server`，装上 **MySQL 8.0.46**，用 `mysqld --bind-address=0.0.0.0` 后台启动；Windows 侧再用一个 loopback 转发把 `127.0.0.1:13306` 指到 WSL 的 3306 —— 这样 `DB_HOST` 仍是回环地址，`config/runtime.js` 的「非本地地址必须开 TLS」生产护栏不被绕过。

### 过程中发现并修复的阻塞级缺陷

`db/init.js` 的列探测写的是：

```js
await connection.execute('SHOW COLUMNS FROM users LIKE ?', ['role']);
```

MySQL 8.0 不接受 `SHOW ... LIKE` 里的占位符，抛出 `ER_PARSE_ERROR: ... near '?'`。实测三种写法：

| 写法 | 结果 |
| --- | --- |
| `SHOW COLUMNS FROM users LIKE ?` | `ER_PARSE_ERROR` |
| `SHOW COLUMNS FROM users LIKE 'role'`（字面量） | OK |
| `SELECT 1 FROM information_schema.COLUMNS WHERE ... = ?` | OK |

后果是**全新库上 `npm run init-db` 直接失败**，W4 的 `login_logs` / `users` 新列根本建不出来。该缺陷在基线 `4955375` 上就存在（当时用 `query()`，同样失败）；W4 的 erase 分支把它从 `query()` 改成了 `execute()`，注释里写「必须用 execute 让 mysql2 真正代入 LIKE ?」——这个判断是错的，预处理也照样报错。

已改为新增 `columnExists()` 走 `information_schema.COLUMNS`（参数化，不拼接表名/列名），`ensureUsersRoleColumn` 与 `ensureColumn` 都调用它。同步更新 `tests/schema.test.js` 里的 mysql 桩（原来按 `SHOW COLUMNS` 分支，现在按 `information_schema` 分支）。

### 验证结果

`npm run init-db`（空库）：✅ 成功，重复执行幂等。

流程验证脚本 `w4-mysql-verify.js`：**24 / 24 pass**，覆盖

- schema 版本 8 写入、`init-db` 幂等
- `login_logs` 的 `source_port` / `platform` / `login_type` / `ip` / `created_at` 真实存在
- `users` 的 `status` / `deleted_at` 存在
- MySQL 命名锁 `GET_LOCK` / `RELEASE_LOCK` 可用（华为身份解析依赖它）
- 华为 provider 配置持久化
- 华为上游不可达 → 502 `huawei_upstream_error` 且零建号
- QFLI 客户端邮箱注册 403，其他客户端 200
- 注销：不存在用户 404 `user_not_found`、非 QFLI 客户端 403 `access_denied`、正常注销 200 `deleted`、`tokens_revoked=true`、墓碑 `status=deleted` 且 `username`/`email` 变为 `deleted_*` 标记与 `deleted_*@users.invalid`、`name` 置空、`deleted_at` 写入、重复注销 200 `already_deleted`

登录日志脚本 `w4-mysql-logs.js`：**10 / 10 pass**，实测写入行

```
ip=127.0.0.1  source_port=61970  platform=<client_id>  login_type=password
created_at=<本次时间>（留存期判定 0.0000 天）
```

**关于伪造 XFF**：验证进程本身就在 `127.0.0.1`，属 `TRUST_PROXY` 白名单，因此采信 `X-Forwarded-For: 203.0.113.66` 是**正确行为**（这正是「只信任反向代理设置的头部」）。我没有把它当作「伪造被挡住」的证据；不可信来源的伪造由 `tests/proxy-ip.test.js` 单元用例覆盖（11 / 11 通过）。真实 MySQL 上未构造「来自非白名单对端 + 伪造头」的对抗场景。

### 清理

验证完成后已 `mysqladmin shutdown`、删除临时 docker 容器、删除全部临时脚本与转发进程；WSL 内的 `mysql-server` 软件包保留（它只监听 WSL 内部，不影响 Windows）。仓库内未留下任何验证脚本。

## 需用户处理事项（本节新增）

1. **`db/init.js` 的修复会改变 `init-db` 行为**：此前在真实 MySQL 上必然失败，所以线上库要么是手工建的、要么用的是更早的 `init-db`。上线时请用新版本对**已有库**跑一次 `npm run init-db` 验证幂等（本机已在空库和二次执行上验证通过，但线上存量库结构未测）。
2. **WSL 内已安装 `mysql-server`**（`qfli-terminal-test` 发行版）。如不需要可 `apt-get remove --purge mysql-server`。
3. 华为无手机号要求的**对外口径**：现在只对 `qfli` 前缀客户端生效。请确认网关上其他接入应用确实不需要实名手机号，否则这条口径要再议。
4. 仍未 push、未部署；由集成者合并到 `compliance/gateway-w4` 后统一处理（本次提交已直接落在该分支上）。

## 未完成项（本节新增）

- 真实 MySQL 上未覆盖：并发华为首登的唯一键竞态、`GET_LOCK` 争用、注销事务回滚。这些在内存适配器上有单测，真实库上仅验证了锁可用与注销成功路径。
- 真实 MySQL 上未覆盖「非白名单对端伪造 XFF」，理由见上。
- `tests/huawei.test.js` 的 QFLI/非 QFLI 双侧行为已在内存适配器上覆盖，但未在真实 MySQL 上跑同一套端到端华为流程（需要可用的华为上游桩 + 真实库组合，本次验证脚本用的是不可达上游以确认零写入）。
