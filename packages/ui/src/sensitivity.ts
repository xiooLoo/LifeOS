import type { SensitivityLevel } from '@lifeos/contracts';

export type SensitivityTone = 'public' | 'internal' | 'private' | 'restricted' | 'secret';

export type SensitivityMeta = {
  readonly label: string;
  readonly shortLabel: string;
  readonly tone: SensitivityTone;
  readonly description: string;
};

/**
 * Presentation metadata for the frozen sensitivity scale (docs/blueprint/05).
 * Policy decisions remain in @lifeos/permissions; this table only drives UI copy.
 */
export const sensitivityMeta: Readonly<Record<SensitivityLevel, SensitivityMeta>> = {
  0: {
    label: 'S0 公开',
    shortLabel: '公开',
    tone: 'public',
    description: '公开资料，可按设置发送云模型。',
  },
  1: {
    label: 'S1 内部',
    shortLabel: '内部',
    tone: 'internal',
    description: '内部资料，默认不外传，Owner 可设置允许的供应商与用途。',
  },
  2: {
    label: 'S2 私人',
    shortLabel: '私人',
    tone: 'private',
    description: '私人资料，本地处理优先，云端需逐次明确授权。',
  },
  3: {
    label: 'S3 高度敏感',
    shortLabel: '高度敏感',
    tone: 'restricted',
    description: '高度敏感资料，默认禁止云端，仅逐次审批后最小化使用。',
  },
  4: {
    label: 'S4 核心秘密',
    shortLabel: '核心秘密',
    tone: 'secret',
    description: '核心秘密不进入 LifeOS 普通数据库、检索或模型上下文。',
  },
};

export function sensitivityLabel(level: SensitivityLevel): string {
  return sensitivityMeta[level].label;
}
