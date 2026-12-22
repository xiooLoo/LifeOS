# ADR-019（草案）：OpenAPI 契约对齐与 API 版本策略

- **状态：** DRAFT（待 Owner 审阅，未批准、未实施）
- **日期：** 2026-12-22
- **提出：** WB-R1 整改（对应 REVIEW-P4-01 第三节第 8 条、WB-R1 第 5 项）
- **相关：** `docs/blueprint/openapi/openapi-v1.yaml`、`docs/blueprint/docs/04-api-contract.md`、`packages/contracts/src/index.ts`

## 1. 背景

当前实现（P4-07 / WB-R1）暴露 `/api/v1/entries`、`/api/v1/documents`、`/api/v1/search`、`/api/v1/export` 等扁平路径，并以 `x-lifeos-workspace-id` 指定空间；冻结 OpenAPI v1 使用 `/workspaces/{workspaceId}/events`、`/timeline`、`/search`、`/exports` 等空间资源路径，包含 `/conversations/{id}/runs`、SSE 与运行事件等。两者在资源命名、空间传递、导出语义与部分响应结构上不一致，且仓库尚无机器可读的现行 OpenAPI 文件。

## 2. 决策（草案）

### 2.1 版本与路由

- API 版本维持 `/api/v1`；资源空间化通过路由前缀迁移，不使用破坏性重命名：
  - 规范路径（新增）：`/api/v1/workspaces/{workspaceId}/entries`（后续随 ADR-018 演进为 `events`/`memories`）、`/documents`、`/timeline`、`/search`、`/audit`、`/exports`、`/dashboard`。
  - 过渡别名（保留）：现有 `/api/v1/entries` 等继续可用，`workspaceId` 从 `x-lifeos-workspace-id` 读取；两者指向同一服务方法，并在响应头返回 `Deprecation`/`Link` 指向规范路径。
  - 规范路径中的 `workspaceId` 与会话可用空间不一致时返回 `403 WORKSPACE_FORBIDDEN`，不再静默回退。
- 首个引入空间化路径的版本为 v1.1（向后兼容的次版本）；删除别名须在 v2 或 Owner 明确批准的弃用期内进行。

### 2.2 分页、幂等与并发契约（沿用 WB-R1 成果并写入 OpenAPI）

- 列表返回：`{ items: T[], total: number, nextCursor: string | null }`（是否还有下一页由 `nextCursor !== null` 表示）；搜索返回 `{ query, entries, documents, nextCursor: string | null, totals: { entries, documents } }`（两条结果流共用一条游标）。游标为不透明字符串，客户端不得解析；类型或查询参数不匹配返回 `400 INVALID_CURSOR`。
- 导出：`POST /exports` 请求体 `{ confirmed: true, includeOriginals?: boolean }`；WB-R1 当前为同步返回完整 `ExportBundle`（`200`）。契约标注为 `200` 同步实现，目标态（WB-R4 备份/导出任务）改为 `202` + `exportJobId`，`GET /exports/{exportJobId}` 查询状态与下载；两阶段以相同响应字段 `manifest` 兼容。
- 写请求：创建接受 `Idempotency-Key`（同键同载荷重放返回首次结果，不同载荷 `409 IDEMPOTENCY_CONFLICT`）；更新/归档/删除使用 `version` 字段做乐观锁（`409 VERSION_CONFLICT`），对应蓝图 `If-Match` 可后续以 ETag 兼容层补充。
- 错误信封保持 `{ error: { code, message, requestId, details? } }`，并在 OpenAPI 中枚举 `code` 与 HTTP 状态映射（`INVALID_REQUEST` 400、`UNAUTHENTICATED` 401、`FORBIDDEN`/`WORKSPACE_FORBIDDEN`/`CSRF_FAILED` 403、`NOT_FOUND` 404、`VERSION_CONFLICT`/`IDEMPOTENCY_CONFLICT` 409、`RATE_LIMITED` 429、`EXPORT_FAILED`/`INTERNAL_ERROR` 500、`NOT_READY` 503）。

### 2.3 契约文件与校验

- 在仓库新增 `docs/openapi/openapi-v1.1.yaml`（由 `packages/contracts` 的类型与常量人工同步维护，不引入新依赖），作为现行机器可读契约；蓝图 `openapi-v1.yaml` 保持冻结不改，差异记录在本 ADR 与 `docs/engineering` 报告。
- 增加单元测试校验契约与实现的一致性（路径清单、必填字段、错误码集合与 `packages/contracts` 常量比对），避免文档漂移；不生成运行时代码。
- 后续 AI 相关端点（`/conversations/{id}/runs`、SSE 事件）在 WB-R5 模型网关实现时按冻结蓝图补充，本轮不提供占位路由（遵守“不得以页面占位或关闭功能视为验收通过”）。

### 2.4 发布与变更流程

- 契约变更需随 PR/提交附带本 ADR 或新 ADR，破坏性变更须提升主版本并在 `docs/engineering/WB-*` 报告中列为“数据/API 影响”。
- 服务端响应统一使用 camelCase，数据库 snake_case；OpenAPI 中显式声明时区/时间格式（ISO 8601 UTC 微秒字符串、`LifeEventTime` 六精度判别联合）。

## 3. 影响与回滚

- 过渡期内旧客户端不受影响（别名保留、字段只增不减）；规范路径为纯新增，回滚只需移除新路由与契约文件，不影响既有 API。
- 将同步导出改为异步任务涉及接口语义变更，须在 WB-R4 单独 ADR 并保留同步兼容期。

## 4. 未决问题（需 Owner 确认）

1. 规范路径采用 `/entries` 过渡还是直接随 ADR-018 切换为 `/events` + `/memories`。
2. 同步导出在 WB-R4 改为异步 job 的兼容期长度。
3. 是否将 `If-Match`/ETag 作为 v1.1 的正式并发契约（当前为 `version` 字段）。
