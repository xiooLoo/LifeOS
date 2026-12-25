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

/**
 * Fixed display timezone for event-time formatting, timeline grouping and
 * timeline ordering/cursors (must match the SQL `Asia/Shanghai` expression in
 * packages/database/src/core-repository.ts).
 */
export const DISPLAY_TIMEZONE = 'Asia/Shanghai';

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
  pendingReviewCount: number;
  lastExportAt: string | null;
  recent: EntrySummary[];
};

export type InboxItemRecord = {
  id: string;
  inputType: string;
  sourceId: string | null;
  blobId: string | null;
  textContent: string | null;
  status: string;
  receivedAt: string;
  reviewedAt: string | null;
};

export type InboxItemReviewResult = {
  id: string;
  status: string;
  reviewedAt: string | null;
  entryId?: string;
};

export type SearchResult = {
  query: string;
  entries: EntrySummary[];
  documents: DocumentSummary[];
  nextCursor: string | null;
  totals: { entries: number; documents: number };
};

export type CursorPage<T> = {
  items: T[];
  nextCursor: string | null;
};

export type PagedResult<T> = CursorPage<T> & {
  total: number;
};

export type ExportFileEntry = {
  documentId: string;
  filename: string;
  version: number;
  byteSize: number;
  sha256: string;
  originalIncluded: boolean;
};

export type ExportManifest = {
  exportId: string;
  formatVersion: 1;
  exportedAt: string;
  workspace: { id: string; name: string };
  scope: 'METADATA_ONLY' | 'METADATA_AND_ORIGINALS';
  originalsIncluded: boolean;
  backupIncluded: false;
  counts: { entries: number; documents: number };
  integrity: {
    complete: boolean;
    checksumAlgorithm: 'sha256';
    entriesSha256: string;
    documentsSha256: string;
    manifestSha256: string;
  };
  files: ExportFileEntry[];
};

export type ExportedDocument = DocumentSummary & {
  original?: { contentBase64: string; sha256: string; verified: boolean };
};

export type ExportFormats = {
  entriesJsonl: string;
  entriesMarkdown: string;
  documentsCsv: string;
};

export type ExportBundle = {
  manifest: ExportManifest;
  workspace: WorkspaceSummary;
  entries: EntrySummary[];
  documents: ExportedDocument[];
  formats: ExportFormats;
};

export type ExportRequest = {
  includeOriginals?: boolean;
};

export type EntryInput = {
  title: string;
  body?: string;
  date?: string;
  sensitivity?: 1 | 2 | 3;
};
