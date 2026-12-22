import type { LifeEventTime } from '@lifeos/contracts';

export type TimeValidationResult = { valid: true } | { valid: false; reason: string };
function isDate(value: string): boolean {
  if (!/^\d{4}-\d\d-\d\d$/.test(value) || value.startsWith('0000')) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function calendarTime(input: string): LifeEventTime | null {
  const raw = input.trim();
  if (!raw) return { precision: 'UNKNOWN' };
  if (!/^\d{4}(-\d\d){0,2}$/.test(raw)) return null;
  const precision = raw.length === 4 ? 'YEAR' : raw.length === 7 ? 'MONTH' : 'DAY';
  const startDate = raw + '-01-01'.slice(raw.length - 4);
  if (!isDate(startDate)) return null;
  const end = new Date(startDate + 'T00:00:00Z');
  if (precision === 'YEAR') end.setUTCFullYear(end.getUTCFullYear() + 1);
  else if (precision === 'MONTH') end.setUTCMonth(end.getUTCMonth() + 1);
  else end.setUTCDate(end.getUTCDate() + 1);
  if (end.getUTCFullYear() > 9999) return null;
  return { precision, startDate, endDateExclusive: end.toISOString().slice(0, 10) };
}

export function validateLifeEventTime(time: LifeEventTime): TimeValidationResult {
  const invalid = { valid: false, reason: 'Invalid date, precision or timezone.' } as const;
  const valid = { valid: true } as const;
  switch (time.precision) {
    case 'UNKNOWN':
      return 'startDate' in time || 'endDateExclusive' in time || 'occurredAt' in time
        ? invalid
        : valid;
    case 'YEAR':
    case 'MONTH':
    case 'DAY': {
      if (!isDate(time.startDate)) return invalid;
      const expected = calendarTime(
        time.startDate.slice(0, { YEAR: 4, MONTH: 7, DAY: 10 }[time.precision]),
      );
      return expected &&
        'startDate' in expected &&
        expected.startDate === time.startDate &&
        expected.endDateExclusive === time.endDateExclusive
        ? valid
        : invalid;
    }
    case 'INTERVAL': {
      const { startDate: a, endDateExclusive: b } = time;
      return time.rawText?.trim() &&
        (a === undefined || isDate(a)) &&
        (b === undefined || isDate(b)) &&
        (!a || !b || a < b)
        ? valid
        : invalid;
    }
    case 'INSTANT':
      if (
        !/^\d{4}-\d\d-\d\dT([01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.\d+)?(Z|[+-]\d\d:\d\d)$/.test(
          time.occurredAt,
        ) ||
        !isDate(time.occurredAt.slice(0, 10)) ||
        !Number.isFinite(Date.parse(time.occurredAt)) ||
        !time.timezone ||
        /^[+-]/.test(time.timezone)
      )
        return invalid;
      try {
        new Intl.DateTimeFormat('en', { timeZone: time.timezone });
        return valid;
      } catch {
        return invalid;
      }
    default:
      return invalid;
  }
}
