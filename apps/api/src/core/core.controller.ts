import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type {
  ApiSuccess,
  AuditEvent,
  DashboardSummary,
  DocumentSummary,
  EntryStatus,
  EntrySummary,
  ExportBundle,
  PagedResult,
  SearchResult,
} from '@lifeos/contracts';
import type { TimelineCursor, UpdatedCursor } from '@lifeos/database/core-repository';
import { ApiException, apiSuccess, createRequestId } from '../common/api-response.js';
import { getCoreContext } from './core.context.js';
import {
  CoreConflictError,
  CoreDocumentError,
  CoreExportError,
  CoreForbiddenError,
  CoreIdempotencyError,
  CoreNotFoundError,
  CoreService,
  CoreValidationError,
} from './core.service.js';
import {
  parseSearchCursor,
  parseTimelineCursor,
  parseUpdatedCursor,
  type SearchCursor,
} from './cursor.js';
import { SessionGuard } from './session.guard.js';
import {
  parseArchiveBody,
  parseCreateEntryBody,
  parseDocumentBody,
  parseExportBody,
  parseIdempotencyKey,
  parseLimit,
  parsePositiveInt,
  parseUpdateEntryBody,
} from './validation.js';

type RequestLike = { headers: Record<string, string | string[] | undefined> };
type ReplyLike = {
  header(name: string, value: string): ReplyLike;
  send(payload: unknown): unknown;
};

function queryString(query: Record<string, unknown>, key: string): string | undefined {
  const value = query[key];
  return typeof value === 'string' ? value : undefined;
}

function rethrowCore(error: unknown, requestId: string): never {
  if (error instanceof CoreNotFoundError) {
    throw new ApiException(404, 'NOT_FOUND', error.message, requestId);
  }
  if (error instanceof CoreForbiddenError) {
    throw new ApiException(403, 'FORBIDDEN', error.message, requestId);
  }
  if (error instanceof CoreConflictError) {
    throw new ApiException(409, 'VERSION_CONFLICT', error.message, requestId);
  }
  if (error instanceof CoreIdempotencyError) {
    throw new ApiException(409, 'IDEMPOTENCY_CONFLICT', error.message, requestId);
  }
  if (error instanceof CoreValidationError) {
    throw new ApiException(400, 'INVALID_CURSOR', error.message, requestId);
  }
  if (error instanceof CoreExportError) {
    throw new ApiException(500, 'EXPORT_FAILED', error.message, requestId);
  }
  if (error instanceof CoreDocumentError) {
    throw new ApiException(400, 'INVALID_DOCUMENT', error.message, requestId);
  }
  throw error;
}

const STATUS_FILTERS: readonly EntryStatus[] = ['INBOX', 'ARCHIVED'];

@Controller()
@UseGuards(SessionGuard)
export class CoreController {
  constructor(@Inject(CoreService) private readonly core: CoreService) {}

  private async withErrors<T>(requestId: string, fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      rethrowCore(error, requestId);
    }
  }

  // ---- Dashboard -----------------------------------------------------------

  @Get('dashboard')
  async dashboard(@Req() request: RequestLike): Promise<ApiSuccess<DashboardSummary>> {
    const requestId = createRequestId();
    const ctx = getCoreContext(request);
    return this.withErrors(requestId, async () =>
      apiSuccess(await this.core.dashboard(ctx), requestId),
    );
  }

  // ---- Entries -------------------------------------------------------------

  @Get('entries')
  async listEntries(
    @Req() request: RequestLike,
    @Query() query: Record<string, unknown>,
  ): Promise<ApiSuccess<PagedResult<EntrySummary>>> {
    const requestId = createRequestId();
    const ctx = getCoreContext(request);
    const rawStatus = queryString(query, 'status');
    let status: EntryStatus | undefined;
    if (rawStatus !== undefined && rawStatus !== '' && rawStatus !== 'ALL') {
      const matched = STATUS_FILTERS.find((value) => value === rawStatus);
      if (matched === undefined) {
        throw new ApiException(400, 'INVALID_REQUEST', 'status 参数不合法。', requestId);
      }
      status = matched;
    }
    const limit = parseLimit(query['limit']);
    if (!limit.ok) {
      throw new ApiException(400, 'INVALID_REQUEST', limit.error, requestId);
    }
    // Archived entries are the life timeline and paginate by event time.
    const timeline = status === 'ARCHIVED';
    const rawCursor = queryString(query, 'cursor');
    let cursor: UpdatedCursor | TimelineCursor | undefined;
    if (rawCursor !== undefined && rawCursor !== '') {
      const parsed = timeline
        ? parseTimelineCursor(rawCursor)
        : parseUpdatedCursor('entries', rawCursor);
      if (parsed === null) {
        throw new ApiException(400, 'INVALID_CURSOR', '游标不合法或已过期。', requestId);
      }
      cursor = parsed;
    }
    const q = queryString(query, 'q');
    return this.withErrors(requestId, async () =>
      apiSuccess(
        await this.core.listEntries(ctx, {
          ...(status === undefined ? {} : { status }),
          ...(q === undefined ? {} : { query: q }),
          limit: limit.value,
          ...(cursor === undefined ? {} : { cursor }),
        }),
        requestId,
      ),
    );
  }

  @Post('entries')
  @HttpCode(200)
  async createEntry(
    @Req() request: RequestLike,
    @Body() body: unknown,
    @Headers('idempotency-key') idempotencyHeader: string | undefined,
  ): Promise<ApiSuccess<EntrySummary>> {
    const requestId = createRequestId();
    const ctx = getCoreContext(request);
    const parsed = parseCreateEntryBody(body);
    if (!parsed.ok) {
      throw new ApiException(400, 'INVALID_REQUEST', parsed.error, requestId);
    }
    const idempotencyKey = parseIdempotencyKey(idempotencyHeader);
    if (idempotencyKey === 'INVALID') {
      throw new ApiException(400, 'INVALID_REQUEST', 'Idempotency-Key 不合法。', requestId);
    }
    return this.withErrors(requestId, async () =>
      apiSuccess(await this.core.createEntry(ctx, parsed.value, idempotencyKey), requestId),
    );
  }

  @Get('entries/:id')
  async getEntry(
    @Req() request: RequestLike,
    @Param('id') entryId: string,
  ): Promise<ApiSuccess<EntrySummary>> {
    const requestId = createRequestId();
    const ctx = getCoreContext(request);
    return this.withErrors(requestId, async () =>
      apiSuccess(await this.core.getEntry(ctx, entryId), requestId),
    );
  }

  @Patch('entries/:id')
  async updateEntry(
    @Req() request: RequestLike,
    @Param('id') entryId: string,
    @Body() body: unknown,
  ): Promise<ApiSuccess<EntrySummary>> {
    const requestId = createRequestId();
    const ctx = getCoreContext(request);
    const parsed = parseUpdateEntryBody(body);
    if (!parsed.ok) {
      throw new ApiException(400, 'INVALID_REQUEST', parsed.error, requestId);
    }
    return this.withErrors(requestId, async () =>
      apiSuccess(await this.core.updateEntry(ctx, entryId, parsed.value), requestId),
    );
  }

  @Post('entries/:id/archive')
  @HttpCode(200)
  async archiveEntry(
    @Req() request: RequestLike,
    @Param('id') entryId: string,
    @Body() body: unknown,
  ): Promise<ApiSuccess<EntrySummary>> {
    const requestId = createRequestId();
    const ctx = getCoreContext(request);
    const parsed = parseArchiveBody(body);
    if (!parsed.ok) {
      throw new ApiException(400, 'INVALID_REQUEST', parsed.error, requestId);
    }
    return this.withErrors(requestId, async () =>
      apiSuccess(await this.core.archiveEntry(ctx, entryId, parsed.value), requestId),
    );
  }

  @Delete('entries/:id')
  async deleteEntry(
    @Req() request: RequestLike,
    @Param('id') entryId: string,
    @Query() query: Record<string, unknown>,
  ): Promise<ApiSuccess<{ deleted: true }>> {
    const requestId = createRequestId();
    const ctx = getCoreContext(request);
    const version = parsePositiveInt(query['version']);
    if (version === null) {
      throw new ApiException(400, 'INVALID_REQUEST', 'version 必须是正整数。', requestId);
    }
    return this.withErrors(requestId, async () => {
      await this.core.deleteEntry(ctx, entryId, version);
      return apiSuccess({ deleted: true }, requestId);
    });
  }

  // ---- Search --------------------------------------------------------------

  @Get('search')
  async search(
    @Req() request: RequestLike,
    @Query() query: Record<string, unknown>,
  ): Promise<ApiSuccess<SearchResult>> {
    const requestId = createRequestId();
    const ctx = getCoreContext(request);
    const q = queryString(query, 'q') ?? '';
    if (q.length > 200) {
      throw new ApiException(400, 'INVALID_REQUEST', '搜索关键词过长。', requestId);
    }
    const limit = parseLimit(query['limit']);
    if (!limit.ok) {
      throw new ApiException(400, 'INVALID_REQUEST', limit.error, requestId);
    }
    const rawCursor = queryString(query, 'cursor');
    let cursor: SearchCursor | undefined;
    if (rawCursor !== undefined && rawCursor !== '') {
      const parsed = parseSearchCursor(rawCursor);
      if (parsed === null) {
        throw new ApiException(400, 'INVALID_CURSOR', '游标不合法或已过期。', requestId);
      }
      cursor = parsed;
    }
    return this.withErrors(requestId, async () =>
      apiSuccess(
        await this.core.search(ctx, q, {
          limit: limit.value,
          ...(cursor === undefined ? {} : { cursor }),
        }),
        requestId,
      ),
    );
  }

  // ---- Documents -----------------------------------------------------------

  @Get('documents')
  async listDocuments(
    @Req() request: RequestLike,
    @Query() query: Record<string, unknown>,
  ): Promise<ApiSuccess<PagedResult<DocumentSummary>>> {
    const requestId = createRequestId();
    const ctx = getCoreContext(request);
    const limit = parseLimit(query['limit']);
    if (!limit.ok) {
      throw new ApiException(400, 'INVALID_REQUEST', limit.error, requestId);
    }
    const rawCursor = queryString(query, 'cursor');
    let cursor: UpdatedCursor | undefined;
    if (rawCursor !== undefined && rawCursor !== '') {
      const parsed = parseUpdatedCursor('documents', rawCursor);
      if (parsed === null) {
        throw new ApiException(400, 'INVALID_CURSOR', '游标不合法或已过期。', requestId);
      }
      cursor = parsed;
    }
    return this.withErrors(requestId, async () =>
      apiSuccess(
        await this.core.listDocuments(ctx, {
          limit: limit.value,
          ...(cursor === undefined ? {} : { cursor }),
        }),
        requestId,
      ),
    );
  }

  @Post('documents')
  @HttpCode(201)
  async createDocument(
    @Req() request: RequestLike,
    @Body() body: unknown,
  ): Promise<ApiSuccess<DocumentSummary>> {
    const requestId = createRequestId();
    const ctx = getCoreContext(request);
    const parsed = parseDocumentBody(body, this.core.getMaxUploadBytes());
    if (!parsed.ok) {
      throw new ApiException(400, 'INVALID_REQUEST', parsed.error, requestId);
    }
    return this.withErrors(requestId, async () =>
      apiSuccess(await this.core.createDocument(ctx, parsed.value), requestId),
    );
  }

  @Get('documents/:id/download')
  async downloadDocument(
    @Req() request: RequestLike,
    @Param('id') documentId: string,
    @Res() reply: ReplyLike,
  ): Promise<void> {
    const requestId = createRequestId();
    const ctx = getCoreContext(request);
    const downloaded = await this.withErrors(requestId, () =>
      this.core.downloadDocument(ctx, documentId),
    );
    reply
      .header('content-type', downloaded.mimeType)
      .header('content-length', String(downloaded.content.length))
      .header('x-content-type-options', 'nosniff')
      .header('cache-control', 'no-store')
      .header(
        'content-disposition',
        `attachment; filename="lifeos-document"; filename*=UTF-8''${encodeURIComponent(downloaded.filename)}`,
      )
      .send(downloaded.content);
  }

  // ---- Audit & export ------------------------------------------------------

  @Get('audit')
  async listAudit(
    @Req() request: RequestLike,
    @Query() query: Record<string, unknown>,
  ): Promise<ApiSuccess<AuditEvent[]>> {
    const requestId = createRequestId();
    const ctx = getCoreContext(request);
    const rawLimit = query['limit'];
    let limit = 50;
    if (rawLimit !== undefined) {
      const parsed = parsePositiveInt(rawLimit);
      if (parsed === null) {
        throw new ApiException(400, 'INVALID_REQUEST', 'limit 必须是正整数。', requestId);
      }
      limit = Math.min(parsed, 200);
    }
    return this.withErrors(requestId, async () =>
      apiSuccess(await this.core.listAuditEvents(ctx, limit), requestId),
    );
  }

  /**
   * Export is a state-changing, audited action: POST with an explicit
   * confirmation flag. `includeOriginals` selects metadata-only versus
   * metadata + original files (each verified against its stored SHA-256).
   */
  @Post('export')
  @HttpCode(200)
  async exportWorkspace(
    @Req() request: RequestLike,
    @Body() body: unknown,
  ): Promise<ApiSuccess<ExportBundle>> {
    const requestId = createRequestId();
    const ctx = getCoreContext(request);
    const parsed = parseExportBody(body);
    if (!parsed.ok) {
      throw new ApiException(400, 'INVALID_REQUEST', parsed.error, requestId);
    }
    return this.withErrors(requestId, async () =>
      apiSuccess(await this.core.exportWorkspace(ctx, parsed.value), requestId),
    );
  }
}
