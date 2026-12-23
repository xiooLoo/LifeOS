/**
 * 见微（jianwei-agent）融合配置（纯函数，可单测）。
 *
 * LifeOS 是主平台，「卷四 · 见微」板块作为见微创作工作台的入口。
 * - NAS/生产部署：LifeOS 的 nginx 提供同源反向代理 `/jianwei/`，转发到同一
 *   Docker 网络（jianwei_default）中的见微 desk 服务（desk:8765），无需 SSH 转发。
 * - 本地开发或其他部署：页面会检测同源代理是否可用，不可用时暂回退到本机
 *   转发地址 `http://127.0.0.1:18765/`（需自行建立 SSH 转发）；地址可在页面修改
 *   并保存到浏览器 localStorage。
 */
export const JIANWEI_URL_STORAGE_KEY = 'lifeos.jianwei.url.v2';
export const JIANWEI_PROXY_PATH = '/jianwei/';
export const DEFAULT_JIANWEI_URL = JIANWEI_PROXY_PATH;
export const LEGACY_JIANWEI_TUNNEL_URL = 'http://127.0.0.1:18765/';
export const SHARED_CONTENT_ROOT = '抖音原料Data';
export const SHARED_CONTENT_NAS_PATH = 'sata12-15193404196/抖音原料Data';

const RELATIVE_BASE = 'http://lifeos.invalid';

function parseRelativeJianweiPath(value: string): string | null {
  if (value.startsWith('//') || /\s/.test(value) || /(^|\/)\.\.(\/|$)/.test(value)) {
    return null;
  }
  try {
    const parsed = new URL(value, RELATIVE_BASE);
    if (parsed.origin !== RELATIVE_BASE || parsed.pathname === '/') {
      return null;
    }
    const pathname = parsed.pathname.endsWith('/') ? parsed.pathname : `${parsed.pathname}/`;
    return pathname;
  } catch {
    return null;
  }
}

function parseAbsoluteJianweiUrl(value: string): string | null {
  try {
    const parsed = new URL(value);
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.hostname === '') {
      return null;
    }
    const pathname = parsed.pathname.endsWith('/') ? parsed.pathname : `${parsed.pathname}/`;
    return `${parsed.origin}${pathname}`;
  } catch {
    return null;
  }
}

/** 输入校验：空串合法（使用默认）；同源路径以单个 / 开头；否则必须是 http(s) 绝对地址。 */
export function isValidJianweiUrlInput(raw: string | null | undefined): boolean {
  const value = (raw ?? '').trim();
  if (value === '') {
    return true;
  }
  if (value.startsWith('/')) {
    return parseRelativeJianweiPath(value) !== null;
  }
  return parseAbsoluteJianweiUrl(value) !== null;
}

export function normalizeJianweiUrl(raw: string | null | undefined): string {
  const value = (raw ?? '').trim();
  if (value === '') {
    return DEFAULT_JIANWEI_URL;
  }
  if (value.startsWith('/')) {
    return parseRelativeJianweiPath(value) ?? DEFAULT_JIANWEI_URL;
  }
  return parseAbsoluteJianweiUrl(value) ?? DEFAULT_JIANWEI_URL;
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
