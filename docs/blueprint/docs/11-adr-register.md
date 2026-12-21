# 11 · 架构决策记录（ADR Register）

状态：V3.0 设计冻结候选。未经 Owner 批准，不得改变 FROZEN 项。

  --------------------------------------------------------------------------------------------------------------------
  ADR               决策                                        状态              理由
  ----------------- ------------------------------------------- ----------------- ------------------------------------
  ADR-001           模块化单体 + 独立 Worker，不微服务化        FROZEN            个人规模，减少运维复杂度

  ADR-002           Vue 3 + TS + Vite + Pinia                   FROZEN            复用技术积累，PWA 优先

  ADR-003           NestJS 12.x + Node 26 LTS                   BASELINE          受支持 LTS 与模块化能力

  ADR-004           PostgreSQL 18.x 为 V0.1 基线                BASELINE          兼容性优先；PG19
                                                                                  通过扩展/架构测试后再评估

  ADR-005           Drizzle + 手工审阅 SQL migrations           FROZEN            类型能力与复杂约束并存

  ADR-006           REST/JSON + SSE + OpenAPI 3.1               FROZEN            易调试、易迁移、适合 Web/PWA

  ADR-007           文件通过 StoragePort 存储于 POSIX 文件库    FROZEN            文件与数据库解耦，未来可换 S3

  ADR-008           PostgreSQL Job + Transactional Outbox       FROZEN            初期避免 Redis 等额外服务

  ADR-009           统一敏感等级和对象级授权                    FROZEN            最小权限，AI 与文件同样受控

  ADR-010           AI 不直连 DB、不拥有任意工具                FROZEN            模型是可替换计算能力，不是信任边界

  ADR-011           V0.1 只读 AI，不执行外部动作                FROZEN            降低初期安全风险

  ADR-012           旧系统独立运行，LifeLink 首批只读           FROZEN            不破坏现有生产服务

  ADR-013           Markdown/JSONL/CSV/原始文件为长期导出格式   FROZEN            减少厂商锁定

  ADR-014           PWA 优先，原生 iOS 延后                     BASELINE          降低首版成本；HealthKit 等能力再评估

  ADR-015           中文搜索先做实测，不提前引入独立搜索集群    FROZEN            防止基础设施过度复杂

  ADR-016           远程访问默认关闭                            FROZEN            私有数据优先

  ADR-017           构建、部署、迁移和 NAS 操作需单独授权       FROZEN            避免 AI 工具误操作
  --------------------------------------------------------------------------------------------------------------------

## 变更流程

每项变更新增 ADR-NNN： - Context：背景与问题 - Decision：明确选择 -
Alternatives：备选方案 - Consequences：影响、成本和风险 -
Migration：已有数据/接口迁移方式 - Security：权限与隐私影响 -
Approval：Owner 批准记录 - Status：PROPOSED / ACCEPTED / SUPERSEDED /
REJECTED

"开发方便"不足以单独成为改变数据标准、安全边界或 API 契约的理由。
