# 09 · 开发规范与工程治理

## 1. 仓库结构

``` text
lifeos/
├── apps/
│   ├── web/
│   ├── api/
│   └── worker/
├── packages/
│   ├── contracts/
│   ├── database/
│   ├── domain/
│   ├── permissions/
│   ├── storage/
│   ├── model-gateway/
│   ├── connector-sdk/
│   ├── ui/
│   └── config/
├── integrations/
├── infrastructure/
│   ├── compose/
│   ├── backup/
│   └── recovery/
├── tests/
│   ├── unit/
│   ├── integration/
│   ├── security/
│   └── e2e/
├── docs/
├── openapi/
├── diagrams/
├── AGENTS.md
├── pnpm-workspace.yaml
└── package.json
```

## 2. 代码分层

后端模块遵循： - Controller：HTTP 解析、DTO 校验、调用应用服务。 -
Application Service：用例编排、事务边界。 -
Domain：业务规则、实体和值对象，不依赖 NestJS。 -
Repository/Adapter：数据库、文件、模型、外部系统实现。 -
Policy：集中执行授权、敏感等级和外传决策。

禁止 Controller 直接拼
SQL；禁止领域层直接调用模型供应商；禁止跨模块直接访问 Repository。

## 3. 命名与格式

-   TypeScript 开启 strict。
-   文件名 kebab-case；类名 PascalCase；变量 camelCase。
-   数据库表/字段 snake_case。
-   API JSON 字段 camelCase；数据库映射由 repository 处理。
-   时间统一 ISO 8601；传输 UTC；保留业务时区字段。
-   金额未来用 decimal string + currency，禁止 JS number 浮点金额。
-   所有 API 输入经过运行时校验。
-   禁止 `any` 作为长期逃逸类型；确需使用需说明原因。
-   不把数据库模型直接返回前端。

## 4. 依赖管理

-   使用 pnpm workspace。
-   锁文件提交 Git。
-   禁止 `latest`、浮动 tag 和未固定镜像。
-   新依赖需说明用途、维护状态、许可证、体积和安全风险。
-   优先标准库和已有依赖，避免重复引入。
-   依赖升级先在独立分支验证，不自动批量升级主版本。

## 5. 测试策略

-   Unit：领域规则、时间精度、权限策略、数据转换。
-   Integration：数据库事务、组合外键、RLS、文件暂存、outbox、幂等。
-   Security：跨空间越权、附件绕过、Prompt
    Injection、路径穿越、CSRF、会话撤销。
-   E2E：快速记录、确认归档、时间轴、搜索、导出、删除。
-   Recovery：从备份恢复到空白实例，检查哈希、数量和权限。
-   测试只用合成数据；禁止复制真实人生档案到测试环境。

## 6. CI 检查

默认可执行： - format check - lint - typecheck - unit tests -
integration tests（测试数据库） - dependency audit / secret scan -
migration validation - OpenAPI lint

**默认禁止自动执行生产 build、打包、部署或 NAS 操作。**
如某个任务确实需要 build，必须在任务说明中单独请求并获得 Owner 授权。

## 7. Git 约定

-   `main` 保持可审阅状态。
-   功能分支：`feat/<task-id>-<short-name>`。
-   修复分支：`fix/<task-id>-<short-name>`。
-   提交信息采用 Conventional Commits。
-   每个 PR 关联任务 ID、变更说明、测试结果和风险。
-   不提交 `.env`、数据库 dump、真实文件、日志和密钥。

## 8. 数据库迁移

-   SQL migration 是权威变更记录。
-   每个 migration 有唯一递增版本和清晰说明。
-   迁移必须支持空库初始化；重要变更先扩展后收缩。
-   删除列/表、重命名、改变语义、批量改写数据均视为破坏性变更。
-   破坏性变更先输出影响分析、备份和恢复方案，等待批准。
-   禁止开发智能体自行执行生产迁移。

## 9. 文档治理

每个新模块至少更新： - PRD / ADR - API/OpenAPI - 数据字典 - 权限矩阵 -
测试验收 - 运行和恢复说明

文档与实现不一致时，先记录差异，不得默默修改冻结契约。
