/**
 * 知生 · LifeOS 信息架构单一事实来源
 * 依据：《知生 · LifeOS 第二阶段：产品需求与工程架构设计 V2.0》第二篇 2.1 完整系统菜单
 *
 * status:
 * - ready:   页面与后端主路径可用
 * - partial: 已有基础页面或后端能力，规划能力尚未补齐
 * - planned: 尚未建设，点击展示设计说明而非空白占位页
 */

export type MenuGroupKey = 'workbench' | 'past' | 'present' | 'future' | 'system';
export type ModuleStatus = 'ready' | 'partial' | 'planned';

export interface MenuModule {
  id: string;
  label: string;
  version: string;
  group: MenuGroupKey;
  status: ModuleStatus;
  route?: string;
  summary: string;
  foundation?: string;
  nextStep?: string;
}

export interface MenuGroup {
  key: MenuGroupKey;
  title: string;
  subtitle: string;
  modules: MenuModule[];
}

export const MENU_GROUPS: readonly MenuGroup[] = [
  {
    key: 'workbench',
    title: '个人工作台',
    subtitle: '今日事务、记录入口与智能协助',
    modules: [
      {
        id: 'home',
        label: '生命首页',
        version: 'V0.1',
        group: 'workbench',
        status: 'ready',
        route: '/',
        summary: '生命控制台：概览、最近落笔与快速记录。',
        foundation: 'HomeView.vue、GET /dashboard、QuickCaptureDialog.vue',
        nextStep: '补齐「待整理」「备份状态」卡片（需扩展 DashboardSummary 契约）。',
      },
      {
        id: 'inbox',
        label: '统一收件箱',
        version: 'V0.1',
        group: 'workbench',
        status: 'ready',
        route: '/inbox',
        summary: '快速记录、编辑、归档与删除的收件入口。',
        foundation: 'InboxView.vue、/entries CRUD 与归档',
        nextStep: '接入 vault.inbox_item 与 /inbox-items，补齐来源、状态与接受/拒绝审核流。',
      },
      {
        id: 'ai-assistant',
        label: 'AI 私人助手',
        version: 'V0.1',
        group: 'workbench',
        status: 'planned',
        summary: '基于 LifeCore 的引用式问答与对话，默认关闭，逐次授权外传。',
        foundation: 'packages/model-gateway 仅有类型定义；界面标注「AI 默认关闭」',
        nextStep: 'W6：ModelGateway 供应商实现、引用绑定 revision_id 与 S2/S3 外传审批。',
      },
      {
        id: 'todo-calendar',
        label: '待办与日历',
        version: 'V0.3',
        group: 'workbench',
        status: 'planned',
        summary: '日程、待办与重复事项，按版本规划属 V0.3。',
        nextStep: 'W7 及 V0.3：planning.* 表、日历视图与提醒。',
      },
    ],
  },
  {
    key: 'past',
    title: '我的过去 · 记忆',
    subtitle: '人生档案、时间、记忆与永久资料',
    modules: [
      {
        id: 'life-archive',
        label: '人生档案',
        version: 'V0.1',
        group: 'past',
        status: 'planned',
        summary: '身份档案、成长经历、人生阶段、重要时刻与荣誉成就。',
        foundation:
          'core.entity / event / source / revision、core.person / place / relation、GET /entities',
        nextStep: 'W4：档案卡片、阶段与重要经历页面，切换至 core.event 读写。',
      },
      {
        id: 'timeline',
        label: '生命时间轴',
        version: 'V0.1',
        group: 'past',
        status: 'ready',
        route: '/timeline',
        summary: '按年份分组的人生记录浏览。',
        foundation: 'TimelineView.vue、GET /entries（旧 core.entry 路径）',
        nextStep: '补年份导航、过滤器与来源展开；数据源切换至 core.event。',
      },
      {
        id: 'memory-diary',
        label: '记忆与日记',
        version: 'V0.1',
        group: 'past',
        status: 'planned',
        summary: 'Markdown 日记、记忆条目、版本历史、对比与恢复。',
        foundation: 'memory.entry / entry_revision、GET/POST /memories、PATCH /memories/:entityId',
        nextStep: 'W4：Markdown 编辑器、版本历史/对比/恢复界面。',
      },
      {
        id: 'knowledge-base',
        label: '个人知识库',
        version: 'V0.2',
        group: 'past',
        status: 'planned',
        summary: '知识、技能、思想与灵感沉淀，按版本规划属 V0.2。',
        foundation: 'search.search_document 表、GET /search',
        nextStep: 'V0.2：知识条目、语义检索、Trilium 适配器。',
      },
      {
        id: 'vault',
        label: '永久资料库',
        version: 'V0.1',
        group: 'past',
        status: 'partial',
        route: '/documents',
        summary: '文件上传、下载与 SHA-256 校验；多版本与长期归档能力待补。',
        foundation:
          'DocumentsView.vue、/documents 上传下载、vault.blob / document / document_version 表',
        nextStep: '补 Vault 多版本写入 API、删除/改名、流式下载与下载再授权。',
      },
    ],
  },
  {
    key: 'present',
    title: '我的现在 · 生活',
    subtitle: '事业、财富、健康、家庭、创造与基础设施',
    modules: [
      {
        id: 'career',
        label: '事业与职业',
        version: 'V0.5',
        group: 'present',
        status: 'planned',
        summary: '职业履历、项目档案、技能图谱与工作记录。',
        nextStep: 'V0.5：career.* 独立 schema、迁移、权限矩阵与页面。',
      },
      {
        id: 'wealth',
        label: '财富与资产',
        version: 'V0.5',
        group: 'present',
        status: 'planned',
        summary: '收支、固定资产、金融资产、负债与风险保障（S3 敏感等级）。',
        nextStep: 'V0.5：finance.* 独立 schema 与 S3 专项授权评审。',
      },
      {
        id: 'health',
        label: '健康与生命',
        version: 'V0.5',
        group: 'present',
        status: 'planned',
        summary: '体检、病历、用药、睡眠与运动趋势（S3 敏感等级）。',
        nextStep: 'V0.5：health.* 独立 schema 与 S3 专项授权评审。',
      },
      {
        id: 'family',
        label: '家庭与关系',
        version: 'V0.5',
        group: 'present',
        status: 'planned',
        summary: '家庭成员档案、共同项目、纪念日与家庭故事。',
        foundation: 'core.person / place / relation、core.audit_log',
        nextStep: 'V0.5：family.* 独立 schema 与家庭成员授权机制。',
      },
      {
        id: 'creator',
        label: '创造与运营',
        version: 'V0.3',
        group: 'present',
        status: 'planned',
        summary: '国风运营、见微、听沚等创作项目的统一入口与运营数据。',
        foundation:
          '「见微创作」已作为独立已接入项目入口常驻左侧导航（/jianwei），见微与原账号严格隔离',
        nextStep: 'V0.3：LifeLink 连接器（先 L1 入口、L2 只读同步），不改现有运营系统数据库。',
      },
      {
        id: 'digital-infra',
        label: '数字基础设施',
        version: 'V0.3',
        group: 'present',
        status: 'planned',
        summary: '设备、Docker 服务、域名、订阅与运行监控。',
        nextStep: 'V0.3：integration.* 与运维只读连接器；密钥留在独立凭据库。',
      },
    ],
  },
  {
    key: 'future',
    title: '我的未来 · 成长',
    subtitle: '目标、决策复盘、趋势与传承',
    modules: [
      {
        id: 'goals',
        label: '人生目标',
        version: 'V0.3',
        group: 'future',
        status: 'planned',
        summary: '长期方向、10 年/3–5 年/年度/月周计划与今日行动。',
        nextStep: 'V0.3：planning.* 目标与任务表及进度视图。',
      },
      {
        id: 'decisions',
        label: '决策与复盘',
        version: 'V0.3',
        group: 'future',
        status: 'planned',
        summary: '决策日志：背景、备选方案、预期、理由与实际结果。',
        nextStep: 'V0.3：planning.decision 表与复盘视图。',
      },
      {
        id: 'world',
        label: '世界与趋势',
        version: 'V0.4',
        group: 'future',
        status: 'planned',
        summary: '技术与时代趋势档案，记录判断与后续验证。',
        nextStep: 'V0.4：情报 Agent 与趋势档案。',
      },
      {
        id: 'legacy',
        label: '生命与传承',
        version: 'V1.0+',
        group: 'future',
        status: 'planned',
        summary: '自传、家庭历史、数字资产清单与交接说明。',
        nextStep: 'V1.0+：legacy.* 与正式法律文件、可信人确认流程。',
      },
    ],
  },
  {
    key: 'system',
    title: '智能与系统',
    subtitle: '智能体、自动化、安全、备份与设置',
    modules: [
      {
        id: 'agent-hub',
        label: '智能体中心',
        version: 'V0.4',
        group: 'system',
        status: 'planned',
        summary: '主控 Life Agent 与专业 Agent 的角色、工具与权限编排。',
        nextStep: 'V0.4：agent.* 表、A0–A5 权限等级与全局紧急停止。',
      },
      {
        id: 'workflow',
        label: '自动化工作流',
        version: 'V0.4',
        group: 'system',
        status: 'planned',
        summary: '定时任务、审批流与受控执行。',
        foundation: 'ops.outbox / job / worker_heartbeat、lifeos_worker 角色',
        nextStep: 'V0.4：工作流定义、审批与执行状态机。',
      },
      {
        id: 'models-plugins',
        label: '模型与插件',
        version: 'V0.2',
        group: 'system',
        status: 'planned',
        summary: '模型供应商、能力声明、预算与插件注册。',
        foundation: 'packages/model-gateway 类型定义、packages/connector-sdk',
        nextStep: 'V0.2：ModelGateway 适配器与模型健康检查。',
      },
      {
        id: 'security',
        label: '权限与安全',
        version: 'V0.1',
        group: 'system',
        status: 'partial',
        route: '/profile',
        summary: '登录、工作空间、审计日志与数据边界；细粒度授权界面待补。',
        foundation: 'iam 6 表、RLS、@lifeos/permissions、会话登录、GET /audit',
        nextStep: '补会话轮换、成员邀请/授权管理与安全策略页。',
      },
      {
        id: 'backup',
        label: '备份与恢复',
        version: 'V0.1',
        group: 'system',
        status: 'partial',
        route: '/profile',
        summary: '已有同步 JSON 导出；加密离线备份与恢复演练待补。',
        foundation: 'POST /export、ProfileView 导出对话框',
        nextStep: 'W5：ADR-023、pg_dump + Restic、3-2-1-1-0 与空白实例恢复演练。',
      },
      {
        id: 'settings',
        label: '系统设置',
        version: 'V0.1',
        group: 'system',
        status: 'ready',
        route: '/settings',
        summary: '主题模式、菜单显示范围与模块状态总览。',
        foundation: 'SettingsView.vue、工作空间切换',
        nextStep: '后续接入系统参数、通知与免打扰设置。',
      },
    ],
  },
] as const;

export const ALL_MODULES: readonly MenuModule[] = MENU_GROUPS.flatMap((group) => group.modules);

export function findModule(id: string): MenuModule | undefined {
  return ALL_MODULES.find((module) => module.id === id);
}

export function groupTitle(key: MenuGroupKey): string {
  return MENU_GROUPS.find((group) => group.key === key)?.title ?? '';
}

export function statusLabel(status: ModuleStatus): string {
  switch (status) {
    case 'ready':
      return '已实现';
    case 'partial':
      return '部分实现';
    case 'planned':
      return '规划中';
  }
}
