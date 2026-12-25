import type {
  InboxItemDraft,
  InboxItemReviewDraft,
  MemoryDraft,
  MemoryUpdateDraft,
  PersonDraft,
  PlaceDraft,
  RelationDraft,
} from './core.service.js';
import type { ValidationResult } from './validation.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readText(
  raw: unknown,
  min: number,
  max: number,
): { ok: true; value: string } | { ok: false } {
  if (typeof raw !== 'string') {
    return { ok: false };
  }
  const trimmed = raw.trim();
  if (trimmed.length < min || trimmed.length > max) {
    return { ok: false };
  }
  return { ok: true, value: trimmed };
}

function readSensitivity(raw: unknown): 1 | 2 | 3 | undefined | null {
  if (raw === undefined) {
    return undefined;
  }
  if (raw === 1 || raw === 2 || raw === 3) {
    return raw;
  }
  return null;
}

function readEnum<T extends string>(raw: unknown, values: readonly T[]): T | undefined | null {
  if (raw === undefined) {
    return undefined;
  }
  if (typeof raw === 'string' && (values as readonly string[]).includes(raw)) {
    return raw as T;
  }
  return null;
}

function readOptionalDateOrNull(
  raw: unknown,
): { ok: true; value: string | null | undefined } | { ok: false } {
  if (raw === undefined) {
    return { ok: true, value: undefined };
  }
  if (raw === null) {
    return { ok: true, value: null };
  }
  if (typeof raw === 'string' && DATE_PATTERN.test(raw)) {
    return { ok: true, value: raw };
  }
  return { ok: false };
}

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

export function parsePersonBody(body: unknown): ValidationResult<PersonDraft> {
  if (!isRecord(body)) {
    return { ok: false, error: '请求体必须是对象。' };
  }
  const displayName = readText(body['displayName'], 1, 120);
  if (!displayName.ok) {
    return { ok: false, error: 'displayName 必须是 1 到 120 个字符。' };
  }
  const birthday = readOptionalDateOrNull(body['birthday']);
  if (!birthday.ok) {
    return { ok: false, error: 'birthday 必须是 YYYY-MM-DD 或 null。' };
  }
  const birthdayPrecision = readEnum(body['birthdayPrecision'], [
    'UNKNOWN',
    'YEAR',
    'MONTH',
    'DAY',
  ] as const);
  if (birthdayPrecision === null) {
    return { ok: false, error: 'birthdayPrecision 不合法。' };
  }
  const consentStatus = readEnum(body['consentStatus'], [
    'UNKNOWN',
    'PENDING',
    'GRANTED',
    'REVOKED',
    'WITHDRAWN',
  ] as const);
  if (consentStatus === null) {
    return { ok: false, error: 'consentStatus 不合法。' };
  }
  let bio: string | undefined;
  if (body['bio'] !== undefined) {
    const parsed = readText(body['bio'], 0, 2000);
    if (!parsed.ok) {
      return { ok: false, error: 'bio 不能超过 2000 个字符。' };
    }
    bio = parsed.value;
  }
  if (body['isSelf'] !== undefined && typeof body['isSelf'] !== 'boolean') {
    return { ok: false, error: 'isSelf 必须是布尔值。' };
  }
  const sensitivity = readSensitivity(body['sensitivity']);
  if (sensitivity === null) {
    return { ok: false, error: 'sensitivity 必须是 1、2 或 3。' };
  }
  return {
    ok: true,
    value: {
      displayName: displayName.value,
      ...(birthday.value === undefined ? {} : { birthday: birthday.value }),
      ...(birthdayPrecision === undefined ? {} : { birthdayPrecision }),
      ...(bio === undefined ? {} : { bio }),
      ...(consentStatus === undefined ? {} : { consentStatus }),
      ...(body['isSelf'] === undefined ? {} : { isSelf: body['isSelf'] as boolean }),
      ...(sensitivity === undefined ? {} : { sensitivity }),
    },
  };
}

function readCoordinate(raw: unknown, min: number, max: number): number | null | undefined | 'bad' {
  if (raw === undefined) {
    return undefined;
  }
  if (raw === null) {
    return null;
  }
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= min && raw <= max) {
    return raw;
  }
  return 'bad';
}

export function parsePlaceBody(body: unknown): ValidationResult<PlaceDraft> {
  if (!isRecord(body)) {
    return { ok: false, error: '请求体必须是对象。' };
  }
  const name = readText(body['name'], 1, 120);
  if (!name.ok) {
    return { ok: false, error: 'name 必须是 1 到 120 个字符。' };
  }
  const latitude = readCoordinate(body['latitude'], -90, 90);
  if (latitude === 'bad') {
    return { ok: false, error: 'latitude 必须在 -90 到 90 之间。' };
  }
  const longitude = readCoordinate(body['longitude'], -180, 180);
  if (longitude === 'bad') {
    return { ok: false, error: 'longitude 必须在 -180 到 180 之间。' };
  }
  const locationPrecision = readEnum(body['locationPrecision'], [
    'UNKNOWN',
    'COARSE',
    'CITY',
    'STREET',
    'EXACT',
  ] as const);
  if (locationPrecision === null) {
    return { ok: false, error: 'locationPrecision 不合法。' };
  }
  const sensitivity = readSensitivity(body['sensitivity']);
  if (sensitivity === null) {
    return { ok: false, error: 'sensitivity 必须是 1、2 或 3。' };
  }
  return {
    ok: true,
    value: {
      name: name.value,
      ...(latitude === undefined ? {} : { latitude }),
      ...(longitude === undefined ? {} : { longitude }),
      ...(locationPrecision === undefined ? {} : { locationPrecision }),
      ...(sensitivity === undefined ? {} : { sensitivity }),
    },
  };
}

export function parseRelationBody(body: unknown): ValidationResult<RelationDraft> {
  if (!isRecord(body)) {
    return { ok: false, error: '请求体必须是对象。' };
  }
  if (!isUuid(body['fromEntityId']) || !isUuid(body['toEntityId'])) {
    return { ok: false, error: 'fromEntityId 与 toEntityId 必须是 UUID。' };
  }
  const relationType = readText(body['relationType'], 1, 64);
  if (!relationType.ok) {
    return { ok: false, error: 'relationType 必须是 1 到 64 个字符。' };
  }
  const validFrom = readOptionalDateOrNull(body['validFrom']);
  const validTo = readOptionalDateOrNull(body['validTo']);
  if (!validFrom.ok || !validTo.ok) {
    return { ok: false, error: 'validFrom / validTo 必须是 YYYY-MM-DD 或 null。' };
  }
  if (
    typeof validFrom.value === 'string' &&
    typeof validTo.value === 'string' &&
    validFrom.value >= validTo.value
  ) {
    return { ok: false, error: 'validFrom 必须早于 validTo。' };
  }
  let confidence: number | undefined;
  if (body['confidence'] !== undefined) {
    const raw = body['confidence'];
    if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0 || raw > 1) {
      return { ok: false, error: 'confidence 必须在 0 到 1 之间。' };
    }
    confidence = raw;
  }
  const verification = readEnum(body['verification'], [
    'UNCONFIRMED',
    'OWNER_CONFIRMED',
    'DISPUTED',
  ] as const);
  if (verification === null) {
    return { ok: false, error: 'verification 不合法。' };
  }
  return {
    ok: true,
    value: {
      fromEntityId: body['fromEntityId'],
      toEntityId: body['toEntityId'],
      relationType: relationType.value,
      ...(validFrom.value === undefined ? {} : { validFrom: validFrom.value }),
      ...(validTo.value === undefined ? {} : { validTo: validTo.value }),
      ...(confidence === undefined ? {} : { confidence }),
      ...(verification === undefined ? {} : { verification }),
    },
  };
}

export function parseTagBody(body: unknown): ValidationResult<{ name: string }> {
  if (!isRecord(body)) {
    return { ok: false, error: '请求体必须是对象。' };
  }
  const name = readText(body['name'], 1, 64);
  if (!name.ok) {
    return { ok: false, error: 'name 必须是 1 到 64 个字符。' };
  }
  return { ok: true, value: { name: name.value } };
}

const ENTRY_TYPES = ['DIARY', 'NOTE', 'KNOWLEDGE', 'REFLECTION', 'IDEA'] as const;
const EPISTEMIC_TYPES = ['FACT', 'SELF_REPORT', 'INFERENCE', 'PREDICTION'] as const;
const VERIFICATIONS = ['UNCONFIRMED', 'OWNER_CONFIRMED', 'DISPUTED'] as const;

export function parseMemoryCreateBody(body: unknown): ValidationResult<MemoryDraft> {
  if (!isRecord(body)) {
    return { ok: false, error: '请求体必须是对象。' };
  }
  const title = readText(body['title'], 1, 120);
  if (!title.ok) {
    return { ok: false, error: 'title 必须是 1 到 120 个字符。' };
  }
  const entryType = readEnum(body['entryType'], ENTRY_TYPES);
  if (entryType === null || entryType === undefined) {
    return { ok: false, error: 'entryType 必须是 DIARY/NOTE/KNOWLEDGE/REFLECTION/IDEA。' };
  }
  const content = readText(body['contentMarkdown'], 1, 20000);
  if (!content.ok) {
    return { ok: false, error: 'contentMarkdown 必须是 1 到 20000 个字符。' };
  }
  let memoryLayer: number | undefined;
  if (body['memoryLayer'] !== undefined) {
    const raw = body['memoryLayer'];
    if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1 || raw > 5) {
      return { ok: false, error: 'memoryLayer 必须是 1 到 5 的整数。' };
    }
    memoryLayer = raw;
  }
  const epistemicType = readEnum(body['epistemicType'], EPISTEMIC_TYPES);
  if (epistemicType === null) {
    return { ok: false, error: 'epistemicType 不合法。' };
  }
  const verification = readEnum(body['verification'], VERIFICATIONS);
  if (verification === null) {
    return { ok: false, error: 'verification 不合法。' };
  }
  let observedAt: Date | null | undefined;
  if (body['observedAt'] !== undefined) {
    if (body['observedAt'] === null) {
      observedAt = null;
    } else if (
      typeof body['observedAt'] === 'string' &&
      !Number.isNaN(Date.parse(body['observedAt']))
    ) {
      observedAt = new Date(body['observedAt']);
    } else {
      return { ok: false, error: 'observedAt 必须是 ISO 日期时间或 null。' };
    }
  }
  const sensitivity = readSensitivity(body['sensitivity']);
  if (sensitivity === null) {
    return { ok: false, error: 'sensitivity 必须是 1、2 或 3。' };
  }
  return {
    ok: true,
    value: {
      title: title.value,
      entryType,
      contentMarkdown: content.value,
      ...(memoryLayer === undefined ? {} : { memoryLayer }),
      ...(epistemicType === undefined ? {} : { epistemicType }),
      ...(verification === undefined ? {} : { verification }),
      ...(observedAt === undefined ? {} : { observedAt }),
      ...(sensitivity === undefined ? {} : { sensitivity }),
    },
  };
}

export function parseMemoryUpdateBody(body: unknown): ValidationResult<MemoryUpdateDraft> {
  if (!isRecord(body)) {
    return { ok: false, error: '请求体必须是对象。' };
  }
  const version = body['version'];
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    return { ok: false, error: 'version 必须是正整数。' };
  }
  const content = readText(body['contentMarkdown'], 1, 20000);
  if (!content.ok) {
    return { ok: false, error: 'contentMarkdown 必须是 1 到 20000 个字符。' };
  }
  let changeReason: string | undefined;
  if (body['changeReason'] !== undefined) {
    const parsed = readText(body['changeReason'], 0, 200);
    if (!parsed.ok) {
      return { ok: false, error: 'changeReason 不能超过 200 个字符。' };
    }
    changeReason = parsed.value;
  }
  return {
    ok: true,
    value: {
      version,
      contentMarkdown: content.value,
      ...(changeReason === undefined ? {} : { changeReason }),
    },
  };
}

export function parseInboxItemBody(body: unknown): ValidationResult<InboxItemDraft> {
  if (!isRecord(body)) {
    return { ok: false, error: '请求体必须是对象。' };
  }
  const inputType = readEnum(body['inputType'], ['TEXT', 'LINK'] as const);
  if (inputType === null || inputType === undefined) {
    return { ok: false, error: 'inputType 必须是 TEXT 或 LINK（FILE 需走 Vault 上传接口）。' };
  }
  const textContent = readText(body['textContent'], 1, 10000);
  if (!textContent.ok) {
    return { ok: false, error: 'textContent 必须是 1 到 10000 个字符。' };
  }
  let sourceId: string | undefined;
  if (body['sourceId'] !== undefined) {
    const parsed = readText(body['sourceId'], 1, 200);
    if (!parsed.ok) {
      return { ok: false, error: 'sourceId 不能超过 200 个字符。' };
    }
    sourceId = parsed.value;
  }
  return {
    ok: true,
    value: {
      inputType,
      textContent: textContent.value,
      ...(sourceId === undefined ? {} : { sourceId }),
    },
  };
}

export function parseInboxItemReviewBody(body: unknown): ValidationResult<InboxItemReviewDraft> {
  if (!isRecord(body)) {
    return { ok: false, error: '请求体必须是对象。' };
  }
  const decision = readEnum(body['decision'], ['ACCEPT', 'REJECT'] as const);
  if (decision === null || decision === undefined) {
    return { ok: false, error: 'decision 必须是 ACCEPT 或 REJECT。' };
  }
  const draft: InboxItemReviewDraft = { decision };
  if (decision === 'ACCEPT') {
    if (body['title'] !== undefined) {
      const title = readText(body['title'], 1, 200);
      if (!title.ok) {
        return { ok: false, error: 'title 必须是 1 到 200 个字符。' };
      }
      draft.title = title.value;
    }
    if (body['body'] !== undefined) {
      const content = readText(body['body'], 1, 20000);
      if (!content.ok) {
        return { ok: false, error: 'body 必须是 1 到 20000 个字符。' };
      }
      draft.body = content.value;
    }
    if (body['date'] !== undefined) {
      const date = readText(body['date'], 1, 200);
      if (!date.ok) {
        return { ok: false, error: 'date 不能超过 200 个字符。' };
      }
      draft.date = date.value;
    }
    const sensitivity = readSensitivity(body['sensitivity']);
    if (sensitivity === null) {
      return { ok: false, error: 'sensitivity 必须是 1、2 或 3。' };
    }
    if (sensitivity !== undefined) {
      draft.sensitivity = sensitivity;
    }
  }
  return { ok: true, value: draft };
}
