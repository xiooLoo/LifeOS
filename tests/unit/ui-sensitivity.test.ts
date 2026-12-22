import { describe, expect, it } from 'vitest';
import type { SensitivityLevel } from '../../packages/contracts/src/index.ts';
import { sensitivityLabel, sensitivityMeta } from '../../packages/ui/src/sensitivity.ts';

describe('sensitivity presentation metadata', () => {
  it('covers the complete frozen S0-S4 scale', () => {
    const levels: readonly SensitivityLevel[] = [0, 1, 2, 3, 4];
    const tones = new Set<string>();
    for (const level of levels) {
      const meta = sensitivityMeta[level];
      expect(meta.label.startsWith(`S${level}`)).toBe(true);
      expect(meta.shortLabel.length).toBeGreaterThan(0);
      expect(meta.description.length).toBeGreaterThan(0);
      expect(sensitivityLabel(level)).toBe(meta.label);
      tones.add(meta.tone);
    }
    expect(tones.size).toBe(5);
  });

  it('communicates that S4 never enters normal storage or model context', () => {
    expect(sensitivityMeta[4].description).toContain('不进入');
  });
});
