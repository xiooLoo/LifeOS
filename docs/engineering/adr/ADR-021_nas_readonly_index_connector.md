# ADR-021：极空间 NAS 只读索引连接器（LifeLink 第一阶段）

- **Status：** PROPOSED（暂缓实施；Owner 于 2026-12-24 决定先按蓝图开发剩余功能与模块，见 `docs/engineering/WB-R4_BLUEPRINT_REMAINING_ROADMAP.md`；未批准、未实施、未执行迁移）
- **Date：** 2026-12-24
- **Related：** `docs/engineering/WB-R3_NAS_READONLY_INDEX_DESIGN.md`、`docs/blueprint/docs/08-lifelink-integration.md`、`packages/connector-sdk/src/index.ts`、`AGENTS.md`

## 变更申请（CHANGE_CONTROL 模板）

```text
ADR ID: ADR-021
提出人: 开发智能体（依据 Owner 2026-12-24 授权边界）
背景: Owner 希望将极空间 NAS 中 Trilium、M.2/SATA 各存储池的文档统一纳入 LifeOS 管理、查看；当前 LifeLink 仅有只读契约，无具体实现，integration 表未迁移，nas-prod 未部署。
要解决的问题: 在不复制原件、不修改源系统、不触碰其他容器的前提下，建立可持续增量的 NAS 资料目录、元数据与统一检索，并为后续受控导入保留外部 ID 映射。
当前冻结决策: F0 数据主权与人类最终控制；08-LifeLink 规定外部系统保留所有权、只读优先、不直连外部生产数据库、写操作另行审批；AGENTS.md 禁止未授权扫描 NAS 其他容器与目录。
提议变更: 加性引入 integration.* 索引表与 NasReadOnlyConnector，实现白名单只读扫描、SHA-256 增量、cursor、外部映射与确定性归类；阶段 1 不复制原件、不提供原件下载、不启用 AI。
备选方案: (A) 全量复制进 core.document；(B) 直接连接 Trilium/其他容器数据库；(C) 仅用外部搜索工具替代。
影响的表/API/模块: 新增 integration.connector / sync_cursor / external_mapping / resource_index；新增 packages/connector 连接器实现与 apps/worker 调度（后续）；Web 新增只读「NAS 资料」视图；不修改 core.entry / core.document / iam 现有表。
历史数据迁移: 无；加性迁移，不回填现有业务表。
安全与隐私影响: 索引与日志不含凭据、密钥、证件、病历与财务明细；默认仅元数据，正文片段需显式开启；RLS + 默认拒绝授权；不暴露 NAS 绝对路径。
备份和恢复: 索引为派生数据，可全量重建；源 NAS 数据不变，无需源端恢复。
测试及验收: 合成数据单元测试 + 隔离库集成测试；只读哈希抽样、重复同步幂等、增量与删除映射、权限边界、NFS 故障隔离（见设计稿 §10）。
回滚: 停止调度 → 清理 integration.resource_index（派生数据）→ 按回滚脚本卸载 integration 迁移；源端无改动。
Owner 决策: 待确认
```

## Context

用户诉求覆盖 NAS 全量私有资料，但现有工程实现仅为 `core.entry` / `core.document` 单工作空间内容内核，文档原件上限 10 MiB，且 `nas-prod` 未部署。若直接全量入库，将造成存储翻倍、超限失败、归类失真与源系统越权风险。蓝图第 8 章已给出 LifeLink 连接器原则与 `integration.*` 三表模型，`packages/connector-sdk` 已定义只读接口，但二者尚未落地。

Owner 于 2026-12-24 明确选择：只读索引优先；首批范围为 `M.2/文档空间`、`Trilium` 官方导出、`SATA/抖音原料Data`；本轮仅产出设计与 ADR，不实施。

## Decision

1. **两层策略**：阶段 1 只读索引（不复制原件、不提供下载）；阶段 2 经 Owner 勾选后受控导入 `core.entry` / `core.document`；阶段 3 基于 ADR-020 的 `ops.job` 做持续增量与删除映射。
2. **连接器契约**：实现 `ReadOnlyConnector`，仅暴露 `describeCapabilities` / `healthCheck` / `pullChanges` / `getResource`；路径白名单与排除规则前置，禁止任意 Shell、网络外发与写操作接口。
3. **加性数据模型**：在蓝图 `integration.connector`、`integration.sync_cursor`、`integration.external_mapping` 基础上，新增 `integration.resource_index` 存只读元数据、`relative_path`、`sha256`、`source_mtime`、`indexed_at`、`deleted_at`；`(connector_id, external_id)` 唯一；全部启用 RLS，`lifeos_app` 最小权限无 DELETE。
4. **增量与幂等**：`size + mtime` 变化触发 SHA-256 复算；cursor 含安全重叠窗口；`UPSERT` 保证重复同步不产生重复对象；NFS 异常即停且不推进 cursor。
5. **归类规则**：仅确定性路径/扩展名规则；不从 `mtime` 推断事件发生时间；AI 推断不得自动成为 `OWNER_CONFIRMED` 事实，本阶段 AI 关闭。
6. **Trilium 边界**：仅消费官方导出包或只读 API 结果；不读取其运行数据库、不连接其容器、不修改原始笔记。
7. **来源标注**：所有索引对象标注 `source_type=INTEGRATION`，不伪装为 Owner 手工录入；已索引对象在源不可用时仍可标注「来源暂不可用」查看。
8. **部署前提**：真实同步实施前需确定 `nas-prod` 部署，避免仅同步到 Mac 本机临时实例。

## Alternatives

- **A. 全量复制原件至 `core.document`**：受 10 MiB 单文件上限限制，影音与备份类不适用，存储翻倍且归类错误难回滚；否决为阶段 1 方案，保留为阶段 2 的选择性能力。
- **B. 直连 Trilium 或其他容器数据库**：违反蓝图第 8 章与 `AGENTS.md` 禁止项，且存在损坏源库风险；否决。
- **C. 仅依赖 NAS 自带搜索/WorkBuddy 检索**：无法沉淀外部 ID 映射、来源追溯与后续受控导入，也不在 LifeOS 内统一授权；否决。

## Consequences

- 正面：零原件复制、零源端改动、可幂等重试、可完整回滚；为后续导入建立稳定 `external_id` 与来源追溯基础。
- 成本：需要维护白名单、cursor 与 NFS 轮询；阶段 1 只能「查看与检索」而不能直接编辑原件；正文全文检索需后续评估。
- 未决：Trilium 导出包实际格式、boostnotes 结构解析范围、索引正文片段是否开启、各源 workspace 与敏感等级最终映射、`nas-prod` 拓扑。

## Security

- 默认拒绝授权；索引列表与搜索逐对象校验 workspace、敏感等级与用途；RLS 纵深防御。
- 凭据、密钥、Cookie、证件、病历、财务明细不进入索引与日志；审计仅记录类型、数量、结果与错误码。
- 对 Web 仅展示相对路径，不泄露 NAS 绝对路径；阶段 1 不提供原件下载。
- 不在网络断开、NFS 只读或锁异常时继续同步或写库。

## Migration

仅为草案：加性迁移 `0010_integration_index.sql`（名称待正式排号确认）+ RLS 授权。实施前须先在隔离库用合成数据完成预检、应用、幂等、权限与回滚演练；不触碰演示库、生产库与真实资料。

## Approval

Owner 尚未批准；状态 PROPOSED（暂缓）。2026-12-24 Owner 决定暂停 NAS 资料同步，优先完成蓝图剩余功能与模块；本轮仅授权设计交付，未授权代码修改、迁移或数据同步。
