# WB-R3 · 极空间 NAS 只读索引与受控同步设计

- **状态：** DRAFT（设计稿；未批准、未实施、未执行迁移、未读取真实资料正文）
- **日期：** 2026-12-24
- **依据：** `docs/blueprint/docs/08-lifelink-integration.md`、`docs/blueprint/docs/03-data-model.md`、`docs/blueprint/docs/05-security-privacy.md`、`packages/connector-sdk/src/index.ts`、`AGENTS.md`
- **关联 ADR：** `docs/engineering/adr/ADR-021_nas_readonly_index_connector.md`（PROPOSED）

## 1. Owner 已确认的范围（2026-12-24）

| 决策项 | 结论 |
|---|---|
| 同步深度 | **只读索引优先**：先建立目录、元数据、哈希与统一检索，不复制原件 |
| 首批数据源 | `M.2/文档空间` 笔记、`Trilium` 官方导出、`SATA/抖音原料Data` |
| 本轮授权 | **仅出设计与 ADR**：不改业务代码、不执行数据库迁移、不读取私人文件内容、不连接或探测其他容器 |

本文件不宣称任何同步能力已实现；文中 API、表、任务均为待评审设计。

## 2. 现状与边界

### 2.1 已实现能力（可作为后续落点）

- `core.entry`：收件箱（`INBOX`）与时间轴（`ARCHIVED`），含时间精度六态、敏感等级 1–3、幂等键、乐观锁、软删除。
- `core.document` + `core.document_version`：单版本文档原件，100 B–10 MiB，SHA-256 校验，存储于 POSIX Vault；API 默认上传上限 5 MiB。
- `core.audit_log`：append-only 审计。
- `packages/connector-sdk`：`ReadOnlyConnector` 契约（`describeCapabilities` / `healthCheck` / `pullChanges` / `getResource`），无具体实现。
- IAM 与 `@lifeos/permissions`：默认拒绝、workspace 隔离、敏感等级与用途检查。

### 2.2 未实现能力（本设计不假设其存在）

- `integration.*` 三表、`core.entity/event/source/revision`、`vault.*`、`ops.job/outbox` 均未迁移；ADR-018/019/020 均属 PROPOSED。
- `apps/worker` 无任务处理器；ModelGateway 无供应商实现（AI 关闭）。
- 十二大领域专业表与菜单未实现；`nas-prod` 未部署，当前仅 Mac 本机 `lifeos-local`。

### 2.3 冻结与硬约束

- F0：数据主权、删除权、人类最终控制不可由开发智能体改变。
- 外部系统继续拥有自己的数据与业务逻辑；LifeOS 不直连外部生产数据库；初次接入只读；写操作须另行审批。
- 不同步密码、API Key、Cookie、证件、病历、财务明细与私人档案正文进入索引或日志。
- `AGENTS.md` 禁止未经逐次授权扫描/探测 NAS 其他容器、服务和目录；禁止修改 Trilium、见微、国风运营系统。

## 3. 数据源白名单与接入方式

所有路径与格式在**获得 Owner 针对该源的逐次授权后**才进入扫描；本轮仅登记候选范围。

| 源 ID | 候选路径 | 资料形态 | 接入方式 | 备注 |
|---|---|---|---|---|
| `nas-docs-m2` | `M.2/文档空间`（boostnotes 多套、evenoteNotes 等） | Markdown、JSON、笔记附件 | NFS 只读挂载扫描 | 跳过 `.git`、`.stfolder`、`.DS_Store`、`.*` 隐藏目录与 `._*` AppleDouble 文件；是否解析 boostnotes JSON 与附件需单独确认 |
| `nas-trilium-export` | Owner 指定的 Trilium 官方导出落盘位置 | Trilium 导出包（格式待核实） | 仅消费官方导出文件 | **不读取 Trilium 运行数据库、不连接其容器、不修改原笔记**；导出包本身按敏感资料处理 |
| `nas-douyin-data` | `SATA/抖音原料Data`（`YYYY-MM-DD/`、`见微Vlog/`、`LifeOS/`） | 见微日包、创作素材与归档 | NFS 只读挂载扫描 | 与既有 `docs/engineering/JIANWEI_FUSION.md` 的统一目录约定保持一致 |

排除规则（索引层默认）：系统/隐藏目录、缓存与临时文件、`.env` 与密钥文件、备份镜像、影音与手机整机备份（除非 Owner 明确加入）、超过索引大小上限的二进制文件仅登记元数据不解析正文。

## 4. 总体架构

```text
[NAS 只读数据源]  ──▶  [NasReadOnlyConnector (ReadOnlyConnector)]
                              │ 白名单 / 排除 / 哈希 / cursor / 限流
                              ▼
                       [integration.* 索引与映射]
                              │ 路径规则归类（确定性，无 AI 自动确认）
                              ▼
                       [Web 只读浏览 / 搜索 / 来源定位]
                              │
                              └─(阶段 2，另行授权)─▶ [core.entry / core.document]
```

组件职责：

1. **Connector 层（只读）**：`packages/connector-sdk` 的实现，使用 NFS 只读挂载路径或极空间只读文件 API；严格路径白名单与规范化，拒绝 `..` 与符号链接逃逸；禁止任何写/删除/移动接口。
2. **索引层**：维护 `integration.connector`、`integration.sync_cursor`、`integration.external_mapping`、`integration.resource_index`（均为加性新表，见 §5）。
3. **归类层**：确定性路径规则表（工作空间、类别、敏感等级、时间精度来源）；AI 仅可生成待确认候选，且本阶段不启用。
4. **展示层**：Web 新增「NAS 资料」只读视图与全局搜索合并入口；仅展示相对路径与来源标签，不暴露 NAS 绝对路径、不提供原件下载（阶段 1）。

## 5. 数据模型草案（加性迁移，未执行）

遵循蓝图 `integration` 三表，并补充只读索引表；全部带 `workspace_id`，启用 RLS，`lifeos_app` 最小权限、无 DELETE。

| 表 | 关键列 | 约束与作用 |
|---|---|---|
| `integration.connector` | `id`、`name`、`provider`、`status`、`scopes[]`、`secret_ref`、`created_at` | 独立身份与能力声明；`secret_ref` 仅为引用，禁存凭据 |
| `integration.sync_cursor` | `connector_id`、`workspace_id`、`cursor`、`last_success_at`、`last_error_code` | 每次同步保存进度与错误码；`PK(connector_id, workspace_id)` |
| `integration.external_mapping` | `connector_id`、`external_id`、`entity_id NULL`、`external_version`、`last_seen_at` | `UNIQUE(connector_id, external_id)`；阶段 1 `entity_id` 为空，仅保留外部身份 |
| `integration.resource_index` | `workspace_id`、`connector_id`、`external_id`、`relative_path`、`display_name`、`category`、`workspace_hint`、`sensitivity`、`mime_detected`、`byte_size`、`sha256 NULL`、`source_mtime NULL`、`indexed_at`、`deleted_at NULL` | 只读索引主表；`UNIQUE(connector_id, external_id)`；`sha256` 仅对允许读取正文的文本计算；路径不进入公开日志 |

约定：

- `external_id` 采用 `connector_id` 域内稳定标识（规范化相对路径或官方导出的节点 ID），**不直接明文暴露 NAS 绝对路径**；`relative_path` 仅在授权视图内展示。
- 索引记录标注 `source_type=INTEGRATION`，不得伪装成 Owner 手工录入。
- `category` 使用受控枚举或注册表，避免自由文本语义漂移；阶段 1 仅建立映射所需基础类别。

## 6. 扫描、增量与一致性算法

1. **白名单前置**：规范化根路径，逐条校验是否位于授权白名单；命中排除规则则跳过并记录计数，不记录敏感路径明细。
2. **首次全量**：按目录递归（NFS 使用轮询式遍历，不依赖 inotify/FSEvents），对每个文件记录 `size`、`mtime`、`relative_path`、MIME 嗅探结果；对白名单内小文本文件计算 SHA-256 并提取有限文本片段用于检索（上限待评审，默认 ≤ 512 KiB）。
3. **增量判定**：`size + mtime` 变化时重算 SHA-256；哈希一致则仅更新 `last_seen_at`，不重建索引。cursor 采用「目录扫描序号 + 水位时间」，并对时钟回拨保留安全重叠窗口。
4. **幂等与限流**：以 `(connector_id, external_id)` 为唯一键 `UPSERT`；单轮批次上限、请求间隔与 NFS 超时退避可配置；NFS 只读/超时/锁异常时立即停止本轮同步并保留 cursor，不推进水位。
5. **删除语义**：本轮未见的已索引对象先标记 `deleted_at`（软删除），停止展示与检索；保留映射以备复用；不触发源端删除，也不自动删除已归档的 LifeOS 副本。
6. **故障隔离**：连接器异常不得影响 `core.entry` / `core.document` 的核心读写；健康状态可标注「来源暂不可用」，已索引副本仍可查看。

## 7. 归类与映射规则（阶段 1 仅确定性规则）

映射优先级：显式目录规则 > 文件扩展名规则 > 兜底 `UNKNOWN`，不猜测、不伪造时间与事实。

| 源 | 目标 workspace 建议 | 归类与敏感等级策略 |
|---|---|---|
| `M.2/文档空间` | `PERSONAL`（笔记）/ 按子目录另行映射 | Markdown/笔记文本 → 候选 `MEMORY/NOTE`；敏感等级默认 2，文件名或路径命中敏感关键词时保守提高并仅索引元数据 |
| `Trilium 官方导出` | `PERSONAL` 或 `CREATOR`（待 Owner 指定） | 按导出包内树状结构与标签映射；附件仅登记元数据，正文提取范围另行确认 |
| `SATA/抖音原料Data` | `CREATOR` | `YYYY-MM-DD/` 可按目录名映射为 `DAY` 精度（仅作为目录线索，不写为人生事件）；`见微Vlog/` 与 `LifeOS/` 分目录归类 |

时间精度：不从 `mtime` 推断事件发生时间；`mtime` 仅作为「文件修改时间」元数据展示。进入 `core.entry` 前必须由 Owner 确认时间精度与原文。

## 8. 权限、安全与隐私

- 索引读取与搜索必须经过 `@lifeos/permissions` 的 workspace 与敏感等级检查；RLS 为纵深防御。
- 索引正文片段按敏感等级过滤；S3/S4 内容默认不进入全文检索片段。
- 不采集、不索引、不上传 `.env`、密钥、Cookie、token、证件、病历与财务明细；`source_ref` 与日志禁止凭据形态字段。
- 审计只记录连接器 ID、对象类型、数量、结果与错误码，不记录完整私人路径或正文。
- 连接器无网络外发与任意 Shell/路径能力；不允许把文档内容发送到云端模型（AI 当前关闭）。

## 9. 后续阶段（需另行授权，本轮不实施）

- **阶段 2 受控导入**：Owner 在索引视图中勾选对象 → 生成 `core.entry`（`INBOX`，`source_type=IMPORT`，幂等键 `connector:external_id:sha256`）或 `core.document`（≤10 MiB，SHA-256 校验）；确认后归档。
- **阶段 3 持续同步**：基于 ADR-020 的 `ops.job` 实现定时调度、租约、重试与死信；Trilium 写回与跨系统操作仅通过 `planAction()` 生成待审批动作，不自动执行。
- **部署前提**：`nas-prod` 部署决策（容器运行时、数据目录、NFS 只读挂载、TLS 与入口）需在真实同步前完成，否则仅同步到 Mac 本机实例。

## 10. 验收标准（实施阶段适用）

1. 只读验证：同步前后对白名单目录做哈希抽样，源文件 mtime / size / 内容零变化。
2. 幂等：同一轮重复执行两次，`resource_index` 与 `external_mapping` 行数不变。
3. 增量：修改单个白名单文件后仅该对象 `external_version` 改变。
4. 删除映射：移出白名单或删除源文件后对象停止检索，`deleted_at` 非空，源端无写操作。
5. 权限：无 grant 时列表/搜索返回空或 403；敏感内容不外泄；日志无路径正文与凭据。
6. 故障隔离：断开 NFS 挂载时核心 API 健康、索引状态标注「来源暂不可用」、cursor 不前进。
7. 测试：Vitest 单元测试 + 隔离库集成测试（合成数据），不触碰演示库与真实资料。

## 11. 风险、限制与回滚

| 风险 | 限制与缓解 |
|---|---|
| 首轮扫描规模未知（boostnotes、日包、导出包文件量未盘点） | 分批扫描 + 批次上限 + 只读抽样盘点；Owner 逐源授权后按目录扩大 |
| Trilium 导出格式与节点/附件结构未核实 | 先在隔离目录用合成导出包验证解析器，再决定是否纳入真实导出 |
| 索引正文片段仍属私人资料 | 默认仅元数据，正文片段需显式开启并按敏感等级过滤 |
| NFS 不稳定 | 轮询、超时退避、异常即停、cursor 不推进；不在网络抖动时写库 |
| 与 WB-R2 内核迁移冲突 | 本设计表全部加性、独立 schema，不依赖 ADR-018/019/020 完成 |

**回滚方式：** 停止连接器调度 → 删除 `integration.resource_index` 副本（或 `TRUNCATE` 该表，仅索引派生数据）→ 保留 `integration.*` 映射与 cursor 供审计，或按迁移回滚脚本整体卸载；源 NAS 数据全程未改动，无需回滚源端。

## 12. 待 Owner 决策

1. 三个数据源各自的**精确目录白名单**与排除项（是否包含 boostnotes JSON 与附件、Trilium 导出包落盘位置）。
2. 索引正文片段是否开启（默认关闭，仅元数据）。
3. 各源默认 workspace 与敏感等级映射是否按 §7 执行。
4. 是否先安排 `nas-prod` 部署方案，再实施同步。
