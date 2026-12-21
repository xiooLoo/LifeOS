import type { LifeEventTime } from '@lifeos/contracts';

export type TimeValidationResult =
  | { valid: true }
  | { valid: false; reason: string };

function isIsoDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
}

/**
 * Validates the structural contract only.
 * Calendar range and timezone normalization will receive dedicated tests
 * before this function is used by write endpoints.
 */
export function validateLifeEventTime(time: LifeEventTime): TimeValidationResult {
  switch (time.precision) {
    case 'UNKNOWN':
      return { valid: true };
    case 'YEAR':
    case 'MONTH':
    case 'DAY':
      if (!isIsoDate(time.startDate) || !isIsoDate(time.endDateExclusive)) {
        return { valid: false, reason: 'Date range must use ISO calendar dates.' };
      }
      if (time.startDate >= time.endDateExclusive) {
        return { valid: false, reason: 'endDateExclusive must be later than startDate.' };
      }
      return { valid: true };
    case 'INSTANT':
      if (Number.isNaN(Date.parse(time.occurredAt)) || !time.timezone) {
        return { valid: false, reason: 'Instant requires a valid timestamp and timezone.' };
      }
      return { valid: true };
    case 'INTERVAL':
      if (time.startDate && !isIsoDate(time.startDate)) {
        return { valid: false, reason: 'startDate must use ISO calendar date.' };
      }
      if (time.endDateExclusive && !isIsoDate(time.endDateExclusive)) {
        return { valid: false, reason: 'endDateExclusive must use ISO calendar date.' };
      }
      if (time.startDate && time.endDateExclusive && time.startDate >= time.endDateExclusive) {
        return { valid: false, reason: 'endDateExclusive must be later than startDate.' };
      }
      return { valid: true };
  }
}
