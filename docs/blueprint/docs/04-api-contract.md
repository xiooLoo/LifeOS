# 04 · API 契约规范

## 1. 基础规范

-   前缀：`/api/v1`
-   数据格式：JSON UTF-8；流式问答使用 SSE。
-   API 资源 ID 使用 UUID。
-   所有业务请求必须包含并校验 `workspaceId`。
-   DTO、OpenAPI Schema 与数据库实体分离。
-   列表采用游标分页：默认 20，最大 100。
-   写请求使用 `Idempotency-Key`；更新使用 `If-Match` 或
    `expectedVersion`。
-   不返回 NAS 绝对路径、SQL、堆栈、token 或内部密钥。
-   API 通过统一授权策略，不能只依赖前端隐藏按钮。

## 2. 身份与会话

V0.1 使用 Owner 本地账户、Argon2id 密码哈希、短期会话与可撤销的 opaque
session cookie。Cookie 使用 HttpOnly、Secure、SameSite；状态变更请求做
CSRF 防护。可在后续增加 Passkey/MFA。

核心接口： - `POST /auth/login` - `POST /auth/logout` - `GET /me` -
`GET /workspaces`

公开注册关闭。登录失败限速。会话表只保存 token hash，不保存明文 token。

## 3. 核心资源接口

  ------------------------------------------------------------------------------------------------
  方法                    路径                                          说明
  ----------------------- --------------------------------------------- --------------------------
  GET/POST                `/workspaces/{wid}/entities`                  查询/创建实体

  GET/PATCH/DELETE        `/workspaces/{wid}/entities/{id}`             详情、版本更新、软删除

  GET                     `/workspaces/{wid}/entities/{id}/revisions`   版本历史

  POST                    `/workspaces/{wid}/entities/{id}/restore`     从旧版本生成新版本

  GET/POST                `/workspaces/{wid}/events`                    事件查询/创建

  GET                     `/workspaces/{wid}/timeline`                  时间轴游标分页

  GET/POST                `/workspaces/{wid}/people`                    人物查询/创建

  GET/POST                `/workspaces/{wid}/places`                    地点查询/创建

  POST                    `/workspaces/{wid}/relations`                 建立关系

  GET/POST                `/workspaces/{wid}/inbox`                     收件箱查询/文本采集

  POST                    `/workspaces/{wid}/inbox/{id}/review`         接受/拒绝整理结果

  POST                    `/workspaces/{wid}/uploads`                   初始化上传

  PUT                     `/workspaces/{wid}/uploads/{id}/content`      上传暂存文件

  POST                    `/workspaces/{wid}/uploads/{id}/complete`     校验并提交文件

  GET                     `/workspaces/{wid}/documents/{id}/download`   授权下载

  GET                     `/workspaces/{wid}/search`                    全局检索

  POST                    `/workspaces/{wid}/conversations`             创建 AI 会话

  POST                    `/workspaces/{wid}/conversations/{id}/runs`   发起只读问答

  GET                     `/workspaces/{wid}/runs/{id}/events`          SSE 事件流

  POST                    `/workspaces/{wid}/runs/{id}/cancel`          取消问答

  POST                    `/workspaces/{wid}/exports`                   创建导出任务

  GET                     `/workspaces/{wid}/exports/{id}`              查询导出状态

  GET                     `/admin/audit`                                Owner 查看审计

  GET                     `/admin/backups`                              查看备份验证状态

  GET                     `/health/live`                                最小存活检查

  GET                     `/health/ready`                               依赖就绪状态，仅内网访问
  ------------------------------------------------------------------------------------------------

## 4. 创建事件请求示例

``` json
{
  "title": "开始大学生活",
  "category": "EDUCATION",
  "time": {
    "precision": "YEAR",
    "startDate": "2013-01-01",
    "endDateExclusive": "2014-01-01",
    "rawText": "2013 年"
  },
  "description": "来到西安开始求学。",
  "sensitivity": 2,
  "verification": "OWNER_CONFIRMED"
}
```

服务端不得把只有年份的资料转换成某一天的精确时间戳。`startDate` 和
`endDateExclusive` 表达范围，`precision` 表达真实精度。

## 5. 统一响应与错误

成功响应示例：

``` json
{
  "data": {
    "id": "00000000-0000-4000-8000-000000000001",
    "version": 1
  },
  "meta": {
    "requestId": "req_example",
    "createdAt": "2026-12-21T06:00:00Z"
  }
}
```

错误响应：

``` json
{
  "error": {
    "code": "VERSION_CONFLICT",
    "message": "记录已被更新，请刷新后重试。",
    "requestId": "req_example",
    "details": {}
  }
}
```

常见状态码： - 400：参数不合法 - 401：未登录或会话失效 - 403：无权操作 -
404：资源不存在或为避免泄露而隐藏存在性 - 409：幂等冲突、状态冲突 -
412：If-Match 版本不匹配 - 413：上传过大 - 415：不支持的媒体类型 -
422：业务校验失败 - 429：限流 - 503：依赖暂不可用

错误详情不得泄露其他工作空间资源是否存在。

## 6. 幂等与并发

-   创建、上传完成、Inbox 接受等写操作必须支持幂等键。
-   同一工作空间内 `Idempotency-Key` 唯一；保存请求摘要和最终响应。
-   同一个 key 但请求体不同，返回 409。
-   PATCH 必须带 expectedVersion 或 If-Match。
-   事件发布采用 Transactional Outbox；消费者至少一次投递并通过 event ID
    去重。
-   任务使用租约和重试；超过次数进入可见死信状态，不静默丢弃。

## 7. SSE 事件契约

事件类型： - `run.started` - `message.delta` - `citation` -
`run.completed` - `run.failed` - `run.cancelled`

每条事件包含 `id`、`event`、`data`；支持 `Last-Event-ID`
断线续传。只有收到 `run.completed`
才视为成功。取消与网络中断不能被前端误显示为完成。

## 8. 领域事件

首批： - `entity.created` - `entity.updated` - `entity.deleted` -
`inbox.received` - `inbox.reviewed` - `document.committed` -
`search.index.requested` - `export.completed` - `backup.completed` -
`backup.verified`

事件 envelope： - `eventId` - `schemaVersion` - `workspaceId` -
`aggregateType` - `aggregateId` - `aggregateVersion` - `occurredAt` -
`actorId` - `payload`（只含必要、非敏感字段）

## 9. 文件上传规则

-   先申请 upload session，再传输，再 complete。
-   服务端验证文件大小、文件魔数、MIME、哈希和空间配额。
-   文件先放 quarantine/staging；检查通过后才可被业务对象引用。
-   文件下载每次重新鉴权；不使用可长期有效的公开 URL。
-   原始文件名只作为显示信息，存储 key 使用随机
    ID/哈希，不直接拼接路径。
