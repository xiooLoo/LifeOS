import { describe, expect, it } from 'vitest';
import type { LifeEventTime } from '../../packages/contracts/src/index.ts';
import { calendarTime, validateLifeEventTime } from '../../packages/domain/src/time.ts';

const asTime = (value: unknown): LifeEventTime => value as LifeEventTime;

describe('calendarTime', () => {
  it('maps empty or blank input to UNKNOWN without inventing a date', () => {
    expect(calendarTime('')).toEqual({ precision: 'UNKNOWN' });
    expect(calendarTime('   ')).toEqual({ precision: 'UNKNOWN' });
  });

  it('builds half-open year, month and day ranges', () => {
    expect(calendarTime(' 2024 ')).toEqual({
      precision: 'YEAR',
      startDate: '2024-01-01',
      endDateExclusive: '2025-01-01',
    });
    expect(calendarTime('2024-12')).toEqual({
      precision: 'MONTH',
      startDate: '2024-12-01',
      endDateExclusive: '2025-01-01',
    });
    expect(calendarTime('2024-03-31')).toEqual({
      precision: 'DAY',
      startDate: '2024-03-31',
      endDateExclusive: '2024-04-01',
    });
  });

  it('handles leap years and February boundaries', () => {
    expect(calendarTime('2024-02-29')).toEqual({
      precision: 'DAY',
      startDate: '2024-02-29',
      endDateExclusive: '2024-03-01',
    });
    expect(calendarTime('2024-02')).toEqual({
      precision: 'MONTH',
      startDate: '2024-02-01',
      endDateExclusive: '2024-03-01',
    });
    expect(calendarTime('2023-02')).toEqual({
      precision: 'MONTH',
      startDate: '2023-02-01',
      endDateExclusive: '2023-03-01',
    });
    expect(calendarTime('2000-02-29')).not.toBeNull();
    expect(calendarTime('1900-02-29')).toBeNull();
  });

  it('rejects calendar dates that do not exist', () => {
    expect(calendarTime('2023-02-29')).toBeNull();
    expect(calendarTime('2024-04-31')).toBeNull();
    expect(calendarTime('2024-13-01')).toBeNull();
    expect(calendarTime('2024-00-10')).toBeNull();
    expect(calendarTime('2024-01-00')).toBeNull();
    expect(calendarTime('0000-01-01')).toBeNull();
  });

  it('rejects malformed representations instead of guessing', () => {
    expect(calendarTime('2024-1')).toBeNull();
    expect(calendarTime('2024-01-1')).toBeNull();
    expect(calendarTime('2024/01/01')).toBeNull();
    expect(calendarTime('20240101')).toBeNull();
    expect(calendarTime('2024-01-01T00:00:00Z')).toBeNull();
    expect(calendarTime('2024-01-01 ')).not.toBeNull();
    expect(calendarTime('2024-01-01-extra')).toBeNull();
  });

  it('rejects ranges that would overflow the four-digit ISO year range', () => {
    expect(calendarTime('9999-12-31')).toBeNull();
    expect(calendarTime('9999-12')).toBeNull();
    expect(calendarTime('9999')).toBeNull();
    expect(calendarTime('9998-12-31')).toEqual({
      precision: 'DAY',
      startDate: '9998-12-31',
      endDateExclusive: '9999-01-01',
    });
  });
});

describe('validateLifeEventTime', () => {
  it('accepts UNKNOWN only when no concrete date fields are present', () => {
    expect(validateLifeEventTime({ precision: 'UNKNOWN', rawText: '大学期间' })).toEqual({
      valid: true,
    });
    expect(
      validateLifeEventTime(asTime({ precision: 'UNKNOWN', startDate: '2024-01-01' })),
    ).toEqual({ valid: false, reason: 'Invalid date, precision or timezone.' });
  });

  it('accepts canonical YEAR, MONTH and DAY ranges and rejects mismatched boundaries', () => {
    const year = calendarTime('2024');
    const month = calendarTime('2024-02');
    const day = calendarTime('2024-02-29');
    expect(year && validateLifeEventTime(year)).toEqual({ valid: true });
    expect(month && validateLifeEventTime(month)).toEqual({ valid: true });
    expect(day && validateLifeEventTime(day)).toEqual({ valid: true });

    expect(
      validateLifeEventTime({
        precision: 'YEAR',
        startDate: '2024-03-01',
        endDateExclusive: '2025-01-01',
      }),
    ).toEqual({ valid: false, reason: 'Invalid date, precision or timezone.' });

    expect(
      validateLifeEventTime({
        precision: 'MONTH',
        startDate: '2024-02-01',
        endDateExclusive: '2024-03-02',
      }),
    ).toEqual({ valid: false, reason: 'Invalid date, precision or timezone.' });

    expect(
      validateLifeEventTime({
        precision: 'DAY',
        startDate: '2023-02-29',
        endDateExclusive: '2023-03-01',
      }),
    ).toEqual({ valid: false, reason: 'Invalid date, precision or timezone.' });
  });

  it('validates INTERVAL boundaries, open endpoints and required raw text', () => {
    expect(
      validateLifeEventTime({
        precision: 'INTERVAL',
        startDate: '2020-01-01',
        endDateExclusive: '2021-01-01',
        rawText: '2020 年',
      }),
    ).toEqual({ valid: true });
    expect(
      validateLifeEventTime({
        precision: 'INTERVAL',
        startDate: '2020-01-01',
        rawText: '2020 年以后',
      }),
    ).toEqual({ valid: true });
    expect(
      validateLifeEventTime({
        precision: 'INTERVAL',
        endDateExclusive: '2021-01-01',
        rawText: '2021 年以前',
      }),
    ).toEqual({ valid: true });
    expect(validateLifeEventTime({ precision: 'INTERVAL', rawText: '大概 2013 年秋天' })).toEqual({
      valid: true,
    });

    expect(
      validateLifeEventTime({
        precision: 'INTERVAL',
        startDate: '2020-01-01',
        endDateExclusive: '2020-01-01',
        rawText: '同一天',
      }),
    ).toEqual({ valid: false, reason: 'Invalid date, precision or timezone.' });
    expect(
      validateLifeEventTime({
        precision: 'INTERVAL',
        startDate: '2021-01-01',
        endDateExclusive: '2020-01-01',
        rawText: '反向区间',
      }),
    ).toEqual({ valid: false, reason: 'Invalid date, precision or timezone.' });
    expect(validateLifeEventTime({ precision: 'INTERVAL', rawText: '   ' })).toEqual({
      valid: false,
      reason: 'Invalid date, precision or timezone.',
    });
    expect(
      validateLifeEventTime({
        precision: 'INTERVAL',
        startDate: '2023-02-29',
        rawText: '不存在的起始日',
      }),
    ).toEqual({ valid: false, reason: 'Invalid date, precision or timezone.' });
  });

  it('validates INSTANT timestamps and IANA timezones', () => {
    expect(
      validateLifeEventTime({
        precision: 'INSTANT',
        occurredAt: '2024-02-29T23:59:59+08:00',
        timezone: 'Asia/Shanghai',
      }),
    ).toEqual({ valid: true });
    expect(
      validateLifeEventTime({
        precision: 'INSTANT',
        occurredAt: '2024-01-01T00:00:00.123Z',
        timezone: 'UTC',
      }),
    ).toEqual({ valid: true });

    for (const invalid of [
      { occurredAt: '2024-02-29T24:00:00+08:00', timezone: 'Asia/Shanghai' },
      { occurredAt: '2024-02-29T23:59+08:00', timezone: 'Asia/Shanghai' },
      { occurredAt: '2024-02-29T23:59:59+99:99', timezone: 'Asia/Shanghai' },
      { occurredAt: '2024-02-29 23:59:59+08:00', timezone: 'Asia/Shanghai' },
      { occurredAt: '2024-02-29T23:59:59+08:00', timezone: '' },
      { occurredAt: '2024-02-29T23:59:59+08:00', timezone: '+08:00' },
      { occurredAt: '2024-02-29T23:59:59+08:00', timezone: 'Not/A_Zone' },
    ]) {
      expect(validateLifeEventTime({ precision: 'INSTANT', ...invalid })).toEqual({
        valid: false,
        reason: 'Invalid date, precision or timezone.',
      });
    }
  });
});
