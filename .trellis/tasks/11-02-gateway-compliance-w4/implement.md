# 执行计划

| 窗格 | 代理 | 工作 | worktree 名 |
|---|---|---|---|
| w38:p2 | pi | 任务1 华为手机号强制 | huawei |
| w38:p3 | pi | 任务2 qfli 关闭邮箱注册 | register |
| w38:p4 | pi | 任务3 日志 IP/端口/365天/可信代理 | logs |
| w38:p6 | codex | 任务4 注销接口 | erase |
| w38:p7 | codex | 任务5 内容审核接入 | moderation |
| w38:p5 | pi | 集成合并、全量测试、验收记录、部署 | （主工作区） |

每个 worker：
1. `git worktree add ../azurekiln-oauth2-w4-<名> -b compliance/w4-<名> fix/admin-mfa-polish`，在其中 `npm ci`（或复用依赖）。
2. 读 AGENTS.md、本任务 prd/design、相关 `.trellis/spec/backend/*`。
3. 实现 + 测试（`node --test tests/<相关>.test.js`，再 `npm run check`）。
4. Conventional Commits 提交（如 `feat(auth): ...`），不加任何署名行。
5. 在 `.trellis/tasks/11-02-gateway-compliance-w4/reports/<名>.md` 写简报：提交哈希、改动、测试结果、需用户处理事项。

集成（p5，等其余完成后）：
1. 创建 `compliance/gateway-w4`，合并 5 个分支，解决冲突，`npm run check`（及可运行的 browser 测试）全过。
2. 逐条执行任务书验收标准，写 `acceptance.md`（每条：方法、结果、证据）。
3. `npm run build:deploy`；若有已知部署通道则部署并线上复测，否则把部署步骤列为用户事项。
4. 清理 worktree。
