/**
 * 见微（jianwei-agent）融合配置（纯函数，可单测）。
 *
 * LifeOS 是主平台，「卷四 · 见微」板块作为见微创作工作台的入口。
 * 见微工作台运行在 NAS 回环 127.0.0.1:8765，Mac 上通常经 SSH 转发到
 * 127.0.0.1:18765；地址可在页面修改并保存到 localStorage，默认值可用
 * 构建期环境变量 VITE_JIANWEI_URL 覆盖。
 */
export const JIANWEI_URL_STORAGE_KEY = 'lifeos.jianwei.url';
export const DEFAULT_JIANWEI_URL = 'http://127.0.0.1:18765/';
export const SHARED_CONTENT_ROOT = '抖音原料Data';
export const SHARED_CONTENT_NAS_PATH = 'sata12-15193404196/抖音原料Data';

export function normalizeJianweiUrl(raw: string | null | undefined): string {
  const value = (raw ?? '').trim();
  if (value === '') {
    return DEFAULT_JIANWEI_URL;
  }
  try {
    const parsed = new URL(value);
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.hostname === '') {
      return DEFAULT_JIANWEI_URL;
    }
    const pathname = parsed.pathname.endsWith('/') ? parsed.pathname : `${parsed.pathname}/`;
    return `${parsed.origin}${pathname}`;
  } catch {
    return DEFAULT_JIANWEI_URL;
  }
}

export type SharedContentPaths = {
  root: string;
  jianweiVlog: string;
  jianweiDaily: string;
  lifeosRoot: string;
  lifeosOutputs: string;
};

/** 统一内容目录：见微与 LifeOS 自动产出都落在同一根目录下。 */
export function sharedContentPaths(root: string = SHARED_CONTENT_ROOT): SharedContentPaths {
  const base = root.trim().replace(/\/+$/, '') || SHARED_CONTENT_ROOT;
  return {
    root: base,
    jianweiVlog: `${base}/见微Vlog`,
    jianweiDaily: `${base}/YYYY-MM-DD`,
    lifeosRoot: `${base}/LifeOS`,
    lifeosOutputs: `${base}/LifeOS/YYYY-MM-DD`,
  };
}
