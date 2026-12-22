# ADR-019：OpenAPI 3.1 契约与空间资源路径演进

- **Status：** PROPOSED（WB-R2A 评审稿；未批准、未实施；细化但取代 `WB-R1_ADR-019_openapi_alignment.md`）
- **Date：** 2026-12-22
- **Related：** `docs/openapi/openapi-v1.1.yaml`、`docs/blueprint/openapi/openapi-v1.yaml`、`docs/blueprint/docs/04-api-contract.md`

## Context

冻结蓝图以 OpenAPI 3.1 为契约来源，使用 `/workspaces/{workspaceId}/...` 资源路径；当前已实现 API 为 `/api/v1/entries`、`/documents`、`/search`、`/audit`、`/export` 等扁平路径，通过 `x-lifeos-workspace-id` 选空间，仓库此前缺少与实现一致的机器可读契约。冻结的 `blueprint/openapi/openapi-v1.yaml` 仅覆盖蓝图端点（events/timeline/search/exports 等），与现实现不完全一致，且包含尚未实现的 SSE/AI 端点。

## Decision

1. 新增 `docs/openapi/openapi-v1.1.yaml`（OpenAPI 3.1.0）作为**当前已实现 API 的权威机器可读契约**：认证、dashboard、entries、documents、search、audit、export、health；不把未实现端点写入可调用路径（未来 AI/SSE 由 WB-R5 补入）。
2. 契约明确：
   - 响应信封 `{ data, meta:{requestId,createdAt} }` 与错误信封 `{ error:{code,message,requestId,details?} }`；
   - 分页 `PagedResult { items, total, nextCursor }`、搜索 `SearchResult { query, entries, documents, nextCursor, totals }`，`nextCursor` 不透明且绑定模式/查询；
   - 写操作：创建 `Idempotency-Key`（同键重放、不同载荷 `409 IDEMPOTENCY_CONFLICT`）；编辑/归档/删除强制 `version` 乐观锁（`409 VERSION_CONFLICT`）；导出 `POST /export` 需 `{confirmed:true,includeOriginals?}`；
   - 错误码集合：`INVALID_REQUEST`、`INVALID_CURSOR`、`INVALID_DOCUMENT`、`UNAUTHENTICATED`、`CSRF_FAILED`、`FORBIDDEN`、`WORKSPACE_FORBIDDEN`、`NOT_FOUND`、`VERSION_CONFLICT`、`IDEMPOTENCY_CONFLICT`、`RATE_LIMITED`、`EXPORT_FAILED`、`INTERNAL_ERROR`、`NOT_READY`。
3. 兼容演进：旧扁平路径保留为 v1 别名（不删除）；未来规范路径 `/api/v1/workspaces/{workspaceId}/...` 在实现时同步加入契约并返回 `Deprecation`/`Link` 头，不在此之前伪造可用端点。与冻结 `openapi-v1.yaml` 的差异记录在 `WB-R2A_DELIVERY.md` 与本 ADR。
4. 契约与 `packages/contracts` 常量/类型保持一致；由后续测试校验路径/错误码集合（尚未实现，列入 WB-R2B 待办）。

## Alternatives

- 直接把冻结 `openapi-v1.yaml` 当现行契约：包含未实现 AI/SSE 端点，误导客户端，否决。
- 暂不写契约继续以代码为准：违反 FROZEN ADR-006/合同来源原则，否决。

## Consequences

- 正面：客户端与审查有单一真实契约；分页/幂等/错误码不再口口相传。
- 成本：每次 API 变更需同步 YAML 与 `packages/contracts`；空间路径迁移需版本化兼容。
- 兼容性：本 ADR 不修改运行时行为；仅文档新增。

## Migration

WB-R2B 再实装规范空间路径与契约一致性测试；旧扁平路由至少保留两个次版本或至 v2 移除的独立 ADR。不涉及数据迁移。

## Security

契约标注所有受保护端点需要会话 Cookie + CSRF（仅写操作）+ 活动空间；不暴露物理路径；错误响应不返回内部堆栈；导出确认写入审计；下载附件头保持 `attachment` + `nosniff`。

## Approval

Owner 尚未批准；状态 PROPOSED。
