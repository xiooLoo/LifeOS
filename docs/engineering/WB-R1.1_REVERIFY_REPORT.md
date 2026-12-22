# WB-R1.1 P08 复验结果报告

**日期：** 2026-12-22 18:42（+08:00）
**依据：** Owner 指示“先跑 P08，把复验结果整理成一份报告”
**源码基线：** `dev @ a342db1` + 工作树未提交补充（5 个文件，见第 2 节）
**环境：** Mac DevBridge runtime（源与 NAS 已同步）；本机一次性 PostgreSQL 18.7（`127.0.0.1:55432`，独立隔离库）
**证据级别：** WorkBuddy 自跑结果，**不是 GPT 独立复验通过**

## 1. 执行命令与原始输出

```text
cd <NAS LifeOS_App>
bash scripts/devbridge/devbridge.sh sync
  -> [devbridge] 已单向同步 NAS -> Mac runtime

cd ~/.cache/lifeos/runtime
bash scripts/test/run-integration.sh
  -> [lifeos-test] creating isolated database lifeos_test_mxykqz2i_22c4b0 on localhost:55432
  -> 9 integration test files executed via vitest (in-process Fastify inject)
  -> ✓ tests/integration/health.test.ts (3 tests) ...（其余 8 文件同为 ✓）
  -> Test Files  9 passed (9)
  -> Tests       75 passed (75)
  -> Duration   14.51s (tests 74%, import 25%, transform 1%)
  -> [lifeos-test] dropped isolated database lifeos_test_mxykqz2i_22c4b0
  -> exit code 0
```

隔离库由运行器新建、应用已审阅迁移 0001–0006、写入 `lifeos_test_guard` 运行标记，运行结束即 drop；未连接、未修改演示库 `lifeos_p404_dev` 与 Docker 数据卷。

## 2. 本次被验证的 P08 内容

`tests/integration/permissions-api.test.ts` 新增 P08（接口级，真实 Fastify 路由 + 隔离 PostgreSQL）：

1. 对 INBOX 对象同时存在 ALLOW（READ+EXPORT）与 DENY（EXPORT）授权时，导出排除该对象（DENY 优先）。
2. 对另一 INBOX 对象同时存在 ALLOW（READ）与 DENY（READ）时，导出排除该对象（READ 被拒同样阻断导出）。
3. 已过期的对象级 DENY EXPORT 不再阻止导出（该记录重新出现在导出包中）。
4. 已撤销（`revoked_at` 非空）的对象级 DENY EXPORT 不再阻止导出。
5. 对象级 DENY（READ+EXPORT）撤销后，DOCUMENT 重新进入导出且原件被读取、SHA-256 校验通过（`original.verified=true`）。
6. 工作空间级已过期与已撤销的 DENY EXPORT 均不阻塞导出；导出 200。
7. 断言 `manifest.counts = {entries:3, documents:1}`、`manifest.files` 长度 1、被排除的两条记录不出现在 `entriesJsonl`/`entriesMarkdown` 中。

配套（已提交 `a342db1`/本轮工作树中均通过 `pnpm test`）：
- `tests/unit/permissions.test.ts`（19 项）覆盖策略层同样的冲突/过期/撤销组合与工作空间 DENY。
- `tests/unit/frontend-behavior.test.ts`（22 项）覆盖 INTERVAL 开放起点/终点原文保留与 A→B、退出的迟到成功/失败模拟。
- `apps/web/src/behavior.ts` 的 `exportOutcomeApplies` 已由 `ProfileView.vue` 在创建 Blob/下载/通知前调用。

## 3. 当前测试统计（原始统计汇总）

| 套件 | 命令 | 结果 | 说明 |
|---|---|---|---|
| 类型检查 | `pnpm typecheck` | 11 工作空间 + core `tsc --noEmit -p tsconfig.core.json` 通过 | 最近一次 18:36 执行 |
| Lint | `pnpm lint` | 严格 tsc + Prettier 全部通过 | 最近一次 18:36 执行 |
| 单元测试 | `pnpm test` | **12 文件 / 96 项通过** | 最近一次 18:36 执行；保留基线 76 项 |
| 集成测试 | `bash scripts/test/run-integration.sh` | **9 文件 / 75 项通过** | 18:42 本次执行（含 P08）；隔离库已 drop |
| 合计 | — | **21 文件 / 171 项通过** | 均为合成数据；不含浏览器 E2E |

集成分文件：health 3、permissions-api 8（P01–P08）、pagination-export 9（L01–L04、E01–E04）、idempotency-time 6、iam 17、auth 11、auth-api 14、core 4、core-api 4 = 75。

## 4. 未运行项

- 真实浏览器 E2E / 视觉交互（P1-C 与编辑三态为纯函数/模拟覆盖，非浏览器验证）。
- 本轮未执行 build、Docker 镜像重建/重启/部署、migration/建删库（隔离库建删由运行器在授权范围内完成）、备份恢复演练。
- 未运行 WB-R2 映射/回填/迁移（仅设计草案）。
- 未自动 commit/push（工作树中 5 个补充文件与文档更新仍未提交；`a342db1` 未推送，`origin/dev` 仍为 `5973a25`）。

## 5. 影响与回滚

- 数据：无 schema/数据变更；仅隔离测试库写入后销毁。
- 安全/权限：P08 证明导出路径对对象级与工作空间级 DENY 的冲突/过期/撤销行为符合“默认拒绝、DENY 优先、过期/撤销失效”，且被拒原件不会被读取。
- 性能/兼容性：与 `WB-R1.1_DELIVERY.md` 一致（时间轴排序键 / 旧时间轴游标 400、同步导出内存容量限制待后续）。
- 回滚：未部署新镜像、未迁移；保留卷回退流程见 `WB-R1.1_DELIVERY.md` 第 6 节。禁止 `--reset`/`--volumes`/`down -v`。

## 6. 结论与剩余风险

- P08 接口级复验通过；WB-R1.1 的自动化证据现为：单元 12 文件/96 项、集成 9 文件/75 项全部通过。
- 剩余风险：无真实浏览器 E2E；时间轴新排序键缺表达式索引；同步导出内存容量风险；`WB-R1.1_DELIVERY.md` 与 `WB-R1.1_REVIEW_REMEDIATION.md` 两份报告并存；未提交改动/未推送提交待 Owner/GPT 复核决定。
- **停止点：** 等待 GPT 独立复核 WB-R1.1，未开始 WB-R2。
