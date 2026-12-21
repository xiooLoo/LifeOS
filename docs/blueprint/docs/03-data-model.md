# 03 · 核心数据模型与数据库规范

## 1. 数据建模原则

-   一个对象一个稳定 ID；跨领域通过关系关联，不复制事实。
-   `core.entity` 是统一目录，不是把所有业务属性塞入 JSONB 的万能表。
-   专业属性放在各自扩展表；原始文件与派生索引分离。
-   所有业务记录归属 `workspace_id`；跨空间默认禁止。
-   时间精度必须显式表达；不能把"1994 年"伪造成某一天的时间戳。
-   每个 AI 生成或推断内容都标记来源、模型和确认状态。
-   删除权覆盖当前记录、历史版本、派生索引和可清理备份。
-   原始资料优先；摘要、向量、缩略图和标签建议都可重建。

## 2. Schema 划分

  ------------------------------------------------------------------------------------------------------------------------------------------------------------------
  Schema                                                                     内容                                                            V0.1
  -------------------------------------------------------------------------- --------------------------------------------------------------- -----------------------
  `iam`                                                                      principal、workspace、membership、grant、session                是

  `core`                                                                     entity、person、place、event、relation、source、revision、tag   是

  `vault`                                                                    blob、document、document_version、attachment、inbox_item        是

  `memory`                                                                   entry、entry_revision                                           是（基础笔记）

  `search`                                                                   search_document、term、index_job                                是

  `agent`                                                                    model_provider、conversation、message、run、citation            基础只读问答

  `ops`                                                                      job、outbox、backup_run、export_job                             是

  `audit`                                                                    event                                                           是

  `planning`、`career`、`finance`、`health`、`family`、`creator`、`legacy`   后续领域专业表                                                  暂不创建
  ------------------------------------------------------------------------------------------------------------------------------------------------------------------

## 3. 关键表逻辑契约

### 3.1 身份与空间

`iam.principal` - `id UUID PK` -
`principal_type ENUM(OWNER, AGENT, INTEGRATION)` - `display_name` -
`status` - `created_at`, `updated_at`

`iam.workspace` - `id UUID PK` - `owner_principal_id FK` - `name` -
`workspace_type`（PERSONAL / CREATOR / WORK / FAMILY 等） - `status` -
`created_at`

`iam.membership` - `workspace_id` - `principal_id` - `role` - `status` -
`created_at`, `revoked_at` - PK `(workspace_id, principal_id)`

`iam.grant` - `id` - `workspace_id` - `principal_id` - `resource_type`,
`resource_id` - `actions[]` - `purpose` - `expires_at`, `revoked_at` -
授权必须可撤销、可审计、默认拒绝；拒绝规则优先。

`iam.session` - `id` - `principal_id` - `token_hash`（绝不保存明文
token） - `created_at`, `expires_at`, `revoked_at` - `last_seen_at`,
`ip_hash`（可选、最小化）

### 3.2 统一实体

`core.entity` - `id UUID PK` - `workspace_id UUID` -
`entity_type`（PERSON / PLACE / EVENT / MEMORY / DOCUMENT / PROJECT
等） - `title` - `summary` - `sensitivity SMALLINT`（0--4） - `status` -
`version BIGINT` - `created_by` - `created_at`, `updated_at`,
`deleted_at` - `metadata JSONB`（只放非权威扩展信息） - UNIQUE
`(workspace_id, id)`，为同空间组合外键提供目标键。

### 3.3 人生事件与时间精度

`core.event` - `entity_id` - `workspace_id` - `category` -
`time_precision`：UNKNOWN / YEAR / MONTH / DAY / INSTANT / INTERVAL -
`start_date DATE NULL` - `end_date_exclusive DATE NULL` -
`occurred_at TIMESTAMPTZ NULL` - `timezone TEXT NULL`（IANA 时区） -
`raw_time_text TEXT NULL` - `description` - `verification`：UNCONFIRMED
/ OWNER_CONFIRMED / DISPUTED

规则： - YEAR：`start_date` 为该年 1 月 1 日，`end_date_exclusive`
为下一年 1 月 1 日。 - MONTH：起始为当月 1 日，结束为下月 1 日。 -
DAY：起始为当天，结束为次日。 -
INTERVAL：使用左闭右开日期范围；允许开放端点，但必须有精度和原始描述。 -
INSTANT：使用 `occurred_at`，并保留来源时区。 -
UNKNOWN：不伪造任何日期。 - `raw_time_text`
保存原始表达，如"大学期间""大概 2013 年秋天"；AI
不可擅自改写为确定日期。

### 3.4 人物与地点

`core.person` - `entity_id`, `workspace_id` - `display_name` -
`birthday DATE NULL` - `birthday_precision` - `bio` - `consent_status` -
`is_self BOOLEAN`

`core.place` - `entity_id`, `workspace_id` - `name` - `latitude`,
`longitude`（可空） - `location_precision` -
`address_encrypted_ref`（如未来确有必要） -
精确家庭地址默认不进入普通搜索索引。

### 3.5 关系

`core.relation` - `id`, `workspace_id` - `from_entity_id`,
`to_entity_id` - `relation_type` - `valid_from`, `valid_to` -
`confidence` - `verification` - `created_by`, `created_at`

两端实体必须通过 `(workspace_id, entity_id)`
组合外键约束在同一空间。关系类型使用注册表或枚举，避免自由文本导致语义漂移。

### 3.6 来源与版本

`core.source` - `id`, `workspace_id` - `source_type`（MANUAL / FILE /
IMPORT / API / AI） - `source_ref`（不得存 token 或密码） -
`captured_at` - `content_hash` - `trust_status`

`core.entity_source` - `workspace_id`, `entity_id`, `revision_id`,
`source_id` - `locator`（页码、段落、时间码或文件片段） -
一条事实可有多份来源；AI 推断必须能追溯到来源版本。

`core.revision` - `id`, `workspace_id`, `entity_id` - `version_no` -
`snapshot_json` - `actor_principal_id` - `change_reason` -
`created_at` - UNIQUE `(entity_id, version_no)` -
恢复旧版会创建新版本，不回退或覆盖历史版本。 -
版本历史不是不可删除的永久 WORM；Owner
的合法彻底删除请求必须能清理相关副本。

### 3.7 记忆与笔记

`memory.entry` - `entity_id`, `workspace_id` - `entry_type`（DIARY /
NOTE / KNOWLEDGE / REFLECTION / IDEA） - `content_markdown` -
`memory_layer`（L1--L5） - `epistemic_type`（FACT / SELF_REPORT /
INFERENCE / PREDICTION） - `verification` - `observed_at` -
`generated_by` - AI 推断默认 UNCONFIRMED；不能自动覆盖 OWNER_CONFIRMED
的事实。

### 3.8 文件与版本

`vault.blob` - `id`, `security_scope_id` - `sha256` - `storage_key` -
`size_bytes` - `mime_detected` - `state`（STAGING / VERIFIED / COMMITTED
/ QUARANTINED / DELETED） - UNIQUE `(security_scope_id, sha256)`

`vault.document` - `entity_id`, `workspace_id` - `original_name` -
`mime_type` - `current_version_id`

`vault.document_version` - `id`, `workspace_id`, `document_id`,
`blob_id` - `version_no` - `created_at`, `created_by` - UNIQUE
`(document_id, version_no)`

`vault.attachment` - `workspace_id`, `entity_id`, `document_id`,
`role` - 下载时同时检查实体和文件权限；不暴露 NAS 绝对路径。

文件上传：暂存 → MIME/大小/哈希检查 → 可选恶意文件扫描 → 原子提交 →
建立引用。失败时保留可诊断状态，孤儿文件由延迟清理任务处理。

### 3.9 收件箱与搜索

`vault.inbox_item` - `id`, `workspace_id` - `input_type` - `source_id` -
`blob_id` 或文本内容 - `status`（RECEIVED / PROCESSING / NEEDS_REVIEW /
ACCEPTED / REJECTED / FAILED） - `idempotency_key` - `received_at`,
`reviewed_at`

`search.search_document` - `workspace_id`, `entity_id`, `revision_id` -
`normalized_text` - `sensitivity` - `updated_at`

V0.1 使用 PostgreSQL
元数据过滤、`pg_trgm`/索引及应用层中文切词试验；不宣称 PostgreSQL
原生全文检索已完整解决中文分词。V0.2 再根据真实语料评估
jieba/其他分词器、pgvector
或独立搜索服务。所有检索在进入模型上下文前先做授权过滤。

### 3.10 任务、审计与 AI

`ops.job` - `id`, `workspace_id`, `job_type`, `payload_ref` - `status`,
`attempts`, `next_run_at`, `lease_until` - `idempotency_key`,
`last_error_code`

`ops.outbox` - `id`, `workspace_id`, `event_type`, `aggregate_id`,
`aggregate_version` - `payload_safe_json`, `published_at` -
与业务写入在同一事务提交；payload 不含敏感正文。

`audit.event` - `id`, `actor_id`, `action`, `resource_type`,
`resource_id` - `result`, `request_id`, `occurred_at`, `safe_metadata` -
不存密码、token、病历正文、财务明细或完整 prompt。

`agent.conversation / message / run / citation` - 会话和消息归属
workspace。 - 每次 run 保存模型 ID、策略版本、状态、成本用量及错误码。 -
citation 绑定 `revision_id`、chunk/locator；点击引用时重新授权。 - V0.1
禁止 Agent 工具执行。

## 4. 数据库硬约束

1.  业务表均含 `workspace_id`，使用组合外键防止跨空间引用。
2.  应用 DB 角色非 owner、非 superuser、无 `BYPASSRLS`。
3.  RLS 是纵深防御，不替代应用授权；自定义 GUC 不能抵御已获得任意 SQL
    执行能力的攻击。
4.  每个请求建立事务级身份上下文；连接池归还连接时清理上下文。
5.  写入采用 expectedVersion / If-Match；冲突返回 409/412。
6.  金额未来使用 NUMERIC 定点数 + ISO 4217 币种，不用浮点数。
7.  时间点存 UTC；业务原始时区、精度和原始文字单独保存。
8.  删除必须同步阻止检索并安排索引、缓存、引用和 blob 清理。
9.  索引与 embedding 是派生数据，必须可以重建。
10. 数据库迁移必须版本化、可审阅、先备份再应用。

## 5. 数据生命周期

-   新数据先进入
    Inbox；除用户明确选择"直接创建"外，不自动写入已确认事实。
-   AI 抽取结果以候选实体和候选关系呈现。
-   用户确认后写入正式对象、版本和来源。
-   软删除立即停止 UI、API、搜索、AI 检索访问。
-   彻底删除根据策略清理版本、索引、缓存、附件和无引用 blob。
-   备份保留期内的副本按明确周期过期；删除请求生成最小
    tombstone，恢复时重放，避免旧备份复活已删除数据。
