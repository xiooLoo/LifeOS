import type { EntrySummary, LifeEventTime } from '../../../packages/contracts/src/index.ts';

/**
 * Pure UI behaviour helpers (WB-R1), covered by tests/unit/frontend-behavior.test.ts.
 *
 * Views use these helpers so request ordering, workspace switching, idempotent
 * retries, time-precision preservation and logout failure handling are
 * deterministic and testable without a browser.
 */

export type RequestTicket = {
  readonly seq: number;
  readonly workspaceId: string;
};

export type RequestGate = {
  /** Registers a new in-flight request for `workspaceId` and invalidates older ones. */
  begin(workspaceId: string): RequestTicket;
  /** True only for the latest ticket AND when the workspace is still active. */
  isCurrent(ticket: RequestTicket, activeWorkspaceId: string): boolean;
  /** Invalidates every outstanding ticket (e.g. on workspace switch). */
  invalidate(): void;
};

export function createRequestGate(): RequestGate {
  let seq = 0;
  return {
    begin(workspaceId: string): RequestTicket {
      seq += 1;
      return { seq, workspaceId };
    },
    isCurrent(ticket: RequestTicket, activeWorkspaceId: string): boolean {
      return ticket.seq === seq && ticket.workspaceId === activeWorkspaceId;
    },
    invalidate(): void {
      seq += 1;
    },
  };
}

export type IdempotencyScope = {
  /**
   * Returns the key bound to `signature`. Repeating the same intent (e.g. a
   * retry after a lost response) reuses the same key; changing the draft
   * produces a fresh key.
   */
  keyFor(signature: string): string;
  /** Clears the key after the request outcome is known (success / conflict). */
  settle(): void;
  reset(): void;
};

export function createIdempotencyScope(generateKey: () => string): IdempotencyScope {
  let current: { signature: string; key: string } | null = null;
  return {
    keyFor(signature: string): string {
      if (current !== null && current.signature === signature) {
        return current.key;
      }
      const key = generateKey();
      current = { signature, key };
      return key;
    },
    settle(): void {
      current = null;
    },
    reset(): void {
      current = null;
    },
  };
}

export function entryDateForInput(time: LifeEventTime): string | LifeEventTime {
  switch (time.precision) {
    case 'YEAR':
      return time.startDate.slice(0, 4);
    case 'MONTH':
      return time.startDate.slice(0, 7);
    case 'DAY':
      return time.startDate;
    case 'UNKNOWN':
      return '';
    case 'INSTANT':
    case 'INTERVAL':
      // Preserve the structured value verbatim; the form input cannot express
      // these precisions, so the edit dialog must not collapse them to UNKNOWN.
      return time;
  }
}

export function entryDateToPayload(
  value: string | LifeEventTime,
): string | LifeEventTime | undefined {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed === '' ? undefined : trimmed;
  }
  return value;
}

/**
 * Edit state for an entry's time. Distinguishes three outcomes:
 * - untouched: the user only changed title/body/sensitivity -> send the full
 *   original LifeEventTime object verbatim (preserves precision AND rawText);
 * - modified: the user changed the date text -> send the new calendar string;
 * - cleared: the user explicitly emptied the date or converted a structured
 *   value to blank -> send no date (becomes UNKNOWN without rawText).
 */
export type EntryTimeDraft = {
  readonly original: LifeEventTime;
  readonly text: string;
  readonly structured: LifeEventTime | null;
  readonly touched: boolean;
  readonly cleared: boolean;
};

export function createEntryTimeDraft(time: LifeEventTime): EntryTimeDraft {
  const input = entryDateForInput(time);
  if (typeof input === 'string') {
    return {
      original: time,
      text: input,
      structured: null,
      touched: false,
      cleared: false,
    };
  }
  return {
    original: time,
    text: '',
    structured: input,
    touched: false,
    cleared: false,
  };
}

export function updateEntryTimeText(draft: EntryTimeDraft, text: string): EntryTimeDraft {
  if (draft.structured !== null) {
    return draft;
  }
  return {
    ...draft,
    text,
    touched: true,
    cleared: text.trim() === '',
  };
}

export function clearEntryTimeStructured(draft: EntryTimeDraft): EntryTimeDraft {
  return {
    ...draft,
    text: '',
    structured: null,
    touched: true,
    cleared: true,
  };
}

export function entryTimeDraftToPayload(draft: EntryTimeDraft): string | LifeEventTime | undefined {
  if (draft.structured !== null) {
    return draft.structured;
  }
  if (!draft.touched) {
    return draft.original;
  }
  if (draft.cleared) {
    return undefined;
  }
  const trimmed = draft.text.trim();
  return trimmed === '' ? undefined : trimmed;
}

export type EntryEditForm = {
  title: string;
  body: string;
  date?: string | LifeEventTime;
  /** Preferred form state; when present it takes precedence over `date`. */
  timeDraft?: EntryTimeDraft;
  sensitivity: 1 | 2 | 3;
};

export type EntryEditPayload = {
  version: number;
  title: string;
  body: string;
  date?: string | LifeEventTime;
  sensitivity: 1 | 2 | 3;
};

/** Builds the PATCH payload; untouched date values keep their exact precision. */
export function buildEntryEditPayload(
  editing: EntrySummary,
  form: EntryEditForm,
): EntryEditPayload {
  const date =
    form.timeDraft !== undefined
      ? entryTimeDraftToPayload(form.timeDraft)
      : entryDateToPayload(form.date ?? '');
  return {
    version: editing.version,
    title: form.title.trim(),
    body: form.body,
    ...(date === undefined ? {} : { date }),
    sensitivity: form.sensitivity,
  };
}

/** Lowering the sensitivity level requires explicit confirmation. */
export function needsSensitivityConfirm(current: number, next: number): boolean {
  return next < current;
}

export type LogoutDecision = {
  /** Whether the local session state may be cleared. */
  cleared: boolean;
  message: string;
};

/**
 * A failed logout must never claim the server session was revoked. Only an
 * already-invalid session (401) is safe to clear locally; network/server
 * failures keep the local session so the user can retry.
 */
export function decideLogoutFailure(status: number): LogoutDecision {
  if (status === 401) {
    return { cleared: true, message: '会话已失效，已清除本地登录状态。' };
  }
  return {
    cleared: false,
    message: '退出失败：未能确认服务端会话已撤销，请检查服务状态后重试。',
  };
}

export type ExportOrigin = {
  readonly workspaceId: string;
  readonly sessionKey: string;
};

export type ExportTicket = {
  readonly seq: number;
  readonly workspaceId: string;
  readonly sessionKey: string;
};

export type ExportGate = {
  /** Starts an export request bound to the current session and workspace. */
  begin(origin: ExportOrigin): ExportTicket;
  /** True only for the newest export ticket in the same session and workspace. */
  isCurrent(ticket: ExportTicket, origin: ExportOrigin): boolean;
  /** Invalidates outstanding exports (workspace switch, logout, unmount). */
  invalidate(): void;
};

/**
 * Session key that changes whenever the authenticated session changes (new
 * login or logout) or the workspace switch rotates the API context. Used to
 * bind in-flight export responses so a late response cannot download or
 * notify under another workspace/session.
 */
export function exportSessionKey(
  session: { csrfToken: string; principal: { id: string } } | null,
): string {
  return session === null ? '' : `${session.principal.id}:${session.csrfToken}`;
}

export function createExportGate(): ExportGate {
  let seq = 0;
  return {
    begin(origin: ExportOrigin): ExportTicket {
      seq += 1;
      return { seq, workspaceId: origin.workspaceId, sessionKey: origin.sessionKey };
    },
    isCurrent(ticket: ExportTicket, origin: ExportOrigin): boolean {
      return (
        ticket.seq === seq &&
        ticket.workspaceId === origin.workspaceId &&
        ticket.sessionKey === origin.sessionKey &&
        origin.sessionKey !== ''
      );
    },
    invalidate(): void {
      seq += 1;
    },
  };
}

/**
 * Final check before an export response may create a Blob, trigger a download
 * or show a success/failure notice. Late responses whose session, workspace or
 * request sequence changed are ignored.
 */
export function exportOutcomeApplies(
  gate: ExportGate,
  ticket: ExportTicket,
  origin: ExportOrigin,
): boolean {
  return gate.isCurrent(ticket, origin);
}
