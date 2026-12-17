# 网关容器化与 CI 简报

日期：2026-11-02。

## 容器内外 MySQL 与一键部署（2026-11-03 追加需求）

在 `chore/container-db` 分支（worktree `D:/MyNewWebProjects/azurekiln-oauth2-container-db`，基线 `e271169`）完成三项追加需求：外置/内置 MySQL 双模式、`public/assets` 打进镜像、`keys` 并入 `data/keys`、一键部署脚本。

### 提交

| 短哈希 | 提交信息 |
| --- | --- |
| `0eef569` | `feat(compose): support an optional bundled MySQL beside external databases` |
| `ef72c76` | `feat(deploy): add a one-shot container deployment script` |
| `807c7b2` | `docs(deploy): document the minimal deployment directory and bundled MySQL` |

三个 Conventional Commits，无署名、无生成标记，未 push、未部署、未改动任何在线环境。

### 改动要点

- **外置 MySQL（默认）**：`docker-compose.yaml` 的 gateway 使用 `network_mode: host`，去掉 `ports`；原 `.env` 的 `HOST=127.0.0.1`、`PORT=3146`、`DB_HOST=127.0.0.1`、`TRUST_PROXY=127.0.0.1/32,::1/128` 可直接沿用，宝塔单机无需改 MySQL 监听、授权或 TLS。
- **内置 MySQL（可选）**：新增 `docker-compose.mysql.yaml`，`mysql:8.4.13` 只挂私有 `internal` 网络、不发布 3306 端口，数据存 `mysql-data` 卷；默认 `performance-schema=OFF`、`innodb_buffer_pool_size=128M`、`max-connections=50`（均可由 `MYSQL_*` 环境变量调整），有 `SELECT 1` 健康检查并带 Watchtower `enable=false` 标签。gateway 用 `!reset` 清掉 host 网络、改桥接、`depends_on: service_healthy`，仍只发布 `127.0.0.1:${GATEWAY_PORT}`。前端固定子网 `172.30.46.0/24`、网关 `172.30.46.1`，`TRUST_PROXY` 固定为该 `/32`，代理来源地址稳定。
- **TLS 例外收窄**：`config/runtime.js` 新增 `DB_BUNDLED` 开关。只有 `DB_BUNDLED=true` 且 `DB_HOST` 严格等于 `mysql`、端口严格等于 `3306` 时才允许生产免 TLS；其余主机（含大小写变体、`mysql.`、`mysql:3306`、远程地址）即使 `DB_TLS=true` 也直接拒绝。该判断在建立连接池之前执行，`init-db` 同样生效。
- **挂载目录收敛**：`public/assets/` 改为打进镜像、不再挂载（避免宿主机字体与镜像样式表漂移）；`keys/` 合并进 `data/keys/`，作为可写 `data/` 内的嵌套只读挂载，私钥在容器内不可写、`admin-settings.json` 仍可持久化。部署目录只需 `docker-compose.yaml`、`.env`、`data/`。
- **一键部署**：`scripts/deploy-docker.sh --db external|bundled [--watchtower]`，固定顺序为参数与 Compose 版本校验（要求 ≥2.33.1）→ `config` → `pull` → 非 root 挂载检查 → `check:config` → 备份确认 → 显式 `init-db` → `--pull never` 强制重建并 `--wait` 到 healthy。脚本不 `source` `.env`、不删数据、不停宿主机 Node 进程；前置失败时不会执行任何 stop/迁移/启动。
- **辅助检查器**：`scripts/check-container-mounts.js` 校验 `.env`、`data/`、`data/keys/`，拒绝指向 `data/keys/` 之外的签名路径（含旧的顶层 `keys/`），并在 Unix 上强制 UID 1000 与私钥 `0600`。
- **Watchtower 改为显式 profile**：`profiles: [auto-update]`，默认不启动，只在 `--watchtower` 时拉起，仍只更新本项目带标签的 gateway 容器。

### 验收结果

| 项目 | 结果 |
| --- | --- |
| `npm run check` | 退出码 0；**426 通过 / 0 失败 / 2 跳过**（两项为 Windows 上按平台跳过的 Unix 权限测试，非本次改动） |
| `npm run build:deploy` | 通过，ZIP 仍为 83 文件，原 ZIP 流程未改 |
| 真实 Docker 构建 | 在本机 WSL `qfli-terminal-test` 执行 `docker build`，镜像构建成功 |
| 真实 Compose 渲染 | production/build × external/bundled 四组 `config --quiet` 全部通过 |
| 镜像内容 | 容器内 UID 1000；`public/assets/fonts/{inter,material-symbols-outlined}.woff2` 与 `vaultsso-fonts.css` 已内置；`.env`、`tests`、`.trellis`、`.github`、`.artifacts`、`scripts/deploy-docker.sh`、顶层 `keys/` 均不存在；审核 SDK 可 `require` |
| 外置模式 | 一键脚本跑通，`healthy`；discovery/JWKS/字体均由镜像提供；schema 版本 8；`trustedProxies` 为 `127.0.0.1/32`、`::1/128`；host 网络；healthcheck 使用 `process.env.PORT` |
| 内置模式 | 一键脚本跑通，`healthy`；MySQL 无宿主机端口映射、只挂 1 个 internal 网络、`enable=false`；前端网关 IP `172.30.46.1` 且容器内默认路由与之一致；`trustedProxies` 为 `172.30.46.1/32` |
| TLS 例外负向 | `DB_BUNDLED=false` + 远程主机 → 报 `Remote production databases require DB_TLS=true`；`DB_BUNDLED=true` + `DB_HOST=remote.example.test` → 报 `DB_BUNDLED=true requires the private Compose service` |
| 持久化 | 两种模式重复执行 `--skip-migrate` 重建后，数据库行、`data/admin-settings.json`、`data/` 内标记文件均保留 |
| 清理 | 容器名、卷、网络与本轮基线一致；无 oauth2 容器/卷/网络残留；`/tmp` 测试目录已删除；`/root/container_implementation` 已不存在 |

完整日志：worktree `.artifacts/container-db-docker-verify.log` 与 `.artifacts/bundled-*-negative.log`。本机 Docker 仅在 WSL 中可用，Windows 主机本身仍无 Docker。

### 用户后续步骤

1. 将 `chore/container-db` 成果按正常发布流程并入 main/tag，验证镜像发布后再部署。
2. 新部署目录只需 `docker-compose.yaml`、`.env`、`data/`；拷入内置 MySQL 模式时补 `docker-compose.mysql.yaml`，需要一键脚本时补 `scripts/deploy-docker.sh`。
3. 已有安装：把原 `.env` 与 `data/` 复制过来，并把原 `keys/` 整个移入 `data/keys/`，把 `.env` 的 `OIDC_SIGNING_KEY_FILE` 改为 `data/keys/oidc-private.pem`（检查器会拒绝旧的顶层路径）；`public/assets/` 不再需要复制。
4. 让容器内 UID 1000 可读 `.env`、`data/keys/`、可写 `data/`；建议 `.env`/私钥 `0600`、`data/` 与 `data/keys/` `0700`。
5. 外置 MySQL：`bash scripts/deploy-docker.sh --db external`；内置 MySQL：先在 `.env` 补 `MYSQL_ROOT_PASSWORD`，再 `bash scripts/deploy-docker.sh --db bundled`。首次迁移按提示备份并暂停写入，或显式加 `--backup-confirmed`。
6. 内置模式若与现有网段冲突，同时修改 `GATEWAY_FRONT_SUBNET` 与 `GATEWAY_FRONT_GATEWAY`；指向宿主机 loopback 的 SMTP/审核地址需改为容器可达地址。
7. Watchtower 默认不启用，验证登录/刷新/MFA/审计 IP 与源端口后再加 `--watchtower`。修改 `.env` 或挂载后必须重跑部署命令强制重建。

## 最新状态：已汇总到 main 并推送

用户明确要求将完整结果汇总到 main，已完成：

- 本地及 GitHub `main` 均为 `e2711697de2e33e948f5b0b57746f445f02ebe01`。远程 main 从 `c28e227` 非强制快进至 `e271169`，没有覆盖远程独有提交。
- 已逐一验证所有 W4 worker、整改汇总、容器 CI 分支均是 main 的祖先，完整结果已包含；未创建新的分支或额外合并提交。
- 在 `D:/MyNewWebProjects/azurekiln-oauth2-release` 的 main worktree 完成汇总，工作树干净。main 文件树与已通过 394/394 测试和 ZIP 验收的容器候选完全一致，无需为快进合并重复跑同一份代码。
- GitHub `Build and release` 的 main push 流水线已触发，run ID `41443700509`，核验时为 `in_progress`。检查成功后将构建并向 GHCR 推送 main/latest/提交标签；本报告尚未将镜像发布记录为成功。
- 未创建版本标签，未部署或修改服务器；本机 Docker 构建/容器启动验收的限制仍保留。下文是此前各次交付与推送的历史记录。

## 后续更新：已按用户指令推送

用户随后明确要求「push上去」，本节记录该次授权后的实际状态；下文其余部分保留首次交付时的验收记录。

- 在容器 worktree 合入最新 `compliance/gateway-w4` 的 `abb907a`，保留 QFLI 专属华为手机号限制及真实 MySQL 列探测修复，没有修改主工作区代码。
- 新增提交：`e5f046f chore(integration): include latest gateway compliance fixes`；`a5d54f0 docs(backend): align MySQL column probe guidance`；`e271169 docs(db): clarify prepared column probe limitation`。后两项只同步规范和注释，不改变 SQL 或执行行为；均无署名或生成标记。
- 合并后最终 `npm run check` 退出码 0，**394/394 通过**，零失败、零跳过；日志为容器 worktree 的 `.artifacts/container-push-check.log`。ZIP 重新验证通过，仍为 83 文件；`git diff --check` 通过。
- 已使用非强制、原子推送将两个确切提交推送到 GitHub，并通过远程 refs 复核：`compliance/gateway-w4` → `abb907a`；`chore/container-ci` → `e271169`。
- 未更新远程 `main` 或创建标签。该容器分支推送按配置运行分支检查，不满足镜像发布 job 的 main/tag 条件；本次未执行镜像发布或服务器部署。未提交任何未跟踪的任务副本、报告或 `docs/compliance/`。
- Docker 本地构建/健康启动仍未验证，原配置、迁移和切换待办继续适用。上线前还需将候选代码按发布流程集成到 main/tag、验证镜像并完成部署验收。

## 首次交付记录

## 分支与提交

- 独立 worktree：`D:/MyNewWebProjects/azurekiln-oauth2-container`
- 分支：`chore/container-ci`
- 基线：`compliance/gateway-w4` 的 `1c1efbc`。
- 已提交以下四个 Conventional Commits，提交信息无署名或生成标记：

| 短哈希 | 提交信息 |
| --- | --- |
| `3a8998c` | `build(docker): containerize gateway with scoped updates` |
| `6df4563` | `ci(github): verify and publish gateway images` |
| `364ea19` | `ci(cnb): gate gateway image publishing on checks` |
| `db0ef99` | `docs(deploy): document container setup and gateway migration` |

代码改动全部提交；worktree 另保留未提交的任务规划副本和研究记录，未将其任务元数据带入提交。主工作区本任务仅写入本报告，未修改其代码、索引、分支或任务状态。范本仓库只读；未 push、触发 CI、部署、连接或修改服务器，未改动 `D:/安全评估报告`。

## 改动

- Node 24 多阶段 Dockerfile，锁文件安装生产依赖，安装前提供本地审核 SDK tgz，最终镜像也保留 tgz。运行用户为 `node:node`（UID/GID 1000），直接启动 Node，使用既有 OIDC 发现接口作 HTTP 健康检查。
- `.dockerignore` 使用运行文件白名单及最终密钥排除规则；不将真实 `.env`、私钥、持久化数据、宿主机字体图标或本地依赖纳入构建上下文。
- 生产 Compose 拉取指定镜像，只向宿主机 loopback 发布端口；只读绑定 `.env`、`keys/`、`public/assets/`，可写绑定 `data/` 保存后台 SMTP/Turnstile 设置。MySQL 继续使用外部服务。
- Watchtower 固定 `nickfedor/watchtower:1.23.2`，同时使用启用标签、项目 scope 和本网关容器名过滤，自身更新标签为 false。本地构建 Compose 可独立使用，网关更新标签为 false，Watchtower 默认 profile 不启用。
- GitHub push/PR 执行共享 `npm ci` / `npm run check`；只有检查通过的 main push、`v*` tag push 发布 GHCR。CNB main/tag 使用同一检查脚本，在串行检查成功后才构建和发布。
- 两平台共享镜像标签规则：main 发布 `main`、`latest`、`sha-<12位提交>`；版本标签发布同名标签和提交标签，只有稳定的 `vMAJOR.MINOR.PATCH` 更新 latest，预发布不更新 latest。
- 更新 `.env.example`、README、LF 规则，新增英文 `.trellis/spec/backend/deployment.md` 并登记索引。补充外部 MySQL TLS、非 root 文件权限、容器代理信任、`X-Real-IP` / `X-Real-Port`、显式迁移、切换回退及 `.env` 修改后强制重建的契约。既有 ZIP 打包实现未改动。

## 验收结果

| 项目 | 结果 |
| --- | --- |
| `npm ci --no-audit --no-fund` | 通过 |
| 最终 `npm run check` | 退出码 0；语法/浏览器引用检查 117 文件；388/388 测试通过，0 失败、0 跳过 |
| `npm run build:deploy` | 通过，校验后的 ZIP 包含 83 文件 |
| 两份 Compose、GitHub workflow、`.cnb.yml` | PyYAML 四份解析和重复键检查通过；另外检查了发布门禁、生产更新过滤和本地 profile/标签 |
| 3 个 CI Bash 脚本 | Git Bash 语法检查通过 |
| 镜像标签逻辑 | 16 个场景通过，覆盖 main、稳定版、预发布、其他 v 标签及非法输入 |
| CNB 发布脚本 | 6 个 mock-Docker 场景通过，覆盖默认/自定义配置、预发布、构建失败后禁止 push、无效 ref 和缺少 token；未调用真实 Docker |
| `git diff --check`（含最终提交范围） | 通过 |
| Docker 构建、启动至 healthy、真实 Compose config | **未执行：本机没有 Docker/Compose 命令**。YAML 解析和 mock 测试不等于容器构建/启动验证 |
| 远端 GitHub/CNB 流水线 | 未触发，未发布镜像 |

完整应用检查日志在 worktree `.artifacts/container-final-check.log`；部署 ZIP 在 `dist/azurekiln-oauth2.zip`；本地实现验收记录在任务副本的 `research/ci-verification.md`。独立 Trellis 复核已完成；修正文档中 `.env` 读取一次及显式 override 的操作说明后，无其他待修复发现。

## 需用户配置：GitHub / CNB / secrets

1. 集成本分支与其他网关 worker 的成果，复核后由用户自行进入正常 main/tag 发布流程。本次未合并主工作区、未推送，也未产生可供服务器拉取的新镜像。
2. GitHub 默认不需要新增 PAT secret：使用内置 `GITHUB_TOKEN`，发布 job 声明 `packages: write`。确认组织/仓库政策允许 Actions 发布 GHCR 包，并按需设置包可见性、仓库关联和拉取访问权。实际镜像路径为小写的 `ghcr.io/<owner>/<repo>`。
3. 在 CNB 创建或镜像同步目标仓库，启用云构建与 Docker 制品库并确认写权限。默认使用平台 `CNB_DOCKER_REGISTRY`、`CNB_REPO_SLUG_LOWERCASE`、`CNB_TOKEN_USER_NAME`、短期 `CNB_TOKEN`；不需要将长期密码写入 YAML。默认镜像为 `<CNB_DOCKER_REGISTRY>/<CNB_REPO_SLUG_LOWERCASE>`。
4. 如需自定义 CNB 发布目标，在仓库配置中设置 `CNB_IMAGE`、`CNB_REGISTRY`、`CNB_REGISTRY_USER`，并将 `CNB_REGISTRY_PASSWORD` 放入机密配置；均不要写入 Git。自定义 image 的 registry 与登录目标应一致。
5. 服务器 `.env` 中的 `GATEWAY_IMAGE` 必须改成实际已发布的仓库和渠道；示例地址不代表镜像已发布。准备真实数据库、JWT、SMTP、审核等应用配置；保留原 JWT 密钥和签名私钥。
6. 私有镜像需要服务器 Docker 登录凭据（只读拉取权限）。Watchtower 还需专用 override，将正确的 Docker `config.json` 只读挂载至 `/config.json`；仅宿主机登录不够。相关命令必须同时显式传入生产和该 override 两个 `-f` 文件。登录文件、真实 `.env`、私钥不入 Git。

## 需用户执行：容器验证与服务器切换

以下为后续运维步骤，本次均未执行：

1. 在有 Docker 的隔离环境，用测试配置、密钥、资源及支持验证 TLS 的测试 MySQL，执行 `docker compose -f docker-compose.build.yaml build` 和 `docker compose -f docker-compose.build.yaml up -d --wait gateway`。补验非 root 身份、镜像无密钥、SDK 可用、挂载权限和 healthy 状态。
2. 为本网关准备新的专用部署目录，复制 Compose、真实 `.env`、现有 `keys/`、`public/assets/` 和 `data/admin-settings.json`。备份数据库、JWT/签名密钥及后台设置；保留旧部署目录和进程配置。仅调整这些部署副本权限，使 UID/GID 1000 能读取密钥、写入 data；不要修改其他应用的目录或权限。
3. 设置唯一 `COMPOSE_PROJECT_NAME`，选择实际 `GATEWAY_IMAGE` 和临时空闲的 `GATEWAY_PORT`。容器内部固定监听 `0.0.0.0:3146`；不要在 `.env` 中保留只能由原宿主进程访问的数据库/SMTP/审核地址。外部生产 MySQL 必须 `DB_TLS=true`，私有 CA 路径须在容器内可读并正确验证主机名。
4. 拉取并检查：`docker compose -f docker-compose.yaml pull gateway`，然后 `docker compose -f docker-compose.yaml run --rm --no-deps gateway npm run check:config`。如需结构升级，先备份并使用专用迁移账号显式执行同方式的 `npm run init-db`，随后恢复应用数据库账号；启动入口不自动迁移。
5. 先只启动网关：`docker compose -f docker-compose.yaml up -d --wait gateway`。观察容器日志和健康状态，验证发现文档/JWKS、字体图标、登录/MFA、刷新令牌。此时保持 Watchtower 未启动。
6. 保留宿主机宝塔/Nginx，确认容器看到的实际代理 socket peer 后，将 `TRUST_PROXY` 配成该地址的 `/32`（IPv6 `/128`），避免信任整个私网。Nginx 保留 `Host`、`X-Forwarded-For`、`X-Forwarded-Proto`、`X-Real-IP`、`X-Real-Port`。修改 `.env` 或挂载后执行 `docker compose -f docker-compose.yaml up -d --force-recreate --wait gateway`。
7. 只切换本网关的 Nginx upstream 至验证端口，或安排停止旧网关、释放原端口后切换；不停止其他应用。验证 HTTPS、登录、令牌刷新及新审计记录的真实 IP/源端口，健康探针不能替代这些验收。
8. 确认发布渠道和数据库兼容后，才启动本网关 Watchtower。后续结构升级前先停止该 updater、备份并完成显式迁移；修改配置需要强制重建，不能依赖自动更新读取新配置。
9. 回退先停止本网关 Watchtower，将 Nginx upstream 切回保留的旧网关，或固定到已记录的旧镜像 digest 并重建网关。涉及数据库迁移时遵循已验证的备份/兼容性回退方案，不能仅退镜像。

## 未完成项

- 真实 Docker 构建、启动健康检查、镜像内容和实际 Compose 解析，因本机 Docker 不可用待补验。
- 远端 CI、镜像发布、服务器切换与线上联调由用户后续处理；本次按要求未执行。
- 无已知未完成的实现或待修复测试失败。
