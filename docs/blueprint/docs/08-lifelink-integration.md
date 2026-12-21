# 08 · LifeLink 外部系统接入规范

## 1. 目标

LifeLink 是连接器层，不是数据库同步脚本集合。它让 LifeOS
可以读取授权外部系统的项目状态、资料索引和任务结果，同时保持源系统独立运行。

## 2. 接入原则

1.  外部系统继续拥有自己的数据库和业务逻辑。
2.  LifeOS 不直接连接外部生产数据库。
3.  使用官方 API、只读导出或受控文件交换。
4.  每个连接器使用独立身份、最小权限和可撤销 token。
5.  外部 ID 通过 `integration.external_mapping` 映射到 LifeOS ID。
6.  每次同步保存 cursor、来源、时间和源版本。
7.  同步操作必须幂等、限流、可重试。
8.  初次接入只读；写操作必须另行审批。
9.  不同步密码、API Key 或其他不必要敏感字段。
10. 任何连接器故障都不能影响 LifeOS 核心档案功能。

## 3. 连接器契约

每个 Connector 提供： -
`describeCapabilities()`：说明可读取的数据类别、写能力和权限 scope。 -
`healthCheck()`：检查连接状态，不输出凭据。 -
`pullChanges(cursor, limit)`：增量读取变更。 -
`getResource(externalId)`：读取单个资源。 -
`normalizeResource()`：转换为标准 DTO，保留源 ID 与来源。 -
`mapExternalId()`：建立外部对象映射。 -
`planAction()`：未来生成待审批动作。 -
`executeApprovedAction()`：未来仅执行有有效审批的动作；V0.1/V0.3
不开放。

## 4. 同步数据模型

`integration.connector` -
connector_id、name、provider、status、scopes、secret_ref、created_at

`integration.sync_cursor` -
connector_id、workspace_id、cursor、last_success_at、last_error_code

`integration.external_mapping` -
connector_id、external_id、entity_id、external_version、last_seen_at -
UNIQUE `(connector_id, external_id)`

同步保留
`source_type=INTEGRATION`，不得把外部系统内容伪装成本人亲自录入。

## 5. 现有系统接入顺序

### 国风运营系统

-   第一阶段：仅记录项目档案、版本说明、技术决策和只读运行状态（若存在安全
    API）。
-   不默认读取发布账号凭据、完整素材目录或生产数据库。
-   不假设当前端口、目录、框架、API
    路径或数据库结构；需在后续获得源码和接口文档后确认。
-   未来共享模型网关、素材检索和内容生产能力时，仍保留账号/工作空间隔离。

### 见微与其他创作账号

-   账号、内容库、素材授权、发布记录分别隔离。
-   不把不同账号的发布记录、授权和统计合并为一个身份。
-   首次只读；发布动作必须有内容预览、目标账号、时间和审批记录。

### Trilium

-   优先官方 API 或标准导出。
-   先导入副本并对比数量、附件和链接。
-   不修改 Trilium 原始数据库，不在初次接入时双向同步。
-   保留原始导出包和导入映射。

## 6. 接入验收

-   连接器使用只读凭据。
-   源系统关闭或 token 撤销时，LifeOS
    仍可查看已同步副本并标注"来源暂不可用"。
-   同一变更重复同步不产生重复对象。
-   变更/删除能映射到正确源对象。
-   连接器日志不泄露 token 或完整私人内容。
-   未经批准不能执行外部写操作。
