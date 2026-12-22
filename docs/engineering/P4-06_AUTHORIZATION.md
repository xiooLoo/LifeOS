# P4-06 ~ P4-09 授权与执行记录

**日期：** 2026-12-22
**状态：** 已获 Owner 授权并执行完成（待 Owner 启动验证）
**适用任务：** P4-06、P4-07、P4-08、P4-09

## 1. Owner 指令原文

> 继续 P4-06，按方案 A 走，剩余开发计划也由你决定，不要再跟我确定了，所有任务都开发完成后，我只需要启动项目验证最终效果即可。

## 2. 解释与授权范围

- **方案 A（延续 P4-04/P4-05 的环境边界）**：唯一规范源码位于极空间 NAS 的 `LifeOS_App`；Mac 运行镜像 `$HOME/.cache/lifeos/runtime` 仅通过 DevBridge 单向同步；数据库仅使用本机一次性 PostgreSQL 18.7 实例 `lifeos_p404_dev @ 127.0.0.1:55432`（含已批准的 `0005_core_schema.sql`、`0006_core_rls.sql` 迁移执行）；依赖仅安装在本机 runtime，不新增外部 npm 包或工作空间。
- **自主规划**：Agent 自行决定并连续执行 P4-06 至 P4-09，不再逐项请求确认：
  - P4-06：`core` 内容 schema、RLS、数据访问层、POSIX 存储适配器、测试；
  - P4-07：业务 API（收件箱、时间轴、搜索、文档上传/下载、审计、导出、仪表盘）与认证守卫；
  - P4-08：Web 前端接入真实 API（登录 + 各业务页面 + Vite 代理）；
  - P4-09：一键本地启动脚本、合成演示数据、工程文档更新与全量验证。
- **交付目标**：Owner 只需在 NAS 源码目录执行 `pnpm start:local`（或 `bash scripts/dev/start-local.sh`），打开 `http://127.0.0.1:5173`，使用默认本地账号 `owner` / `lifeos-local-demo-2026` 登录即可在浏览器验证完整效果。

## 3. 保持不变的禁止项

- 未执行 Build、未部署、未使用 Docker、未修改任何 NAS 服务或连接非本机数据库。
- 未执行 Git commit/push；改动保留在工作树中供 Owner 审阅。
- 未新增外部 npm 依赖或工作空间；`pnpm-lock.yaml` 仅在 `apps/api` importer 增加工作空间链接（`@lifeos/domain`、`@lifeos/storage`）。
- 未写入任何真实个人数据；演示数据为脚本生成的合成内容。
- 本地凭据与数据目录均位于 `$HOME/.cache/lifeos/`，不进入仓库。

## 4. 合并闸门说明

P4-06 ~ P4-09 将 Gate B（设计/迁移审阅）、Gate C（执行窗口）与 Gate D（验收报告）合并为一次连续执行：迁移 SQL 在写入后立即校验并在本机一次性库执行；交付证据与限制项统一记录在 `P4-06_TO_P4-09_DELIVERY.md`。Owner 的最终启动验证即为 Gate D 确认。
