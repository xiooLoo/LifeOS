export type ApiError = {
  code: string;
  message: string;
  requestId: string;
  details?: Record<string, unknown>;
};

export type ApiSuccess<T> = {
  data: T;
  meta: {
    requestId: string;
    createdAt: string;
  };
};

export type SensitivityLevel = 0 | 1 | 2 | 3 | 4;

export type TimePrecision = 'UNKNOWN' | 'YEAR' | 'MONTH' | 'DAY' | 'INSTANT' | 'INTERVAL';

export type LifeEventTime =
  | { precision: 'UNKNOWN'; rawText?: string }
  | { precision: 'YEAR' | 'MONTH' | 'DAY'; startDate: string; endDateExclusive: string; rawText?: string }
  | { precision: 'INSTANT'; occurredAt: string; timezone: string; rawText?: string }
  | { precision: 'INTERVAL'; startDate?: string; endDateExclusive?: string; rawText: string };

export type LifeEventSummary = {
  id: string;
  workspaceId: string;
  title: string;
  category: string;
  time: LifeEventTime;
  sensitivity: SensitivityLevel;
  verification: 'UNCONFIRMED' | 'OWNER_CONFIRMED' | 'DISPUTED';
  version: number;
};
