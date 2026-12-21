# 02 · 技术架构蓝图

## 1. 架构目标

-   小规模单人部署，尽可能少的长期运行服务。
-   领域边界清晰，未来可拆分但现在不微服务化。
-   数据库是结构化事实的权威来源；文件库保存原始资料。
-   AI 是可选计算能力，故障不得影响基础系统。
-   现有 NAS 应用保持独立，LifeOS 不直接接管其数据库或容器。

## 2. 冻结的逻辑架构

``` text
Browser / PWA
      |
HTTPS / LAN Gateway
      |
Web App (Vue 3) ---- REST / SSE ---- API (NestJS)
                                      |
             +------------------------+---------------------+
             |                        |                     |
       Domain Modules            Policy Engine          Model Gateway
             |                        |                     |
       PostgreSQL              AuthZ / Data Class       Local / Remote AI
             |
       Outbox + Job Queue
             |
        Worker Process
          /      \
   Vault Storage  Search Index
             |
        Backup Runner
             |
   Encrypted Offline / Offsite Backup
```

## 3. 运行组件

  组件                 职责                             V0.1
  -------------------- -------------------------------- ---------------------------
  `web`                Vue 页面、PWA shell              必须
  `api`                登录、权限、领域 API、SSE        必须
  `worker`             文件处理、索引、导出、后台任务   必须
  `postgres`           权威结构化数据                   必须
  `vault`              原始文件存储目录/挂载卷          必须
  `backup-runner`      备份、校验、恢复工具             必须，按计划运行
  `model-gateway`      统一模型策略                     可选；可先作为 API 内模块
  `local-model-node`   本地推理                         V0.1 不部署在 NAS
  `connector-host`     外部系统连接器                   V0.3
  `redis`              高并发队列                       不引入，除非有实测证据

## 4. 技术基线

  -----------------------------------------------------------------------------------------
  层                      冻结选择                         版本策略
  ----------------------- -------------------------------- --------------------------------
  前端                    Vue 3 + TypeScript + Vite +      固定主版本；锁文件固定精确版本
                          Pinia + Vue Router               

  UI                      Tailwind CSS +                   不绑定重型后台模板
                          可访问性优先的基础组件           

  编辑                    Markdown                         不将专有编辑器 JSON 作为唯一原文
                          为长期规范格式；编辑器可替换     

  后端                    NestJS 模块化单体                Nest 12.x

  Node                    Node.js 26 Active LTS            使用受支持 LTS，精确补丁版本写入
                                                           `.nvmrc`

  ORM                     Drizzle                          SQL migrations
                                                           为数据库变更权威来源

  数据库                  PostgreSQL 18.x                  先以 18.7
                                                           作为兼容性基线；跟随安全补丁

  向量                    pgvector                         V0.2 后评估；先验证目标架构与 PG
                                                           版本

  API                     REST/JSON + SSE，OpenAPI 3.1     DTO 与数据库模型分离

  任务                    PostgreSQL job/outbox            不提前引入 Redis

  文件                    POSIX Storage Adapter            未来可适配 S3 兼容存储

  部署                    Docker Compose                   镜像固定版本/摘要，不使用
                                                           `latest`

  测试                    Vitest + Playwright + API        合成数据
                          集成测试                         

  监控                    结构化日志、健康检查、备份告警   不采集敏感正文
  -----------------------------------------------------------------------------------------

### 版本核对说明（2026-12-21）

-   Node.js 26 已进入 Active LTS；NestJS 12.x 与 Node 兼容要求已核对。
-   PostgreSQL 19.0 已发布，但为减少新主版本和扩展组合风险，V0.1 先以
    PostgreSQL 18.x
    为兼容基线；完成目标架构镜像、扩展、备份恢复测试后再决定是否采用
    19。
-   pgvector 不属于 V0.1 必需依赖；V0.2 才加入兼容性验证。
-   版本号只冻结主版本与升级政策；确切补丁版本、镜像 digest
    和依赖锁文件在本地预检后生成。

## 5. 模块边界（NestJS）

-   `identity`：身份、会话、登录安全
-   `workspace`：空间、成员、授权
-   `life-core`：实体、人物、地点、事件、关系、来源、版本
-   `inbox`：采集、待处理、确认、拒绝
-   `vault`：上传、文件版本、下载、删除
-   `timeline`：时间轴查询与过滤
-   `search`：关键词检索、索引任务
-   `assistant`：会话、只读问答、引用
-   `model-gateway`：供应商适配、数据外传策略、预算
-   `jobs`：任务租约、重试、死信
-   `export`：通用归档包
-   `backup`：备份状态与验证
-   `audit`：安全和关键操作审计
-   `system`：健康检查和设置

模块之间通过应用服务/领域接口调用，禁止互相直接访问对方 ORM
Repository。跨模块写入必须在明确事务边界内完成。

## 6. 关键架构规则

1.  领域服务不依赖具体 UI 或模型厂商。
2.  AI 不直接访问 PostgreSQL、文件系统或 Docker。
3.  所有外部动作通过独立权限策略；V0.1 不注册可执行工具。
4.  Worker 使用独立最小权限数据库角色。
5.  文件内容不存入 PostgreSQL 大字段；数据库只存元数据、引用和版本。
6.  不允许 Web 容器访问 Docker socket。
7.  数据库不映射到公网端口；只在内部容器网络可访问。
8.  远程访问默认关闭；未来优先
    VPN/可信网络入口，不直接暴露数据库或管理端口。
9.  NAS 不运行大型模型；本地推理节点可在后续经授权接入。
10. 任何技术升级都先在独立开发环境验证备份恢复和迁移。

## 7. 资源策略

上一阶段 1.3--3GB 内存估算仅为粗略预算，不能视为 NAS
实测。开发前必须测量现有容器资源、可用内存、磁盘余量、CPU
架构和文件系统。Worker 对 OCR、媒体转码等重任务设置并发上限，避免挤占
NAS 现有服务。

## 8. 环境分层

-   `local-dev`：Mac 开发环境，合成数据，独立 Compose 项目。
-   `test`：自动化测试，短生命周期数据库。
-   `staging`：未来可选，使用合成/脱敏数据。
-   `nas-prod`：本阶段不创建、不连接、不修改；需另行批准部署方案。

每个环境使用独立 `.env`、凭据和数据卷。生产密钥不进入 Git、测试数据或 AI
对话。
