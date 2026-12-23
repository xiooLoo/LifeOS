import { describe, expect, it } from 'vitest';
import {
  DEFAULT_JIANWEI_URL,
  SHARED_CONTENT_ROOT,
  normalizeJianweiUrl,
  sharedContentPaths,
} from '../../apps/web/src/jianwei.ts';

describe('jianwei integration configuration', () => {
  it('normalizes local workbench URLs and falls back for empty or unsafe values', () => {
    expect(normalizeJianweiUrl('http://127.0.0.1:18765')).toBe('http://127.0.0.1:18765/');
    expect(normalizeJianweiUrl(' http://127.0.0.1:18765/#chatgpt ')).toBe(
      'http://127.0.0.1:18765/',
    );
    expect(normalizeJianweiUrl('https://jianwei.example.test/ui')).toBe(
      'https://jianwei.example.test/ui/',
    );
    expect(normalizeJianweiUrl('')).toBe(DEFAULT_JIANWEI_URL);
    expect(normalizeJianweiUrl(null)).toBe(DEFAULT_JIANWEI_URL);
    expect(normalizeJianweiUrl('javascript:alert(1)')).toBe(DEFAULT_JIANWEI_URL);
    expect(normalizeJianweiUrl('not a url')).toBe(DEFAULT_JIANWEI_URL);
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
});
