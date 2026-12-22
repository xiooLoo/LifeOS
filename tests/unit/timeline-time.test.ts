import { describe, expect, it } from 'vitest';
import type { LifeEventTime } from '../../packages/contracts/src/index.ts';
import { entryTimelineYear, formatDateTime, formatEntryTime } from '../../apps/web/src/format.ts';
import { encodeTimelineCursor, parseTimelineCursor } from '../../apps/api/src/core/cursor.ts';

describe('timeline display timezone (Asia/Shanghai)', () => {
  it('formats an instant across the UTC year boundary in the fixed display timezone', () => {
    const beforeMidnight: LifeEventTime = {
      precision: 'INSTANT',
      occurredAt: '2025-12-31T15:59:00Z',
      timezone: 'Asia/Shanghai',
    };
    const afterMidnight: LifeEventTime = {
      precision: 'INSTANT',
      occurredAt: '2025-12-31T16:30:00Z',
      timezone: 'Asia/Shanghai',
    };
    expect(formatEntryTime(beforeMidnight)).toBe('2025 年 12 月 31 日 23:59');
    expect(entryTimelineYear(beforeMidnight)).toBe('2025');
    expect(formatEntryTime(afterMidnight)).toBe('2026 年 1 月 1 日 00:30');
    expect(entryTimelineYear(afterMidnight)).toBe('2026');
  });

  it('keeps grouping and display consistent for same-day instants and calendar precisions', () => {
    const morning: LifeEventTime = {
      precision: 'INSTANT',
      occurredAt: '2026-01-01T01:00:00Z',
      timezone: 'Asia/Shanghai',
    };
    const midnight: LifeEventTime = {
      precision: 'INSTANT',
      occurredAt: '2025-12-31T16:00:00Z',
      timezone: 'Asia/Shanghai',
    };
    expect(formatEntryTime(morning)).toBe('2026 年 1 月 1 日 09:00');
    expect(formatEntryTime(midnight)).toBe('2026 年 1 月 1 日 00:00');
    expect(entryTimelineYear(morning)).toBe('2026');
    expect(entryTimelineYear(midnight)).toBe('2026');
    expect(
      entryTimelineYear({
        precision: 'DAY',
        startDate: '2026-01-01',
        endDateExclusive: '2026-01-02',
      }),
    ).toBe('2026');
    expect(
      entryTimelineYear({
        precision: 'YEAR',
        startDate: '2018-01-01',
        endDateExclusive: '2019-01-01',
      }),
    ).toBe('2018');
  });

  it('groups UNKNOWN and open-start INTERVAL in the trailing undated group', () => {
    expect(entryTimelineYear({ precision: 'UNKNOWN' })).toBe('时间待确认');
    expect(entryTimelineYear({ precision: 'UNKNOWN', rawText: '学生时代' })).toBe('时间待确认');
    expect(
      entryTimelineYear({
        precision: 'INTERVAL',
        rawText: '某些年',
        endDateExclusive: '2020-01-01',
      }),
    ).toBe('时间待确认');
    expect(
      entryTimelineYear({ precision: 'INTERVAL', rawText: '旧岁', startDate: '2022-03-01' }),
    ).toBe('2022');
  });

  it('formats metadata timestamps in the same display timezone', () => {
    expect(formatDateTime('2025-12-31T16:30:00.000Z')).toBe('2026-01-01 00:30');
  });
});

describe('timeline cursor carries the exact sort key', () => {
  it('round-trips a dated sort stamp and an undated (null) sort key', () => {
    const id = '00000000-0000-4000-8000-000000000001';
    const updatedAt = '2026-01-01T00:00:00.123456Z';
    const dated = { sortAt: '2026-01-01T00:30:00.000000', updatedAt, id };
    expect(parseTimelineCursor(encodeTimelineCursor(dated))).toEqual(dated);

    const undated = { sortAt: null, updatedAt, id };
    expect(parseTimelineCursor(encodeTimelineCursor(undated))).toEqual(undated);
  });

  it('rejects malformed sort keys and legacy UTC-date-shaped timeline cursors', () => {
    const id = '00000000-0000-4000-8000-000000000001';
    const updatedAt = '2026-01-01T00:00:00.123456Z';
    const bad = Buffer.from(
      JSON.stringify({ v: 1, k: 'timeline', s: '2025-12-31', u: updatedAt, i: id }),
      'utf8',
    ).toString('base64url');
    expect(parseTimelineCursor(bad)).toBeNull();

    const badStamp = Buffer.from(
      JSON.stringify({ v: 1, k: 'timeline', s: '2026-01-01T00:30:00Z', u: updatedAt, i: id }),
      'utf8',
    ).toString('base64url');
    expect(parseTimelineCursor(badStamp)).toBeNull();
  });
});
