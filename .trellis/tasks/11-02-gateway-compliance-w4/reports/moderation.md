任务5已完成并提交（2026-11-02，上海时间）。

**提交与位置**

- `52d740b feat(profile): integrate shared content moderation`。提交信息无署名、无附加 trailer。
- 分支：`compliance/w4-moderation`；基线：`fix/admin-mfa-polish` 的 `4955375`。
- Worktree：`D:/MyNewWebProjects/azurekiln-oauth2-w4-moderation`。
- 契约：审核服务 README 提交 `e95e7ff`；官方 SDK：`@azurekiln/moderation-client@0.1.0`，源提交 `457bfa9`。
- 已提交 `vendor/azurekiln-moderation-client-0.1.0.tgz`，SHA-256：`e63df6cf97b73fb67dcf33d41b0a5b1c42ea20f1c1908374ef3a337c9fcaaab5`。依赖、锁文件和部署文件清单均使用仓库内 tarball，无相邻仓库依赖。

**改动**

- 新增 `services/moderation.js` 薄封装，仅调用官方 SDK 的 `ModerationClient.checkText`，不含词库、审核算法或自行实现的服务 HTTP 协议。
- `/api/profile`、`/oauth2/profile` 的实际昵称/简介变更使用 `profile_name`、`profile_description` 场景审核。仅 `pass` 允许保存；`block/review` 返回 400 `content_rejected`；缺配置、SDK/服务异常或无效结果返回 503 `moderation_unavailable`，固定提示“审核服务暂不可用”。错误不暴露原文、密钥或上游详情。
- 审核先于改邮箱发码/验码、密码写入、凭证撤销和资料写入。未变文本与只修改安全字段不触发审核；既有认证、OAuth scope 和固定会话期限保持有效。
- 确认没有头像图片文件上传实现。已移除个人资料页头像 URL 输入、提示及提交字段，API 拒绝实际头像替换（含 data URI/清空）；兼容旧表单提交原头像值，保留已有外部身份头像展示。
- `.env.example`、`check-config` 增加 `MODERATION_BASE_URL`、`MODERATION_APP_ID`、`MODERATION_API_KEY`。预检显示配置及 SDK 安装状态、不远程请求、不输出密钥；保持 TLS 证书校验。
- 更新审核边界 spec 和测试 fixture 的环境隔离。仅提交本任务 18 个文件，未合并其他 worker 分支。

**测试结果**

- 相关测试退出 0，59/59 通过：`node --test tests/moderation.test.js tests/moderation-sdk.test.js tests/configuration.test.js tests/phone-api.test.js tests/session-duration.test.js tests/deploy-package.test.js`。
- 正式 SDK 快照最终 `npm run check` 退出 0：Syntax 111 文件；348/348 tests 通过；Fail/Skip/Cancelled/Todo 均为 0。执行时间 08:09:49—08:13:08，命令耗时 198.428 秒。
- 真实已安装 SDK 对隔离本地 HTTP fixture 验证精确路径、鉴权头、JSON 请求，以及通过/拦截/人工审核/畸形响应/500/401/重定向/断连。验证拒绝前无资料、验证码、密码或凭证副作用。
- `npm ci --ignore-scripts` 从锁文件重装成功；ZIP 测试确认携带 SDK tarball 且 manifest/lock 一致。未执行部署。
- 限定桌面/手机浏览器烟测通过，验证实际资料表单保存、400/503 反馈和头像输入移除；已查看两种尺寸截图。此浏览器烟测使用隔离 SDK 桩，真实 SDK 传输另由上述 HTTP 契约测试覆盖。
- 独立 `trellis-check` 全范围复核通过，无修复项；`git diff --check` 通过。
- 日志与截图位于 worktree 的 `.artifacts/moderation-related-final.log`、`.artifacts/moderation-check-final.log`、`.artifacts/moderation-profile/`。

**需用户处理事项**

- 审核服务部署后提供网关专用 appId 与至少 32 字符的 API key，并设置上述三项环境变量；本次均保留占位，未硬编码租户或密钥。生产服务地址须为 HTTPS，或本机 loopback HTTP。
- 在审核服务配置并检查网关租户的词库及 `profile_name`、`profile_description` 场景策略。`review` 也会拒绝当前修改，不会自动发布。
- 由集成者合并本分支，并由用户安排后续配置、部署及真实服务验收。本 worker 按要求未 push、未部署、未改任何线上环境，也未修改 `D:/安全评估报告`。

**未完成项**

- 任务5代码与本地验证无未完成项。SDK 已在等待窗口内就绪并完成正式 tgz 接入，不再有待补 SDK 步骤。
- 真实部署服务/实际词库和线上凭据的联调未执行：用户尚未提供服务地址、appId、密钥，且本次明确禁止部署及线上改动。
- 可用性记录：06:45/06:57 仓库尚不存在；07:05 README 已出现；07:15 SDK 未就绪；07:25 定时检查发现 SDK；07:53 核实正式提交 `457bfa9`。等待未触发超时兜底，定时检查进程已退出。
