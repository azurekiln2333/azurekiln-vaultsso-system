# 网关容器化与自动更新

## 需求
参照 `D:\My2KProjects\cnb2api-panel` 的做法（Dockerfile、.dockerignore、docker-compose.yaml、docker-compose.build.yaml、.github/workflows/build-and-release.yml、.cnb.yml、Watchtower、.trellis/spec/backend/deployment.md），给 azurekiln-oauth2 网关加上：
1. 多阶段 Dockerfile（Node ≥22，非 root，健康检查），镜像内含 vendor 中的审核 SDK tgz；不打入 .env、keys/、私钥。
2. docker-compose.yaml（生产：拉取已发布镜像 + 固定版本的 Watchtower，只更新带标签的网关容器，Watchtower 自身不更新）与 docker-compose.build.yaml（本地构建，关闭自动更新标签）。
3. GitHub Actions：push/PR 跑 `npm run check`；main 推送与 `v*` 标签构建并推送镜像。
4. `.cnb.yml`：CNB 云构建，main 与 `v*` 标签测试、构建、推送 CNB 制品库镜像。
5. 文档：README 部署一节、`.env.example`（WATCHTOWER_POLL_INTERVAL 等）、`.trellis/spec/backend/deployment.md`（登记到 backend/index.md）。

## 约束
- 宿主机持久化/挂载：`.env`、`keys/`（签名私钥）、`public/assets/`（字体图标，zip 包本就不含）；MySQL 为外部服务，compose 不必自带（可选 profile）。反代仍由宝塔 Nginx 负责，须保留 X-Real-IP / X-Real-Port 与 TRUST_PROXY 契约（容器场景下 Nginx 来源地址不再是 127.0.0.1，文档中写明 TRUST_PROXY 配置）。
- 现有 `npm run build:deploy` zip 流程保留不破坏。
- 镜像仓库凭据只走 CI secrets / CNB 内置鉴权，不写进仓库。
- 不 push、不触发任何 CI、不部署、不改服务器。
- Conventional Commits，不加任何署名。

## 验收
- 本机能用 docker 时：`docker compose -f docker-compose.build.yaml build` 成功并能启动到健康检查通过（连 MySQL 可用临时容器）；不能用 docker 则注明。
- `npm run check` 通过；workflow / .cnb.yml 语法有效（用可用的 lint 或 YAML 解析校验）。
- 需用户配置的 secrets、CNB 仓库、服务器切换步骤列清单。

## 追加需求（2026-11-03）：可选容器内 / 容器外 MySQL + 一键部署
用户希望部署时可选择两种数据库模式，且尽量少配置：
1. **外部 MySQL（默认，宝塔单机）**：`docker-compose.yaml` 网关改为 `network_mode: host`，`.env` 原样可用（`DB_HOST=127.0.0.1`、默认 `TRUST_PROXY`、`HOST=127.0.0.1`），无需改 MySQL bind-address/授权/TLS。
2. **内置 MySQL（可选）**：叠加文件 `docker-compose.mysql.yaml`（或 profile），提供 `mysql:8.4` 服务（固定版本），数据卷持久化、healthcheck、低内存调优（如 performance_schema=OFF、较小 innodb_buffer_pool_size，可由 env 调整），不发布 3306 到宿主机；网关在此模式改用桥接网络并 `depends_on` mysql 健康。网络使用固定子网，使 Nginx 来源（网桥网关）地址固定，`TRUST_PROXY` 给出确定默认值并写进文档；网关端口仍只绑定 127.0.0.1。
   - 现有安全规则"非 loopback 生产数据库必须 DB_TLS=true"：仅对"同一 compose 内部网络、不对外暴露的内置 MySQL"安全地放行（需显式开关，例如 `DB_BUNDLED=true` 且主机名为内置服务名），不得削弱其他情况；补测试与 spec。
   - 首次启动自动建库与应用账号（MYSQL_DATABASE/MYSQL_USER/MYSQL_PASSWORD 来自 .env，root 密码单独），迁移仍显式执行 init-db（脚本代为执行）。
3. **一键部署脚本** `scripts/deploy-docker.sh`：参数选择 `--db external|bundled`；检查 `.env`、`keys/`、`data/`、`public/assets/` 齐全与权限；拉取镜像；`check:config`；按需备份提示并执行 `init-db`；启动并等待 healthy；可选 `--watchtower` 启用自动更新；输出验证命令。脚本不得删除数据、不得停止非本网关的进程（停旧 Node 进程只给出提示或需显式参数）。
4. 更新 README 容器部署一节为"最少步骤"版本，两种模式各一段；更新 `.trellis/spec/backend/deployment.md`。

## 追加需求（2026-11-03 #2）：字体图标打进镜像
`public/assets/`（git 已跟踪的字体、图标和 vaultsso-fonts.css）直接 COPY 进镜像；生产 compose 和 build compose 都去掉 `public/assets` 的挂载，部署目录只需 compose、`.env`、`keys/`、`data/`。部署脚本和挂载检查不再要求 `public/assets`。ZIP 部署流程不变（仍不含 assets）。同步更新 .dockerignore、README、deployment spec 和测试。

## 追加需求（2026-11-03 #3）：keys 并入 data，部署只需一个目录
宿主机部署目录只保留 compose、`.env` 和 `data/`；签名私钥（及可选 DB CA、旧公钥集）放 `data/keys/`。挂载：`./data` → `/app/data` 可写，另将 `./data/keys` 嵌套只读挂载到 `/app/data/keys`，保证容器内私钥只读。容器默认 `OIDC_SIGNING_KEY_FILE` 等路径示例改为 `data/keys/...`（相对项目根），文档写明从旧 `keys/` 迁移的方法（移动文件并改 .env 路径）。部署脚本/挂载检查相应调整，并检查 data/keys 权限（私钥 0600、属主 1000）。ZIP 部署流程不变。同步 README、deployment spec 与测试。
