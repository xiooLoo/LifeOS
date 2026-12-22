import { createHash } from 'node:crypto';
import type {
  DocumentSummary,
  EntrySummary,
  ExportFileEntry,
  ExportFormats,
  ExportManifest,
  ExportedDocument,
  LifeEventTime,
} from '@lifeos/contracts';

/**
 * Pure export formatting and integrity helpers (WB-R1).
 *
 * `ExportManifest.integrity` binds the bundle together:
 *  - `entriesSha256`   = SHA-256 of the UTF-8 `formats.entriesJsonl` payload.
 *  - `documentsSha256` = SHA-256 of the canonical JSON array of document
 *                        metadata (originals excluded; each original carries
 *                        its own SHA-256 and is verified against the vault
 *                        before it is attached).
 *  - `manifestSha256`  = SHA-256 of the deterministic manifest projection
 *                        built by `computeManifestDigest` (all fields except
 *                        `integrity.manifestSha256` itself).
 *
 * Any partial or unverifiable export fails by exception; callers never receive
 * a "successful" bundle with missing records.
 */

export function sha256Hex(input: string | Uint8Array): string {
  return createHash('sha256').update(input).digest('hex');
}

export function buildEntriesJsonl(entries: readonly EntrySummary[]): string {
  if (entries.length === 0) {
    return '';
  }
  return `${entries.map((entry) => JSON.stringify(entry)).join('\n')}\n`;
}

function markdownInline(text: string): string {
  return text.replace(/\r?\n/g, ' ').replace(/[\\`*_{}[\]()#+\-.!|>~]/g, '\\$&');
}

function describeTime(time: LifeEventTime): string {
  switch (time.precision) {
    case 'UNKNOWN':
      return time.rawText === undefined ? '未知（待确认）' : `未知（原始描述：${time.rawText}）`;
    case 'YEAR':
      return `${time.startDate.slice(0, 4)} 年（仅年份，${time.startDate} ～ ${time.endDateExclusive}）`;
    case 'MONTH':
      return `${time.startDate.slice(0, 7)} 月（${time.startDate} ～ ${time.endDateExclusive}）`;
    case 'DAY':
      return `${time.startDate}（${time.startDate} ～ ${time.endDateExclusive}）`;
    case 'INSTANT':
      return `${time.occurredAt}（时刻，时区 ${time.timezone}）`;
    case 'INTERVAL': {
      const start = time.startDate ?? '未知起点';
      const end = time.endDateExclusive ?? '未知终点';
      return `${time.rawText}（区间 ${start} ～ ${end}，终点不含）`;
    }
  }
}

export function buildEntriesMarkdown(
  entries: readonly EntrySummary[],
  header: { workspaceName: string; workspaceId: string; exportedAt: string; scopeLabel: string },
): string {
  const lines: string[] = [
    '# 知生 LifeOS · 数据导出',
    '',
    `- 工作空间：${markdownInline(header.workspaceName)}（${header.workspaceId}）`,
    `- 导出时间：${header.exportedAt}`,
    `- 导出范围：${header.scopeLabel}`,
    `- 记录数：${entries.length}`,
    '',
    '---',
    '',
  ];
  for (const entry of entries) {
    lines.push(`## ${markdownInline(entry.title)}`, '');
    lines.push(`- 记录 ID：${entry.id}`);
    lines.push(`- 状态：${entry.status === 'INBOX' ? '收件箱' : '已归档'}`);
    lines.push(`- 事件时间：${describeTime(entry.time)}`);
    lines.push(`- 敏感等级：${entry.sensitivity}`);
    lines.push(`- 版本：${entry.version}`);
    lines.push(`- 创建时间：${entry.createdAt}`);
    lines.push(`- 更新时间：${entry.updatedAt}`, '');
    if (entry.body.trim() !== '') {
      lines.push(entry.body, '');
    }
    lines.push('---', '');
  }
  return lines.join('\n');
}

function csvCell(value: string | number | boolean): string {
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

const DOCUMENT_CSV_HEADER = [
  'document_id',
  'workspace_id',
  'title',
  'current_version',
  'filename',
  'mime_type',
  'byte_size',
  'sha256',
  'sensitivity',
  'created_at',
  'updated_at',
  'original_included',
] as const;

export function buildDocumentsCsv(documents: readonly ExportedDocument[]): string {
  const rows: string[] = [DOCUMENT_CSV_HEADER.join(',')];
  for (const document of documents) {
    rows.push(
      [
        document.id,
        document.workspaceId,
        csvCell(document.title),
        document.currentVersion,
        csvCell(document.filename),
        csvCell(document.mimeType),
        document.byteSize,
        document.sha256,
        document.sensitivity,
        document.createdAt,
        document.updatedAt,
        document.original?.verified === true,
      ].join(','),
    );
  }
  return `${rows.join('\n')}\n`;
}

/** Canonical metadata-only projection used for `documentsSha256`. */
export function documentsMetadataJson(documents: readonly ExportedDocument[]): string {
  return JSON.stringify(
    documents.map((document) => ({
      id: document.id,
      workspaceId: document.workspaceId,
      title: document.title,
      sensitivity: document.sensitivity,
      currentVersion: document.currentVersion,
      filename: document.filename,
      mimeType: document.mimeType,
      byteSize: document.byteSize,
      sha256: document.sha256,
      createdAt: document.createdAt,
      updatedAt: document.updatedAt,
    })),
  );
}

export function buildExportFileEntries(documents: readonly ExportedDocument[]): ExportFileEntry[] {
  return documents.map((document) => ({
    documentId: document.id,
    filename: document.filename,
    version: document.currentVersion,
    byteSize: document.byteSize,
    sha256: document.sha256,
    originalIncluded: document.original?.verified === true,
  }));
}

export type ManifestDigestInput = {
  exportId: string;
  formatVersion: 1;
  exportedAt: string;
  workspace: { id: string; name: string };
  scope: ExportManifest['scope'];
  originalsIncluded: boolean;
  backupIncluded: false;
  counts: { entries: number; documents: number };
  files: readonly ExportFileEntry[];
  entriesSha256: string;
  documentsSha256: string;
};

/** Deterministic projection hashed into `integrity.manifestSha256`. */
export function computeManifestDigest(input: ManifestDigestInput): string {
  const canonical = JSON.stringify({
    exportId: input.exportId,
    formatVersion: input.formatVersion,
    exportedAt: input.exportedAt,
    workspace: { id: input.workspace.id, name: input.workspace.name },
    scope: input.scope,
    originalsIncluded: input.originalsIncluded,
    backupIncluded: input.backupIncluded,
    counts: { entries: input.counts.entries, documents: input.counts.documents },
    files: input.files.map((file) => ({
      documentId: file.documentId,
      filename: file.filename,
      version: file.version,
      byteSize: file.byteSize,
      sha256: file.sha256,
      originalIncluded: file.originalIncluded,
    })),
    entriesSha256: input.entriesSha256,
    documentsSha256: input.documentsSha256,
  });
  return sha256Hex(canonical);
}

export function buildManifest(input: {
  exportId: string;
  exportedAt: string;
  workspace: { id: string; name: string };
  includeOriginals: boolean;
  entries: readonly EntrySummary[];
  documents: readonly ExportedDocument[];
  formats: ExportFormats;
}): ExportManifest {
  const files = buildExportFileEntries(input.documents);
  const entriesSha256 = sha256Hex(input.formats.entriesJsonl);
  const documentsSha256 = sha256Hex(documentsMetadataJson(input.documents));
  const originalsIncluded = input.includeOriginals;
  const manifestDigestInput: ManifestDigestInput = {
    exportId: input.exportId,
    formatVersion: 1,
    exportedAt: input.exportedAt,
    workspace: { id: input.workspace.id, name: input.workspace.name },
    scope: originalsIncluded ? 'METADATA_AND_ORIGINALS' : 'METADATA_ONLY',
    originalsIncluded,
    backupIncluded: false,
    counts: { entries: input.entries.length, documents: input.documents.length },
    files,
    entriesSha256,
    documentsSha256,
  };
  return {
    exportId: manifestDigestInput.exportId,
    formatVersion: manifestDigestInput.formatVersion,
    exportedAt: manifestDigestInput.exportedAt,
    workspace: manifestDigestInput.workspace,
    scope: manifestDigestInput.scope,
    originalsIncluded: manifestDigestInput.originalsIncluded,
    backupIncluded: manifestDigestInput.backupIncluded,
    counts: manifestDigestInput.counts,
    files: [...manifestDigestInput.files],
    integrity: {
      complete: true,
      checksumAlgorithm: 'sha256',
      entriesSha256,
      documentsSha256,
      manifestSha256: computeManifestDigest(manifestDigestInput),
    },
  };
}

export function buildExportFormats(
  entries: readonly EntrySummary[],
  documents: readonly ExportedDocument[],
  header: {
    workspaceName: string;
    workspaceId: string;
    exportedAt: string;
    includeOriginals: boolean;
  },
): ExportFormats {
  return {
    entriesJsonl: buildEntriesJsonl(entries),
    entriesMarkdown: buildEntriesMarkdown(entries, {
      workspaceName: header.workspaceName,
      workspaceId: header.workspaceId,
      exportedAt: header.exportedAt,
      scopeLabel: header.includeOriginals ? '元数据与原件' : '仅元数据（不含原件）',
    }),
    documentsCsv: buildDocumentsCsv(documents),
  };
}

/** Recomputes the manifest digest from a received manifest for verification. */
export function verifyManifestDigest(manifest: ExportManifest): boolean {
  const expected = computeManifestDigest({
    exportId: manifest.exportId,
    formatVersion: manifest.formatVersion,
    exportedAt: manifest.exportedAt,
    workspace: manifest.workspace,
    scope: manifest.scope,
    originalsIncluded: manifest.originalsIncluded,
    backupIncluded: manifest.backupIncluded,
    counts: manifest.counts,
    files: manifest.files,
    entriesSha256: manifest.integrity.entriesSha256,
    documentsSha256: manifest.integrity.documentsSha256,
  });
  return expected === manifest.integrity.manifestSha256;
}

/** Narrow helper for tests/builders: strips a document back to its summary. */
export function toDocumentSummaryOnly(document: ExportedDocument): DocumentSummary {
  const { original: _original, ...summary } = document;
  return summary;
}
