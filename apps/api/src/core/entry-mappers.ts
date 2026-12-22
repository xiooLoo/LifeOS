import type {
  AuditEvent,
  DocumentSummary,
  EntryStatus,
  EntrySummary,
  LifeEventTime,
  SensitivityLevel,
} from '@lifeos/contracts';
import type {
  AuditRecord,
  DocumentRecord,
  EntryRecord,
  EntryTimeColumns,
} from '@lifeos/database/core-repository';

function toSensitivity(value: number): SensitivityLevel {
  if (value === 0 || value === 1 || value === 2 || value === 3 || value === 4) {
    return value;
  }
  return 2;
}

export function toEntryStatus(value: string): EntryStatus {
  return value === 'ARCHIVED' ? 'ARCHIVED' : 'INBOX';
}

export function toEntryTime(record: EntryRecord): LifeEventTime {
  const raw = record.rawText ?? undefined;
  const rawPart = raw === undefined ? {} : { rawText: raw };
  switch (record.timePrecision) {
    case 'YEAR':
    case 'MONTH':
    case 'DAY':
      if (record.startDate !== null && record.endDateExclusive !== null) {
        return {
          precision: record.timePrecision,
          startDate: record.startDate,
          endDateExclusive: record.endDateExclusive,
          ...rawPart,
        };
      }
      break;
    case 'INSTANT':
      if (record.occurredAt !== null && record.timezone !== null) {
        return {
          precision: 'INSTANT',
          occurredAt: record.occurredAt.toISOString(),
          timezone: record.timezone,
          ...rawPart,
        };
      }
      break;
    case 'INTERVAL':
      if (raw !== undefined) {
        return {
          precision: 'INTERVAL',
          rawText: raw,
          ...(record.startDate === null ? {} : { startDate: record.startDate }),
          ...(record.endDateExclusive === null
            ? {}
            : { endDateExclusive: record.endDateExclusive }),
        };
      }
      break;
    case 'UNKNOWN':
      break;
  }
  return raw === undefined ? { precision: 'UNKNOWN' } : { precision: 'UNKNOWN', rawText: raw };
}

export function toTimeColumns(time: LifeEventTime): EntryTimeColumns {
  const rawText = 'rawText' in time && typeof time.rawText === 'string' ? time.rawText : null;
  switch (time.precision) {
    case 'YEAR':
    case 'MONTH':
    case 'DAY':
      return {
        precision: time.precision,
        startDate: time.startDate,
        endDateExclusive: time.endDateExclusive,
        occurredAt: null,
        timezone: null,
        rawText,
      };
    case 'INSTANT':
      return {
        precision: 'INSTANT',
        startDate: null,
        endDateExclusive: null,
        occurredAt: new Date(time.occurredAt),
        timezone: time.timezone,
        rawText,
      };
    case 'INTERVAL':
      return {
        precision: 'INTERVAL',
        startDate: time.startDate ?? null,
        endDateExclusive: time.endDateExclusive ?? null,
        occurredAt: null,
        timezone: null,
        rawText: time.rawText,
      };
    case 'UNKNOWN':
      return {
        precision: 'UNKNOWN',
        startDate: null,
        endDateExclusive: null,
        occurredAt: null,
        timezone: null,
        rawText,
      };
  }
}

export function toEntrySummary(record: EntryRecord): EntrySummary {
  return {
    id: record.id,
    workspaceId: record.workspaceId,
    title: record.title,
    body: record.body,
    time: toEntryTime(record),
    sensitivity: toSensitivity(record.sensitivity),
    status: record.status,
    version: record.version,
    archivedAt: record.archivedAt === null ? null : record.archivedAt.toISOString(),
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

export function toDocumentSummary(record: DocumentRecord): DocumentSummary {
  return {
    id: record.id,
    workspaceId: record.workspaceId,
    title: record.title,
    sensitivity: toSensitivity(record.sensitivity),
    currentVersion: record.currentVersion,
    filename: record.filename,
    mimeType: record.mimeType,
    byteSize: record.byteSize,
    sha256: record.sha256,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

export function toAuditEvent(record: AuditRecord): AuditEvent {
  return {
    id: record.id,
    action: record.action,
    resourceType: record.resourceType,
    resourceId: record.resourceId,
    metadata: record.metadata,
    createdAt: record.createdAt.toISOString(),
  };
}
