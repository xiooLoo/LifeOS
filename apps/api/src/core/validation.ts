import type { LifeEventTime } from '@lifeos/contracts';
import { calendarTime } from '@lifeos/domain';

export type ParsedEntry = {
  title: string;
  body: string;
  time: LifeEventTime;
  sensitivity: 1 | 2 | 3;
};

export type ParsedEntryUpdate = ParsedEntry & { version: number };

export type ParsedDocument = {
  title: string;
  filename: string;
  sensitivity: 1 | 2 | 3;
  content: Buffer;
};

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; error: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseSensitivity(value: unknown): 1 | 2 | 3 | null {
  if (value === 1 || value === 2 || value === 3) {
    return value;
  }
  return null;
}

function parseTitle(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length >= 1 && trimmed.length <= 120 ? trimmed : null;
}

function parseBody(value: unknown): string | null {
  if (value === undefined) {
    return '';
  }
  if (typeof value !== 'string' || value.length > 10000) {
    return null;
  }
  return value.trim();
}

function parseDate(value: unknown): LifeEventTime | null {
  if (value === undefined) {
    return { precision: 'UNKNOWN' };
  }
  if (typeof value !== 'string' || value.length > 32) {
    return null;
  }
  return calendarTime(value);
}

export function parsePositiveInt(value: unknown): number | null {
  const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof number !== 'number' || !Number.isInteger(number) || number <= 0) {
    return null;
  }
  return number;
}

export function parseCreateEntryBody(body: unknown): ValidationResult<ParsedEntry> {
  if (!isRecord(body)) {
    return { ok: false, error: '请求体必须是对象。' };
  }
  const title = parseTitle(body['title']);
  const content = parseBody(body['body']);
  const time = parseDate(body['date']);
  const sensitivity =
    body['sensitivity'] === undefined ? 2 : parseSensitivity(body['sensitivity']);
  if (title === null) {
    return { ok: false, error: '标题不能为空且不超过 120 个字符。' };
  }
  if (content === null) {
    return { ok: false, error: '正文不能超过 10000 个字符。' };
  }
  if (time === null) {
    return { ok: false, error: '时间格式应为 2024、2024-05 或 2024-05-01，未知可留空。' };
  }
  if (sensitivity === null) {
    return { ok: false, error: '敏感等级只能是 1、2 或 3。' };
  }
  return { ok: true, value: { title, body: content, time, sensitivity } };
}

export function parseUpdateEntryBody(body: unknown): ValidationResult<ParsedEntryUpdate> {
  if (!isRecord(body)) {
    return { ok: false, error: '请求体必须是对象。' };
  }
  const version = parsePositiveInt(body['version']);
  const base = parseCreateEntryBody(body);
  if (version === null) {
    return { ok: false, error: 'version 必须是正整数。' };
  }
  if (!base.ok) {
    return base;
  }
  return { ok: true, value: { ...base.value, version } };
}

export function parseArchiveBody(body: unknown): ValidationResult<number> {
  if (!isRecord(body)) {
    return { ok: false, error: '请求体必须是对象。' };
  }
  const version = parsePositiveInt(body['version']);
  return version === null
    ? { ok: false, error: 'version 必须是正整数。' }
    : { ok: true, value: version };
}

// Linear-time alphabet check (length/padding are validated separately);
// nested-quantifier base64 regexes overflow the stack on multi-megabyte input.
const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;

export function parseDocumentBody(
  body: unknown,
  maxUploadBytes: number,
): ValidationResult<ParsedDocument> {
  if (!isRecord(body)) {
    return { ok: false, error: '请求体必须是对象。' };
  }
  const rawTitle = body['title'];
  const rawFilename = body['filename'];
  const rawContent = body['contentBase64'];
  const title = typeof rawTitle === 'string' ? rawTitle.trim() : '';
  const filename = typeof rawFilename === 'string' ? rawFilename.trim() : '';
  if (title.length < 1 || title.length > 200) {
    return { ok: false, error: '文档标题不能为空且不超过 200 个字符。' };
  }
  if (
    filename.length < 1 ||
    filename.length > 255 ||
    filename === '.' ||
    filename === '..' ||
    /[\\/\0]/.test(filename)
  ) {
    return { ok: false, error: '文件名不能为空、超过 255 个字符或包含路径分隔符。' };
  }
  if (typeof rawContent !== 'string' || rawContent.length === 0) {
    return { ok: false, error: '缺少文件内容。' };
  }
  const maxEncodedLength = Math.ceil(maxUploadBytes / 3) * 4 + 4;
  if (rawContent.length > maxEncodedLength) {
    return { ok: false, error: `文件不能超过 ${Math.floor(maxUploadBytes / 1024 / 1024)} MB。` };
  }
  if (rawContent.length % 4 !== 0 || !BASE64_PATTERN.test(rawContent)) {
    return { ok: false, error: '文件内容必须是合法的 base64 字符串。' };
  }
  const content = Buffer.from(rawContent, 'base64');
  if (content.length === 0) {
    return { ok: false, error: '空文件不能上传。' };
  }
  if (content.length > maxUploadBytes) {
    return { ok: false, error: `文件不能超过 ${Math.floor(maxUploadBytes / 1024 / 1024)} MB。` };
  }
  const sensitivity =
    body['sensitivity'] === undefined ? 2 : parseSensitivity(body['sensitivity']);
  if (sensitivity === null) {
    return { ok: false, error: '敏感等级只能是 1、2 或 3。' };
  }
  return { ok: true, value: { title, filename, sensitivity, content } };
}

export function parseIdempotencyKey(value: string | string[] | undefined): string | null | 'INVALID' {
  const single = Array.isArray(value) ? value[0] : value;
  if (single === undefined || single.trim() === '') {
    return null;
  }
  const trimmed = single.trim();
  if (trimmed.length > 128) {
    return 'INVALID';
  }
  return trimmed;
}
