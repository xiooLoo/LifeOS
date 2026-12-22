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
  | {
      precision: 'YEAR' | 'MONTH' | 'DAY';
      startDate: string;
      endDateExclusive: string;
      rawText?: string;
    }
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

export type PrincipalType = 'OWNER' | 'AGENT' | 'INTEGRATION';

export type PrincipalSummary = {
  id: string;
  type: PrincipalType;
  displayName: string;
};

export type WorkspaceSummary = {
  id: string;
  name: string;
  workspaceType: string;
  role: string;
  isOwner: boolean;
};

export type AuthSessionPayload = {
  principal: PrincipalSummary;
  workspace: WorkspaceSummary | null;
  csrfToken: string;
  expiresAt: string;
};

export type EntryStatus = 'INBOX' | 'ARCHIVED';

export type EntrySummary = {
  id: string;
  workspaceId: string;
  title: string;
  body: string;
  time: LifeEventTime;
  sensitivity: SensitivityLevel;
  status: EntryStatus;
  version: number;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type DocumentSummary = {
  id: string;
  workspaceId: string;
  title: string;
  sensitivity: SensitivityLevel;
  currentVersion: number;
  filename: string;
  mimeType: string;
  byteSize: number;
  sha256: string;
  createdAt: string;
  updatedAt: string;
};

export type AuditEvent = {
  id: string;
  action: string;
  resourceType: string;
  resourceId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
};

export type DashboardSummary = {
  inboxCount: number;
  timelineCount: number;
  documentCount: number;
  recent: EntrySummary[];
};

export type SearchResult = {
  query: string;
  entries: EntrySummary[];
  documents: DocumentSummary[];
};

export type ExportBundle = {
  exportedAt: string;
  workspace: WorkspaceSummary;
  entries: EntrySummary[];
  documents: DocumentSummary[];
};

export type EntryInput = {
  title: string;
  body?: string;
  date?: string;
  sensitivity?: 1 | 2 | 3;
};
