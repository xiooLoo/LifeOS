import type {
  ApiError as ApiErrorContract,
  AuditEvent,
  AuthSessionPayload,
  DashboardSummary,
  DocumentSummary,
  EntrySummary,
  ExportBundle,
  InboxItemRecord,
  InboxItemReviewResult,
  LifeEventTime,
  PagedResult,
  SearchResult,
  WorkspaceSummary,
} from '../../../packages/contracts/src/index.ts';

const API_BASE = '/api/v1';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId: string;
  readonly details: Record<string, unknown> | undefined;

  constructor(status: number, error: ApiErrorContract) {
    super(error.message);
    this.name = 'ApiError';
    this.status = status;
    this.code = error.code;
    this.requestId = error.requestId;
    this.details = error.details;
  }
}

type ApiSuccessBody<T> = {
  data: T;
  meta: { requestId: string; createdAt: string };
};

let activeCsrf = '';
let activeWorkspaceId = '';

export function setApiSession(csrf: string, workspaceId: string): void {
  activeCsrf = csrf;
  activeWorkspaceId = workspaceId;
}

type RequestOptions = {
  body?: unknown;
  csrf?: string;
  workspaceId?: string;
  idempotencyKey?: string;
};

async function request<T>(
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  const headers: Record<string, string> = { accept: 'application/json' };
  if (options.body !== undefined) {
    headers['content-type'] = 'application/json';
  }
  if (method !== 'GET') {
    headers['x-csrf-token'] = options.csrf ?? activeCsrf;
  }
  const workspaceId = options.workspaceId ?? activeWorkspaceId;
  if (workspaceId !== '') {
    headers['x-lifeos-workspace-id'] = workspaceId;
  }
  if (options.idempotencyKey !== undefined) {
    headers['idempotency-key'] = options.idempotencyKey;
  }

  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method,
      credentials: 'include',
      headers,
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
  } catch {
    throw new ApiError(0, {
      code: 'NETWORK_ERROR',
      message: '无法连接本地 API 服务，请确认服务已启动。',
      requestId: 'client',
    });
  }

  if (response.status === 204) {
    return undefined as T;
  }
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.includes('application/json')) {
    if (!response.ok) {
      throw new ApiError(response.status, {
        code: 'HTTP_ERROR',
        message: '请求未能完成。',
        requestId: 'client',
      });
    }
    return (await response.blob()) as T;
  }
  const payload: unknown = await response.json();
  if (!response.ok) {
    const errorPayload =
      typeof payload === 'object' && payload !== null && 'error' in payload
        ? (payload as { error: ApiErrorContract }).error
        : { code: 'HTTP_ERROR', message: '请求未能完成。', requestId: 'client' };
    throw new ApiError(response.status, errorPayload);
  }
  return (payload as ApiSuccessBody<T>).data;
}

function parseFilename(disposition: string | null, fallback: string): string {
  if (disposition !== null) {
    const utf8 = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
    if (utf8?.[1] !== undefined) {
      try {
        return decodeURIComponent(utf8[1]);
      } catch {
        // Ignore malformed header and fall back.
      }
    }
    const plain = /filename="([^"]+)"/i.exec(disposition);
    if (plain?.[1] !== undefined) {
      return plain[1];
    }
  }
  return fallback;
}

export async function login(loginName: string, password: string): Promise<AuthSessionPayload> {
  return request<AuthSessionPayload>('POST', '/auth/login', {
    body: { loginName, password },
    csrf: '',
  });
}

export async function fetchMe(): Promise<AuthSessionPayload> {
  return request<AuthSessionPayload>('GET', '/me');
}

export async function fetchWorkspaces(): Promise<WorkspaceSummary[]> {
  return request<WorkspaceSummary[]>('GET', '/workspaces');
}

export async function logout(csrf: string): Promise<void> {
  await request<void>('POST', '/auth/logout', { csrf });
}

export async function fetchDashboard(): Promise<DashboardSummary> {
  return request<DashboardSummary>('GET', '/dashboard');
}

export type EntryListFilter = {
  status?: 'INBOX' | 'ARCHIVED';
  q?: string;
  limit?: number;
  cursor?: string;
};

export async function fetchEntries(
  filter: EntryListFilter = {},
): Promise<PagedResult<EntrySummary>> {
  const params = new URLSearchParams();
  if (filter.status !== undefined) {
    params.set('status', filter.status);
  }
  if (filter.q !== undefined && filter.q !== '') {
    params.set('q', filter.q);
  }
  if (filter.limit !== undefined) {
    params.set('limit', String(filter.limit));
  }
  if (filter.cursor !== undefined && filter.cursor !== '') {
    params.set('cursor', filter.cursor);
  }
  const suffix = params.toString() === '' ? '' : `?${params.toString()}`;
  return request<PagedResult<EntrySummary>>('GET', `/entries${suffix}`);
}

export type EntryPayload = {
  title: string;
  body?: string;
  date?: string | LifeEventTime;
  sensitivity?: 1 | 2 | 3;
};

export async function createEntry(
  payload: EntryPayload,
  idempotencyKey?: string,
): Promise<EntrySummary> {
  return request<EntrySummary>('POST', '/entries', {
    body: payload,
    ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
  });
}

export async function updateEntry(
  entryId: string,
  payload: EntryPayload & { version: number },
): Promise<EntrySummary> {
  return request<EntrySummary>('PATCH', `/entries/${encodeURIComponent(entryId)}`, {
    body: payload,
  });
}

export async function archiveEntry(entryId: string, version: number): Promise<EntrySummary> {
  return request<EntrySummary>('POST', `/entries/${encodeURIComponent(entryId)}/archive`, {
    body: { version },
  });
}

export async function deleteEntry(entryId: string, version: number): Promise<void> {
  await request<{ deleted: true }>(
    'DELETE',
    `/entries/${encodeURIComponent(entryId)}?version=${version}`,
  );
}

export type PageQuery = { limit?: number; cursor?: string };

function pageSuffix(query: PageQuery): string {
  const params = new URLSearchParams();
  if (query.limit !== undefined) {
    params.set('limit', String(query.limit));
  }
  if (query.cursor !== undefined && query.cursor !== '') {
    params.set('cursor', query.cursor);
  }
  const text = params.toString();
  return text === '' ? '' : `&${text}`;
}

export async function fetchSearch(q: string, query: PageQuery = {}): Promise<SearchResult> {
  return request<SearchResult>('GET', `/search?q=${encodeURIComponent(q)}${pageSuffix(query)}`);
}

export async function fetchDocuments(query: PageQuery = {}): Promise<PagedResult<DocumentSummary>> {
  const params = new URLSearchParams();
  if (query.limit !== undefined) {
    params.set('limit', String(query.limit));
  }
  if (query.cursor !== undefined && query.cursor !== '') {
    params.set('cursor', query.cursor);
  }
  const suffix = params.toString() === '' ? '' : `?${params.toString()}`;
  return request<PagedResult<DocumentSummary>>('GET', `/documents${suffix}`);
}

export async function uploadDocument(payload: {
  title: string;
  filename: string;
  contentBase64: string;
  sensitivity: 1 | 2 | 3;
}): Promise<DocumentSummary> {
  return request<DocumentSummary>('POST', '/documents', { body: payload });
}

export async function downloadDocument(
  document: DocumentSummary,
): Promise<{ blob: Blob; filename: string }> {
  const headers: Record<string, string> = {};
  if (activeWorkspaceId !== '') {
    headers['x-lifeos-workspace-id'] = activeWorkspaceId;
  }
  const response = await fetch(
    `${API_BASE}/documents/${encodeURIComponent(document.id)}/download`,
    {
      method: 'GET',
      credentials: 'include',
      headers,
    },
  );
  if (!response.ok) {
    let error: ApiErrorContract = {
      code: 'DOWNLOAD_FAILED',
      message: '下载失败。',
      requestId: 'client',
    };
    try {
      const payload = (await response.json()) as { error?: ApiErrorContract };
      if (payload.error !== undefined) {
        error = payload.error;
      }
    } catch {
      // Keep generic error.
    }
    throw new ApiError(response.status, error);
  }
  return {
    blob: await response.blob(),
    filename: parseFilename(response.headers.get('content-disposition'), document.filename),
  };
}

export async function fetchAudit(limit = 50): Promise<AuditEvent[]> {
  return request<AuditEvent[]>('GET', `/audit?limit=${limit}`);
}

export async function exportWorkspace(options: {
  includeOriginals: boolean;
}): Promise<ExportBundle> {
  return request<ExportBundle>('POST', '/export', {
    body: { includeOriginals: options.includeOriginals, confirmed: true },
  });
}

export async function fetchInboxItems(limit = 100): Promise<InboxItemRecord[]> {
  return request<InboxItemRecord[]>('GET', `/inbox-items?limit=${limit}`);
}

export async function reviewInboxItem(
  itemId: string,
  payload: {
    decision: 'ACCEPT' | 'REJECT';
    title?: string;
    body?: string;
    date?: string;
    sensitivity?: 1 | 2 | 3;
  },
): Promise<InboxItemReviewResult> {
  return request<InboxItemReviewResult>(
    'POST',
    `/inbox-items/${encodeURIComponent(itemId)}/review`,
    { body: payload },
  );
}
