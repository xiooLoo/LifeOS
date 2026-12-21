# 知生 · LifeOS

**工程代号：** `LifeOS_App`  
**版本：** `0.1.0-skeleton`  
**状态：** 本地工程骨架（未安装依赖、未连接数据库、未启动服务、未部署）

> 唯一规范源码位置：极空间 NAS  
> `nfs://极空间.local/极空间-个人/sata12-15193404196/A-创意&软件系统/LifeOS系统/LifeOS_App`

## 项目原则

- NAS 中的 `LifeOS_App` 是唯一规范源码工作区。
- Mac 只作为开发终端；Node/pnpm 缓存、临时文件和工具缓存可以放在 Mac 本机，但不构成第二份规范源码。
- 不把 `node_modules`、构建产物、数据库数据卷、备份密钥和真实个人资料纳入 Git。
- V0.1 先完成基础工程与生命数据内核；旧系统仍独立运行。
- 不自动安装依赖、不自动 Build、不自动启动容器、不自动迁移数据库、不自动部署。

## 当前目录

```text
LifeOS_App/
├── apps/
│   ├── web/                 # Vue 3 + Vite 前端壳
│   ├── api/                 # NestJS 模块化单体 API 壳
│   └── worker/              # 独立后台任务进程壳
├── packages/
│   ├── contracts/           # API/领域共享契约
│   ├── domain/              # 纯领域类型与规则
│   ├── database/            # Drizzle Schema / Migration 边界
│   ├── permissions/         # 集中权限策略接口
│   ├── storage/             # 文件存储抽象
│   ├── model-gateway/       # AI 模型网关抽象
│   ├── connector-sdk/       # 外部系统只读连接器契约
│   └── ui/                  # 共享 UI 组件包
├── docs/
│   ├── blueprint/           # 第三阶段冻结蓝图原件
│   └── engineering/         # 本地开发与依赖基线说明
├── infrastructure/
│   ├── compose/             # 后续部署定义（本阶段不创建运行配置）
│   ├── backup/
│   └── recovery/
├── scripts/                 # 受控开发辅助脚本
├── tests/                   # 测试策略与后续测试入口
├── AGENTS.md                # AI 开发智能体强制规则
├── pnpm-workspace.yaml
├── package.json
└── tsconfig.base.json
```

## 工程初始化状态

| 项目 | 状态 |
|---|---|
| 目录与源码骨架 | 已生成 |
| 第三阶段冻结文档纳入仓库 | 已纳入 |
| Node / pnpm / 依赖候选基线 | 已记录，未安装 |
| Web / API / Worker 入口 | 已创建骨架 |
| 数据库 Schema | 仅建立边界，未创建生产迁移 |
| `.env` | 仅提供示例，不含真实密钥 |
| Git 仓库 | 待在 NAS 目标目录完成复制后初始化 |
| 依赖安装 | 未执行 |
| typecheck / test / build | 未执行 |
| 数据库 / Docker / NAS 服务 | 未连接、未启动 |

## 下一步

1. 先将本工程骨架安全复制到指定 NAS 目录。
2. 检查 NFS 挂载和目录读写稳定性。
3. 在 NAS 目录初始化 Git。
4. 核实 Mac 本地 Node.js / pnpm 版本。
5. Owner 批准后再安装依赖；首次只做依赖解析、typecheck 和单元测试，不执行生产 build。
