# P4-04 Gate B 审阅包：IAM 迁移与 RLS 设计

**状态：** 已批准并执行（2026-12-22，Owner 批准 Q1–Q6；Gate C 已执行）
**日期：** 2026-12-22
**前置授权：** Gate A 已批准（范围 + 方案 A），见 `P4-04_AUTHORIZATION.md`
**审阅对象：** `packages/database/migrations/0001_iam_schema.sql`、`0002_iam_rls.sql`、`packages/database/src/schema/iam.ts`

> 本文件保留为 Gate B 审批基线。以下第 2 节环境检查与第 8 节步骤为审批时（执行前）状态；实际执行结果与测试证据见 `P4-04_GATE_D_REPORT.md`。实现澄清：撤销后的 `grant` 对所属主体仍为只读可见（`revoked_at` 非空），权限判断由应用层拒绝；这比 T09 原始表述更宽松但仅涉及本人授权记录。

## 1. 审阅结论摘要

- 迁移分两批，均只涉及 `iam` schema 的五张表：`principal`、`workspace`、`membership`、`grant`、`session`。
- 所有 `iam` 表启用 RLS；应用角色 `lifeos_app` 默认拒绝，无任何 `DELETE` 权限，关键列不可修改。
- 现有 Drizzle schema 已按迁移补全约束与索引（类型检查通过，未生成构建产物）。
- 仍有 6 项需 Owner 在 Gate B 确认（见第 7 节），其中 **本机未安装 PostgreSQL 18** 是 Gate C 的硬前置。
- Gate B 批准前不执行 Gate C。

### 1.1 审阅文件与校验和（SHA-256）

| 文件                                               | SHA-256                                                            |
| -------------------------------------------------- | ------------------------------------------------------------------ |
| `packages/database/migrations/0001_iam_schema.sql` | `8033fab2d68943157b89b166a52e18e95e4228a68d42c0732294a104a1f295e3` |
| `packages/database/migrations/0002_iam_rls.sql`    | `b656ef44b02a8fae7e603435a18bab04d4ca00072bc4bdb32f7630f2f3f8ff6e` |
| `packages/database/src/schema/iam.ts`              | `bf0b848d82d414b772dce5f886cace4f5e2050352cc968b2b81508b1abd2effd` |

审批针对以上具体内容；任何 SQL 修改后将更新校验和并重新审阅。

## 2. 环境就绪检查（只读，未安装）

| 检查项                                                   | 结果     |
| -------------------------------------------------------- | -------- |
| `psql` / `postgres` / `initdb` / `pg_ctl` / `pg_isready` | 均未找到 |
| Homebrew 已安装的 PostgreSQL formula                     | 无       |
| 本机 `5432` 端口监听                                     | 无       |

因此方案 A 需要先在本机安装 PostgreSQL 18.x。**安装方式需 Owner 在 Gate B 明确**（见第 7 节 Q2），Agent 未执行任何安装、下载或网络请求。

拟定的本机开发实例标识（Gate C 执行前确认）：

| 项目            | 值                                                                      |
| --------------- | ----------------------------------------------------------------------- |
| 实例 / 数据库名 | `lifeos_p404_dev`                                                       |
| 监听地址与端口  | `127.0.0.1:55432`（仅回环）                                             |
| 数据目录        | `$HOME/.cache/lifeos/pg-p404`（仓库之外，可删除重建）                   |
| 迁移角色        | `lifeos_migrator`（非 superuser、非 `BYPASSRLS`，schema/表/函数 owner） |
| 应用角色        | `lifeos_app`（非 superuser、非 owner、无 `BYPASSRLS`）                  |
| 认证            | 仅本机；密码来自本机环境变量/临时输入，不写入仓库与日志                 |

## 3. Schema 变更清单（相对现有 `iam.ts`）

### 3.1 保持不变

- 四个枚举 `principal_type`、`status`、`grant_effect`、`action` 与现有定义一致。
- 五张表的字段集合不变；`workspace_type`、`role` 仍为非空文本（蓝图未给出封闭枚举，避免过早锁定）。
- `grant.max_sensitivity` 保持 `0..3`，与权限层一致（S4 永不可访问）。

### 3.2 约束与索引补齐（P4-04-M1）

| 对象             | 变更                                                                                                                                                                                          | 依据                                                  |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| `iam.principal`  | `display_name` 非空；`updated_at >= created_at`；新增 `principal_single_active_owner` 部分唯一索引（最多一个 ACTIVE OWNER）；新增 `updated_at` 触发器                                         | `05-security-privacy.md` §3「Owner 是唯一根权限主体」 |
| `iam.workspace`  | 外键命名并 `ON DELETE RESTRICT`；`name` / `workspace_type` 非空；`owner_principal_id` 索引                                                                                                    | 防止误删主体；避免空名称                              |
| `iam.membership` | 撤销一致性改为双向约束：`ACTIVE` 必须 `revoked_at IS NULL`，`DISABLED` 必须 `revoked_at IS NOT NULL`；`role` 非空；`revoked_at >= created_at`；`principal_id` 索引；外键 `ON DELETE RESTRICT` | 原约束允许 `DISABLED` 且无撤销时间，审计不完整        |
| `iam.grant`      | 拆分并命名约束；`resource_type` 非空；`revoked_at >= created_at`；`max_sensitivity BETWEEN 0 AND 3` 保留并注释；外键 `ON DELETE RESTRICT`；`grant_lookup` 索引保留                            | 默认拒绝与可撤销要求；避免非法范围                    |
| `iam.session`    | `token_hash` 唯一约束命名；新增 `char_length(token_hash) >= 32`；`revoked_at` / `last_seen_at` 不早于 `created_at`；`ip_hash` 若存在则非空；`principal_id` 索引                               | 只存哈希的最小卫生约束（不限定算法）                  |
| 触发器           | `iam.touch_updated_at()` + `principal_touch_updated_at`                                                                                                                                       | `updated_at` 由数据库维护，避免应用遗漏               |

### 3.3 未包含项（明确不做）

- 不创建 `iam` 之外的 schema、表或迁移。
- 不创建任何角色、数据库或扩展（角色由 Gate C 前置步骤创建）。
- 不创建 Owner 凭据/密码表（见第 7 节 Q3）。
- 不写入种子数据或真实数据。

## 4. RLS 与角色模型（P4-04-M2）

### 4.1 角色与上下文

- `lifeos_migrator`：迁移与测试夹具角色，拥有 `iam` schema 对象；因非应用角色而作为表 owner 绕过 RLS（未启用 `FORCE`），不得用于应用请求。
- `lifeos_app`：应用请求角色，非 owner、非 superuser、无 `BYPASSRLS`；仅获最小表/列权限。
- 每个应用事务必须通过 `set_config('app.principal_id', $1, true)` 与 `set_config('app.workspace_id', $2, true)` 设置**事务级**身份上下文；事务结束自动清除，连接池不得残留。
- 蓝图明确：RLS 是纵深防御，不把自定义 GUC 视为抵御任意 SQL 注入的安全边界；应用层仍必须执行 `canAccess` 授权。

### 4.2 辅助函数（`SECURITY DEFINER`，`search_path` 固定为 `pg_catalog`）

| 函数                                                        | 作用                                                             |
| ----------------------------------------------------------- | ---------------------------------------------------------------- |
| `iam.current_principal_id()` / `iam.current_workspace_id()` | 读取事务级 GUC；未设置或空白返回 `NULL`（上下文非法导致拒绝）    |
| `iam.is_active_principal(uuid)`                             | 主体存在且 `ACTIVE`                                              |
| `iam.is_active_member(workspace, principal)`                | 成员关系 `ACTIVE`、未撤销，且 workspace 与 principal 均 `ACTIVE` |
| `iam.has_active_context()`                                  | 当前 GUC 指向一个有效的 ACTIVE 成员关系                          |
| `iam.is_workspace_owner(workspace, principal)`              | 当前主体是该 workspace 的 ACTIVE OWNER 且成员关系有效            |

### 4.3 策略矩阵（所有表均 `ENABLE ROW LEVEL SECURITY`，无策略即拒绝）

| 表           | SELECT                                                                | INSERT                                                                               | UPDATE                                                          | DELETE                 |
| ------------ | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | --------------------------------------------------------------- | ---------------------- |
| `principal`  | 活跃的当前主体可见自己；或当前上下文有效时可见同 workspace 的活跃成员 | 仅 workspace owner，且只能新建 `AGENT`/`INTEGRATION` 且 `ACTIVE`（不可新建 `OWNER`） | 仅 workspace owner，目标为当前主体或同 workspace 活跃成员       | 拒绝（无策略、无授权） |
| `workspace`  | 仅当前 workspace 且上下文有效                                         | 拒绝（由 migrator/bootstrap 初始化）                                                 | 仅该 workspace owner                                            | 拒绝                   |
| `membership` | 当前 workspace 内：本人行；owner 可见全部                             | 仅 owner，必须属于当前 workspace、`ACTIVE`、未撤销                                   | 仅 owner，且仅当前 workspace                                    | 拒绝                   |
| `grant`      | 当前 workspace 内：本人 grant；owner 可见全部                         | 仅 owner，且属于当前 workspace                                                       | 仅 owner，且属于当前 workspace（仅可改 `revoked_at`）           | 拒绝                   |
| `session`    | 仅当前活跃主体自己的会话                                              | 仅当前活跃主体自己的会话                                                             | 仅当前活跃主体自己的会话（仅可改 `last_seen_at`、`revoked_at`） | 拒绝                   |

说明：

- `workspace`/`membership`/`grant` 的可见性依赖有效成员关系，因此成员撤销、主体停用或 workspace 停用后访问立即消失。
- `grant` 的到期时间与 DENY 优先规则由应用层 `canAccess` 执行；RLS 保证空间隔离与主体可见性，不替代到期判断。
- 会话为跨 workspace 的主体级记录，因此不要求 `app.workspace_id`。

### 4.4 应用角色权限

| 表           | 表级权限       | 列级 UPDATE 权限                                                       |
| ------------ | -------------- | ---------------------------------------------------------------------- |
| `principal`  | SELECT、INSERT | `display_name`、`status`                                               |
| `workspace`  | SELECT         | `name`（workspace 状态/所有权由 migrator 管理）                        |
| `membership` | SELECT、INSERT | `role`、`status`、`revoked_at`                                         |
| `grant`      | SELECT、INSERT | `revoked_at`（其余字段不可变，调整需撤销后新建）                       |
| `session`    | SELECT、INSERT | `last_seen_at`、`revoked_at`（`token_hash` 不可改）                    |
| 所有表       | **无 DELETE**  | `id`、外键、`created_at`、`token_hash`、授权范围等均不可被应用角色修改 |

另：撤销 `PUBLIC` 对 schema、表、函数的全部权限；仅向 `lifeos_app` 授予 schema 使用、上述表权限及辅助函数执行权限。

## 5. 回滚计划

- 本批次为 IAM 初始基线，且目标库是 Owner 批准的一次性本机库，不含真实数据。
- 回滚方式：在批准窗口内对 `lifeos_p404_dev` 执行 `DROP SCHEMA iam CASCADE`，或停止实例后删除 `$HOME/.cache/lifeos/pg-p404` 并重新初始化。
- 不在任何其他数据库执行上述命令；不会触碰 NAS 或任何现有服务。
- 每批迁移执行前记录实例标识；一旦执行失败立即停止并报告，不做未批准的手工修补。

## 6. 测试计划（Gate C 实施并执行，当前未运行）

测试要求：夹具由 `lifeos_migrator` 写入；业务查询与断言在 `lifeos_app` 连接下执行；同时覆盖无 GUC、错误 GUC 与正常 GUC 三种上下文。

| 编号 | 用例             | 期望                                                                                                                                                                     |
| ---- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| T01  | 迁移后对象检查   | schema、4 枚举、5 表、约束、索引、触发器均存在；无 `iam` 之外新对象                                                                                                      |
| T02  | 角色与 RLS 状态  | 5 表 `relrowsecurity = true`；`lifeos_app` 非 superuser、非 owner、无 `BYPASSRLS`                                                                                        |
| T03  | 权限边界         | `lifeos_app` 无 DELETE、无 `workspace` INSERT；列级 UPDATE 仅限批准列（越权列报权限错误）                                                                                |
| T04  | 默认拒绝         | 未设置 GUC 时，查询各表返回 0 行                                                                                                                                         |
| T05  | 非法上下文       | 主体非成员、workspace 不匹配、成员已撤销、主体/空间停用、GUC 非法值时均拒绝/无行                                                                                         |
| T06  | 空间隔离         | workspace A 上下文查询不到 workspace B 的 workspace、membership、grant、session                                                                                          |
| T07  | owner 能力       | owner 可新建 AGENT/INTEGRATION、添加 membership、创建 grant、重命名 workspace；不可新建 OWNER                                                                            |
| T08  | 最小权限         | AGENT 仅见自身 membership / grant / session / 同空间活跃主体；不能写入 membership/grant/principal                                                                        |
| T09  | 撤销即时生效     | membership 置 DISABLED + revoked_at 后，该成员上下文立即无行；grant 被 owner 置 revoked_at 后仍仅 owner 可见（供审计）                                                   |
| T10  | 约束校验         | 空显示名/角色/用途/`resource_type`、空 actions、`max_sensitivity` 超 0..3、`expires_at <= created_at`、短/空/重复 `token_hash`、不一致撤销、第二个 ACTIVE OWNER 均被拒绝 |
| T11  | 会话边界         | 仅当前主体可创建/查看/更新自己的 session；改 `token_hash`、`expires_at` 被拒绝；跨主体查询 0 行                                                                          |
| T12  | 触发器与删除保护 | 更新 `principal` 自动刷新 `updated_at`；删除被引用的主体/workspace 被 `RESTRICT` 拒绝                                                                                    |

后续（Gate C 批准后）在同一开发库上补充 S5 数据访问层与 repository 集成测试，测试通过后提交 Gate D 证据。

## 7. 需 Owner 在 Gate B 确认的事项

| 编号 | 事项                                                                                                      | 建议 / 备选                                                                                                         |
| ---- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Q1   | 是否批准 `P4-04-M1` 与 `P4-04-M2`（以上校验和对应内容）                                                   | 建议分别勾选批准；如需修改则重新审阅                                                                                |
| Q2   | PostgreSQL 18 本机安装方式（当前未安装）                                                                  | 建议 A：Homebrew `postgresql@18`（需网络安装）；B：Owner 提供官方安装包/已有二进制路径；C：暂缓 Gate C 直至环境就绪 |
| Q3   | Owner 登录凭据表（Argon2id 哈希等）不在冻结数据模型中                                                     | 建议不在本次 M1/M2 中夹带；作为 `P4-04-M3` 或 P4-05 单独设计审批（需 Owner 指示）                                   |
| Q4   | `principal_single_active_owner` 限制全局仅一个 ACTIVE OWNER                                               | 符合 `05-security-privacy.md` §3；如未来需多 Owner，需新 ADR/迁移                                                   |
| Q5   | `workspace` 初始化与创建由 migrator/bootstrap 完成，`lifeos_app` 不可 INSERT/DELETE workspace，仅可重命名 | 建议接受；避免应用角色自建租户                                                                                      |
| Q6   | `workspace_type` 与 `membership.role` 保持非空文本而非枚举                                                | 建议接受；后续明确取值域时再评估迁移                                                                                |

## 8. Gate C 拟执行步骤（批准前不执行）

1. 按 Q2 选定方式安装 PostgreSQL 18.x 到本机；不触碰 Docker、NAS 或任何现有服务。
2. 初始化 `$HOME/.cache/lifeos/pg-p404`，配置仅监听 `127.0.0.1:55432` 并启动实例；`pg_isready` 验证。
3. 以本机数据库管理员创建 `lifeos_migrator` 与 `lifeos_app`（`LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`），创建 `lifeos_p404_dev` 并设置 owner；密码仅从本机环境临时注入。
4. 以 `lifeos_migrator` 执行 `psql -v ON_ERROR_STOP=1 -f packages/database/migrations/0001_iam_schema.sql`，再执行 `0002_iam_rls.sql`，记录输出与时间。
5. 按第 6 节执行测试，报告真实结果（含失败项）。
6. 保留本地实例与执行记录至 Gate D 审阅；不自动提交 Git。

## 9. 风险与待办

- 本机尚无 PostgreSQL，SQL 仅经过人工审查与静态校验，尚未在真实 PostgreSQL 18 上解析执行；第一次执行将在空的一次性库上进行。
- 凭据表缺失意味着 Owner 登录尚不可实现；不阻塞 IAM 内核，但进入 API 认证前必须补齐。
- `lifeos_migrator` 作为表 owner 绕过 RLS；必须确保应用运行配置永不使用 migrator 连接。
- GUC 可由任意数据库连接设置，RLS 不是针对任意 SQL 执行者的边界（与蓝图一致）。
- 单 ACTIVE OWNER 约束与文本型 `workspace_type`/`role` 属于当前收敛设计，未来变更需独立审阅。
