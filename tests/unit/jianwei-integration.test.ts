import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_JIANWEI_URL,
  JIANWEI_PROXY_PATH,
  LEGACY_JIANWEI_TUNNEL_URL,
  SHARED_CONTENT_ROOT,
  isValidJianweiUrlInput,
  normalizeJianweiUrl,
  sharedContentPaths,
} from '../../apps/web/src/jianwei.ts';

describe('jianwei integration configuration', () => {
  it('defaults to the LifeOS same-origin reverse proxy path', () => {
    expect(JIANWEI_PROXY_PATH).toBe('/jianwei/');
    expect(DEFAULT_JIANWEI_URL).toBe('/jianwei/');
    expect(LEGACY_JIANWEI_TUNNEL_URL).toBe('http://127.0.0.1:18765/');
    expect(normalizeJianweiUrl('')).toBe(DEFAULT_JIANWEI_URL);
    expect(normalizeJianweiUrl(null)).toBe(DEFAULT_JIANWEI_URL);
    expect(normalizeJianweiUrl('   ')).toBe(DEFAULT_JIANWEI_URL);
  });

  it('normalizes same-origin relative paths and rejects unsafe or root paths', () => {
    expect(normalizeJianweiUrl('/jianwei')).toBe('/jianwei/');
    expect(normalizeJianweiUrl('/jianwei/')).toBe('/jianwei/');
    expect(normalizeJianweiUrl('/jianwei/#chatgpt')).toBe('/jianwei/');
    expect(normalizeJianweiUrl('/custom/desk')).toBe('/custom/desk/');
    // Root would render LifeOS inside its own iframe.
    expect(normalizeJianweiUrl('/')).toBe(DEFAULT_JIANWEI_URL);
    // Protocol-relative and path traversal inputs fall back to the default.
    expect(normalizeJianweiUrl('//evil.example/')).toBe(DEFAULT_JIANWEI_URL);
    expect(normalizeJianweiUrl('/jianwei/../other')).toBe(DEFAULT_JIANWEI_URL);
    expect(normalizeJianweiUrl('/jian wei/')).toBe(DEFAULT_JIANWEI_URL);
  });

  it('normalizes local workbench tunnel URLs and falls back for unsafe values', () => {
    expect(normalizeJianweiUrl('http://127.0.0.1:18765')).toBe('http://127.0.0.1:18765/');
    expect(normalizeJianweiUrl(' http://127.0.0.1:18765/#chatgpt ')).toBe(
      'http://127.0.0.1:18765/',
    );
    expect(normalizeJianweiUrl('https://jianwei.example.test/ui')).toBe(
      'https://jianwei.example.test/ui/',
    );
    expect(normalizeJianweiUrl('javascript:alert(1)')).toBe(DEFAULT_JIANWEI_URL);
    expect(normalizeJianweiUrl('not a url')).toBe(DEFAULT_JIANWEI_URL);
  });

  it('validates form input for relative and absolute workbench addresses', () => {
    expect(isValidJianweiUrlInput('')).toBe(true);
    expect(isValidJianweiUrlInput('/jianwei/')).toBe(true);
    expect(isValidJianweiUrlInput('http://127.0.0.1:18765/')).toBe(true);
    expect(isValidJianweiUrlInput('https://jianwei.example.test/ui')).toBe(true);
    expect(isValidJianweiUrlInput('/')).toBe(false);
    expect(isValidJianweiUrlInput('//evil.example/')).toBe(false);
    expect(isValidJianweiUrlInput('/jian wei/')).toBe(false);
    expect(isValidJianweiUrlInput('/jianwei/../other')).toBe(false);
    expect(isValidJianweiUrlInput('ftp://127.0.0.1/')).toBe(false);
    expect(isValidJianweiUrlInput('javascript:alert(1)')).toBe(false);
    expect(isValidJianweiUrlInput('not a url')).toBe(false);
  });

  it('uses one shared content root for jianwei and LifeOS outputs', () => {
    expect(SHARED_CONTENT_ROOT).toBe('抖音原料Data');
    expect(sharedContentPaths()).toEqual({
      root: '抖音原料Data',
      jianweiVlog: '抖音原料Data/见微Vlog',
      jianweiDaily: '抖音原料Data/YYYY-MM-DD',
      lifeosRoot: '抖音原料Data/LifeOS',
      lifeosOutputs: '抖音原料Data/LifeOS/YYYY-MM-DD',
    });
    expect(sharedContentPaths('sata12-15193404196/抖音原料Data/')).toEqual({
      root: 'sata12-15193404196/抖音原料Data',
      jianweiVlog: 'sata12-15193404196/抖音原料Data/见微Vlog',
      jianweiDaily: 'sata12-15193404196/抖音原料Data/YYYY-MM-DD',
      lifeosRoot: 'sata12-15193404196/抖音原料Data/LifeOS',
      lifeosOutputs: 'sata12-15193404196/抖音原料Data/LifeOS/YYYY-MM-DD',
    });
    expect(sharedContentPaths('   ')).toEqual(sharedContentPaths());
  });

  it('ships an nginx /jianwei/ proxy that rewrites jianwei root-absolute paths', () => {
    const confPath = fileURLToPath(
      new URL('../../infrastructure/compose/nginx.conf', import.meta.url),
    );
    const conf = readFileSync(confPath, 'utf8');
    expect(conf).toContain('location /jianwei/');
    expect(conf).toContain('rewrite ^/jianwei/(.*)$ /$1 break;');
    expect(conf).toContain('sub_filter');
    expect(conf).toContain('include /etc/nginx/conf.d/jianwei-auth.inc;');
    for (const rewritten of [
      '/jianwei/ui.js',
      '/jianwei/vault.js',
      '/jianwei/enhance.js',
      '/jianwei/vault.css',
      '/jianwei/state',
      '/jianwei/action',
      '/jianwei/media/',
      '/jianwei/archive/',
      '/jianwei/vault/',
    ]) {
      expect(conf).toContain(rewritten);
    }
    // The proxied workbench must stay embeddable in the same-origin LifeOS page.
    const proxyBlock = conf
      .slice(conf.indexOf('location /jianwei/'), conf.indexOf('location = /healthz'))
      .split('\n')
      .filter((line) => !line.trim().startsWith('#'))
      .join('\n');
    expect(proxyBlock).not.toContain('frame-ancestors');
    expect(proxyBlock).not.toContain('X-Frame-Options');
    expect(proxyBlock).toContain('add_header');
  });
});
