import { describe, expect, it } from 'vitest';
import type { EntrySummary, LifeEventTime } from '../../packages/contracts/src/index.ts';
import {
  buildEntryEditPayload,
  clearEntryTimeStructured,
  createEntryTimeDraft,
  createExportGate,
  createIdempotencyScope,
  createRequestGate,
  decideLogoutFailure,
  entryDateForInput,
  entryDateToPayload,
  exportOutcomeApplies,
  exportSessionKey,
  needsSensitivityConfirm,
  updateEntryTimeText,
} from '../../apps/web/src/behavior.ts';
import { almanacFor, chineseDate, chineseNumber } from '../../apps/web/src/almanac.ts';
import { parseUpdateEntryBody } from '../../apps/api/src/core/validation.ts';

function makeEntry(overrides: Partial<EntrySummary> = {}): EntrySummary {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    workspaceId: '00000000-0000-4000-8000-0000000000ff',
    title: '原始标题',
    body: '原始正文',
    time: {
      precision: 'YEAR',
      startDate: '2018-01-01',
      endDateExclusive: '2019-01-01',
    },
    status: 'INBOX',
    archivedAt: null,
    sensitivity: 2,
    version: 1,
    createdAt: '2026-03-21T00:00:00.000Z',
    updatedAt: '2026-03-21T00:00:00.000Z',
    ...overrides,
  };
}

describe('request gate (stale response protection)', () => {
  it('accepts only the latest request regardless of response order', () => {
    const gate = createRequestGate();
    const first = gate.begin('ws-1');
    const second = gate.begin('ws-1');

    // Later request resolves first: first must already be stale.
    expect(gate.isCurrent(second, 'ws-1')).toBe(true);
    expect(gate.isCurrent(first, 'ws-1')).toBe(false);

    // First request resolving after the second must still be rejected.
    const third = gate.begin('ws-1');
    const fourth = gate.begin('ws-1');
    expect(gate.isCurrent(third, 'ws-1')).toBe(false);
    expect(gate.isCurrent(fourth, 'ws-1')).toBe(true);
  });

  it('rejects tickets from a previous workspace even when no new request started', () => {
    const gate = createRequestGate();
    const ticket = gate.begin('ws-1');
    expect(gate.isCurrent(ticket, 'ws-2')).toBe(false);
    expect(gate.isCurrent(ticket, 'ws-1')).toBe(true);
  });

  it('invalidates all outstanding requests on workspace switch until a new one begins', () => {
    const gate = createRequestGate();
    const oldTicket = gate.begin('ws-1');
    gate.invalidate();
    expect(gate.isCurrent(oldTicket, 'ws-1')).toBe(false);
    expect(gate.isCurrent(oldTicket, 'ws-2')).toBe(false);

    const nextWorkspaceTicket = gate.begin('ws-2');
    expect(gate.isCurrent(nextWorkspaceTicket, 'ws-2')).toBe(true);
    expect(gate.isCurrent(oldTicket, 'ws-2')).toBe(false);
  });
});

describe('idempotency scope (lost-response retry)', () => {
  it('reuses the same key for the same intent and produces a new key for changed drafts', () => {
    let counter = 0;
    const scope = createIdempotencyScope(() => `key-${(counter += 1)}`);
    const firstSignature = JSON.stringify(['标题', '正文', '', 2]);

    const firstKey = scope.keyFor(firstSignature);
    // Simulated lost response: the draft is unchanged, so the retry must reuse the key.
    const retryKey = scope.keyFor(firstSignature);
    expect(retryKey).toBe(firstKey);

    const editedKey = scope.keyFor(JSON.stringify(['标题', '正文', '', 3]));
    expect(editedKey).not.toBe(firstKey);
  });

  it('never creates a second record when the first accepted request loses its response', () => {
    let counter = 0;
    const scope = createIdempotencyScope(() => `key-${(counter += 1)}`);
    const records = new Map<string, { id: string; signature: string }>();

    const submit = (signature: string, loseResponse: boolean): string => {
      const key = scope.keyFor(signature);
      let record = records.get(key);
      if (record === undefined) {
        record = { id: `entry-${records.size + 1}`, signature };
        records.set(key, record);
      }
      if (loseResponse) {
        throw new Error('network response lost');
      }
      scope.settle();
      return record.id;
    };

    const signature = JSON.stringify(['重试不重复', '正文', '2026-03-21', 2]);
    const sentKeys: string[] = [];
    const attempt = (lose: boolean): string | Error => {
      try {
        const keyBefore = scope.keyFor(signature);
        sentKeys.push(keyBefore);
        return submit(signature, lose);
      } catch (error) {
        return error instanceof Error ? error : new Error('unexpected');
      }
    };

    expect(attempt(true)).toBeInstanceOf(Error);
    const retried = attempt(false);
    expect(typeof retried).toBe('string');
    expect(sentKeys).toHaveLength(2);
    expect(sentKeys[0]).toBe(sentKeys[1]);
    expect(records.size).toBe(1);
    expect(records.get(sentKeys[0] ?? '')?.id).toBe(retried);

    // After success, a new identical draft is a new intent and gets a fresh key.
    const nextKey = scope.keyFor(signature);
    expect(nextKey).not.toBe(sentKeys[0]);
  });

  it('resets the key after a 409 conflict so the next attempt has a fresh intent key', () => {
    let counter = 0;
    const scope = createIdempotencyScope(() => `key-${(counter += 1)}`);
    const first = scope.keyFor('same-signature');
    scope.reset();
    const afterConflict = scope.keyFor('same-signature');
    expect(afterConflict).not.toBe(first);
  });
});

describe('event time precision preservation', () => {
  const instant: LifeEventTime = {
    precision: 'INSTANT',
    occurredAt: '2026-03-21T08:30:00.123Z',
    timezone: 'Asia/Shanghai',
  };
  const interval: LifeEventTime = {
    precision: 'INTERVAL',
    rawText: '那年冬天',
    startDate: '2021-12-01',
    endDateExclusive: '2022-03-01',
  };

  it('maps YEAR/MONTH/DAY/UNKNOWN to input text and keeps INSTANT/INTERVAL structured', () => {
    expect(
      entryDateForInput({
        precision: 'YEAR',
        startDate: '2018-01-01',
        endDateExclusive: '2019-01-01',
      }),
    ).toBe('2018');
    expect(
      entryDateForInput({
        precision: 'MONTH',
        startDate: '2026-03-01',
        endDateExclusive: '2026-04-01',
      }),
    ).toBe('2026-03');
    expect(
      entryDateForInput({
        precision: 'DAY',
        startDate: '2026-03-21',
        endDateExclusive: '2026-03-22',
      }),
    ).toBe('2026-03-21');
    expect(entryDateForInput({ precision: 'UNKNOWN' })).toBe('');
    expect(entryDateForInput(instant)).toEqual(instant);
    expect(entryDateForInput(interval)).toEqual(interval);
  });

  it('preserves INSTANT and INTERVAL when only the title is changed', () => {
    const instantEntry = makeEntry({ title: '时刻原题', time: instant });
    const dateValue = entryDateForInput(instantEntry.time);
    const payload = buildEntryEditPayload(instantEntry, {
      title: '只改标题',
      body: instantEntry.body,
      date: dateValue,
      sensitivity: 2,
    });
    expect(payload.title).toBe('只改标题');
    expect(payload.date).toEqual(instant);

    const parsedInstant = parseUpdateEntryBody(payload);
    expect(parsedInstant.ok).toBe(true);
    if (parsedInstant.ok) {
      expect(parsedInstant.value.time).toEqual(instant);
    }

    const intervalEntry = makeEntry({ title: '区间原题', time: interval });
    const intervalPayload = buildEntryEditPayload(intervalEntry, {
      title: '只改标题',
      body: intervalEntry.body,
      date: entryDateForInput(intervalEntry.time),
      sensitivity: 2,
    });
    expect(intervalPayload.date).toEqual(interval);
    const parsedInterval = parseUpdateEntryBody(intervalPayload);
    expect(parsedInterval.ok).toBe(true);
    if (parsedInterval.ok) {
      expect(parsedInterval.value.time).toEqual(interval);
    }
  });

  it('round-trips YEAR and UNKNOWN without inventing precision', () => {
    const yearEntry = makeEntry({
      title: '只知年份',
      time: {
        precision: 'YEAR',
        startDate: '2018-01-01',
        endDateExclusive: '2019-01-01',
      },
    });
    const yearPayload = buildEntryEditPayload(yearEntry, {
      title: '只改标题',
      body: yearEntry.body,
      date: entryDateForInput(yearEntry.time),
      sensitivity: 2,
    });
    expect(yearPayload.date).toBe('2018');
    const parsedYear = parseUpdateEntryBody(yearPayload);
    expect(parsedYear.ok).toBe(true);
    if (parsedYear.ok) {
      expect(parsedYear.value.time).toEqual(yearEntry.time);
    }

    const unknownEntry = makeEntry({ title: '时间未知', time: { precision: 'UNKNOWN' } });
    const unknownDate = entryDateForInput(unknownEntry.time);
    expect(unknownDate).toBe('');
    expect(entryDateToPayload(unknownDate)).toBeUndefined();
    const unknownPayload = buildEntryEditPayload(unknownEntry, {
      title: '只改标题',
      body: unknownEntry.body,
      date: unknownDate,
      sensitivity: 2,
    });
    expect('date' in unknownPayload).toBe(false);
    const parsedUnknown = parseUpdateEntryBody(unknownPayload);
    expect(parsedUnknown.ok).toBe(true);
    if (parsedUnknown.ok) {
      expect(parsedUnknown.value.time).toEqual({ precision: 'UNKNOWN' });
    }
  });

  it('rejects malformed structured times instead of silently coercing them', () => {
    const invalidTimes: unknown[] = [
      { precision: 'UNKNOWN', startDate: '2026-01-01' },
      { precision: 'INSTANT', occurredAt: '2026-03-21T08:30:00Z' },
      { precision: 'INSTANT', occurredAt: '2026-03-21T08:30:00Z', timezone: 'Mars/Olympus' },
      { precision: 'INTERVAL', startDate: '2026-01-01' },
      {
        precision: 'YEAR',
        startDate: '2018-01-01',
        endDateExclusive: '2020-01-01',
      },
      { precision: 'DAY', startDate: '2026-02-30', endDateExclusive: '2026-03-01' },
      { precision: 'INTERVAL', rawText: 'x'.repeat(201) },
    ];
    for (const date of invalidTimes) {
      const result = parseUpdateEntryBody({
        version: 1,
        title: '校验',
        body: '',
        date,
        sensitivity: 2,
      });
      expect(result.ok).toBe(false);
    }
  });
});

describe('sensitivity confirmation and logout outcome', () => {
  it('requires confirmation only when lowering the sensitivity level', () => {
    expect(needsSensitivityConfirm(3, 2)).toBe(true);
    expect(needsSensitivityConfirm(3, 1)).toBe(true);
    expect(needsSensitivityConfirm(2, 2)).toBe(false);
    expect(needsSensitivityConfirm(1, 3)).toBe(false);
  });

  it('a failed logout never claims the server session was revoked', () => {
    for (const status of [0, 403, 500, 503]) {
      const decision = decideLogoutFailure(status);
      expect(decision.cleared).toBe(false);
      expect(decision.message).toContain('退出失败');
      expect(decision.message).not.toBe('已退出登录，服务端会话已撤销。');
      expect(decision.message).not.toContain('已退出登录');
    }
    const expired = decideLogoutFailure(401);
    expect(expired.cleared).toBe(true);
    expect(expired.message).toContain('本地');
    expect(expired.message).not.toContain('服务端会话已撤销。');
  });
});

describe('almanac helpers (ink-wash UI content)', () => {
  it('formats Chinese numerals and dates deterministically', () => {
    expect(chineseNumber(2026)).toBe('二〇二六');
    expect(chineseNumber(10)).toBe('一〇');
    expect(chineseDate(new Date(2026, 2, 21))).toBe('二〇二六年三月二十一日');
    expect(chineseDate(new Date(2026, 9, 10))).toBe('二〇二六年十月十日');
    expect(chineseDate(new Date(2026, 11, 30))).toBe('二〇二六年十二月三十日');
  });

  it('returns a season, month alias, solar term and verse for each month', () => {
    for (let month = 0; month < 12; month += 1) {
      const firstHalf = almanacFor(new Date(2026, month, 3));
      const secondHalf = almanacFor(new Date(2026, month, 20));
      expect(firstHalf.season.length).toBeGreaterThan(0);
      expect(firstHalf.monthAlias.length).toBeGreaterThan(0);
      expect(firstHalf.verse.length).toBeGreaterThan(0);
      expect(firstHalf.verseSource.length).toBeGreaterThan(0);
      expect(firstHalf.solarTerm).not.toBe(secondHalf.solarTerm);
    }
  });
});

describe('time rawText preservation across edit states (untouched / modified / cleared)', () => {
  const withRawText: { label: string; time: LifeEventTime }[] = [
    {
      label: 'YEAR',
      time: {
        precision: 'YEAR',
        startDate: '2018-01-01',
        endDateExclusive: '2019-01-01',
        rawText: '约在2018年',
      },
    },
    {
      label: 'MONTH',
      time: {
        precision: 'MONTH',
        startDate: '2026-03-01',
        endDateExclusive: '2026-04-01',
        rawText: '丙午年杏月',
      },
    },
    {
      label: 'DAY',
      time: {
        precision: 'DAY',
        startDate: '2026-03-21',
        endDateExclusive: '2026-03-22',
        rawText: '谷雨那天',
      },
    },
    {
      label: 'UNKNOWN',
      time: { precision: 'UNKNOWN', rawText: '学生时代' },
    },
    {
      label: 'INSTANT',
      time: {
        precision: 'INSTANT',
        occurredAt: '2026-03-21T08:30:00.123Z',
        timezone: 'Asia/Shanghai',
        rawText: '清晨落笔',
      },
    },
    {
      label: 'INTERVAL',
      time: {
        precision: 'INTERVAL',
        rawText: '那年冬天',
        startDate: '2021-12-01',
        endDateExclusive: '2022-03-01',
      },
    },
    {
      label: 'INTERVAL open start',
      time: {
        precision: 'INTERVAL',
        rawText: '某个冬天之前',
        endDateExclusive: '2025-06-01',
      },
    },
    {
      label: 'INTERVAL open end',
      time: {
        precision: 'INTERVAL',
        rawText: '从那年春天起',
        startDate: '2021-03-01',
      },
    },
  ];

  it('keeps the complete time object and rawText when only the title changes (all six precisions)', () => {
    for (const { label, time } of withRawText) {
      const entry = makeEntry({ title: `原标题·${label}`, time });
      const draft = createEntryTimeDraft(time);
      const payload = buildEntryEditPayload(entry, {
        title: `只改标题·${label}`,
        body: entry.body,
        timeDraft: draft,
        sensitivity: 2,
      });
      expect(payload.title).toBe(`只改标题·${label}`);
      expect(payload.date, label).toEqual(time);
      const parsed = parseUpdateEntryBody(payload);
      expect(parsed.ok, label).toBe(true);
      if (parsed.ok) {
        expect(parsed.value.time, label).toEqual(time);
      }
    }
  });

  it('replaces the date and drops stale rawText only after the date text is modified', () => {
    const yearTime: LifeEventTime = {
      precision: 'YEAR',
      startDate: '2018-01-01',
      endDateExclusive: '2019-01-01',
      rawText: '约在2018年',
    };
    const entry = makeEntry({ time: yearTime });
    const modified = updateEntryTimeText(createEntryTimeDraft(yearTime), '2019');
    const payload = buildEntryEditPayload(entry, {
      title: entry.title,
      body: entry.body,
      timeDraft: modified,
      sensitivity: 2,
    });
    expect(payload.date).toBe('2019');
    const parsed = parseUpdateEntryBody(payload);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.value.time).toEqual({
        precision: 'YEAR',
        startDate: '2019-01-01',
        endDateExclusive: '2020-01-01',
      });
    }

    // Changing a calendar date to a different precision is allowed through the text input.
    const asDay = updateEntryTimeText(createEntryTimeDraft(yearTime), '2020-05-06');
    const dayPayload = buildEntryEditPayload(entry, {
      title: entry.title,
      body: entry.body,
      timeDraft: asDay,
      sensitivity: 2,
    });
    const parsedDay = parseUpdateEntryBody(dayPayload);
    expect(parsedDay.ok).toBe(true);
    if (parsedDay.ok) {
      expect(parsedDay.value.time).toEqual({
        precision: 'DAY',
        startDate: '2020-05-06',
        endDateExclusive: '2020-05-07',
      });
    }
  });

  it('clears the time explicitly for UNKNOWN + rawText and structured precisions', () => {
    const unknownTime: LifeEventTime = { precision: 'UNKNOWN', rawText: '学生时代' };
    const unknownEntry = makeEntry({ time: unknownTime });
    const clearedUnknown = updateEntryTimeText(createEntryTimeDraft(unknownTime), '   ');
    const unknownPayload = buildEntryEditPayload(unknownEntry, {
      title: unknownEntry.title,
      body: unknownEntry.body,
      timeDraft: clearedUnknown,
      sensitivity: 2,
    });
    expect('date' in unknownPayload).toBe(false);
    const parsedUnknown = parseUpdateEntryBody(unknownPayload);
    expect(parsedUnknown.ok).toBe(true);
    if (parsedUnknown.ok) {
      expect(parsedUnknown.value.time).toEqual({ precision: 'UNKNOWN' });
    }

    const instantTime: LifeEventTime = {
      precision: 'INSTANT',
      occurredAt: '2026-03-21T08:30:00.123Z',
      timezone: 'Asia/Shanghai',
      rawText: '清晨落笔',
    };
    const instantEntry = makeEntry({ time: instantTime });
    const clearedInstant = clearEntryTimeStructured(createEntryTimeDraft(instantTime));
    expect(clearedInstant.cleared).toBe(true);
    const instantPayload = buildEntryEditPayload(instantEntry, {
      title: instantEntry.title,
      body: instantEntry.body,
      timeDraft: clearedInstant,
      sensitivity: 2,
    });
    expect('date' in instantPayload).toBe(false);
    const parsedInstant = parseUpdateEntryBody(instantPayload);
    expect(parsedInstant.ok).toBe(true);
    if (parsedInstant.ok) {
      expect(parsedInstant.value.time).toEqual({ precision: 'UNKNOWN' });
    }
  });
});

describe('export download gate (late response after workspace/session change)', () => {
  const session = { csrfToken: 'csrf-a', principal: { id: 'owner-1' } };
  const otherSession = { csrfToken: 'csrf-b', principal: { id: 'owner-1' } };

  it('blocks a late response after A→B→A even when the workspace id is the same again', () => {
    const gate = createExportGate();
    const originA = { workspaceId: 'ws-A', sessionKey: exportSessionKey(session) };
    const originB = { workspaceId: 'ws-B', sessionKey: exportSessionKey(session) };
    const ticket = gate.begin(originA);
    expect(gate.isCurrent(ticket, originA)).toBe(true);

    // Switch A → B invalidates; switching B → A issues a new sequence.
    gate.invalidate();
    expect(gate.isCurrent(ticket, originB)).toBe(false);
    gate.invalidate();
    expect(gate.isCurrent(ticket, originA)).toBe(false);

    const nextTicket = gate.begin(originA);
    expect(gate.isCurrent(nextTicket, originA)).toBe(true);
    expect(gate.isCurrent(ticket, originA)).toBe(false);
  });

  it('blocks a late response after logout or session replacement', () => {
    const gate = createExportGate();
    const origin = { workspaceId: 'ws-A', sessionKey: exportSessionKey(session) };
    const ticket = gate.begin(origin);

    const loggedOut = { workspaceId: 'ws-A', sessionKey: exportSessionKey(null) };
    expect(gate.isCurrent(ticket, loggedOut)).toBe(false);

    const replaced = { workspaceId: 'ws-A', sessionKey: exportSessionKey(otherSession) };
    expect(gate.isCurrent(ticket, replaced)).toBe(false);
    expect(gate.isCurrent(ticket, origin)).toBe(true);

    gate.invalidate();
    expect(gate.isCurrent(ticket, origin)).toBe(false);
  });

  it('ignores an empty session key so unauthenticated origins never accept a download', () => {
    const gate = createExportGate();
    const unauthenticated = { workspaceId: 'ws-A', sessionKey: exportSessionKey(null) };
    const ticket = gate.begin(unauthenticated);
    expect(gate.isCurrent(ticket, unauthenticated)).toBe(false);
  });
});

describe('late export outcome branches (success download / failure notice)', () => {
  const session = { csrfToken: 'csrf-a', principal: { id: 'owner-1' } };
  const originA = { workspaceId: 'ws-A', sessionKey: exportSessionKey(session) };
  const originB = { workspaceId: 'ws-B', sessionKey: exportSessionKey(session) };

  function simulateOutcome(
    gate: ReturnType<typeof createExportGate>,
    ticket: ReturnType<ReturnType<typeof createExportGate>['begin']>,
    origin: { workspaceId: string; sessionKey: string },
    kind: 'success' | 'failure',
    counters: { downloads: number; notices: number; errors: number },
  ): void {
    if (!exportOutcomeApplies(gate, ticket, origin)) {
      return;
    }
    if (kind === 'success') {
      counters.downloads += 1;
      counters.notices += 1;
    } else {
      counters.errors += 1;
    }
  }

  it('ignores both late success and late failure after switching A→B', () => {
    const gate = createExportGate();
    const ticket = gate.begin(originA);
    // Workspace switch invalidates outstanding responses and clears state.
    gate.invalidate();
    const counters = { downloads: 0, notices: 0, errors: 0 };
    simulateOutcome(gate, ticket, originB, 'success', counters);
    simulateOutcome(gate, ticket, originB, 'failure', counters);
    simulateOutcome(gate, ticket, originA, 'success', counters);
    simulateOutcome(gate, ticket, originA, 'failure', counters);
    expect(counters).toEqual({ downloads: 0, notices: 0, errors: 0 });

    // A new export in B is current and applies normally.
    const fresh = gate.begin(originB);
    simulateOutcome(gate, fresh, originB, 'success', counters);
    expect(counters).toEqual({ downloads: 1, notices: 1, errors: 0 });
  });

  it('ignores both late success and late failure after logout', () => {
    const gate = createExportGate();
    const ticket = gate.begin(originA);
    gate.invalidate();
    const loggedOutOrigin = { workspaceId: 'ws-A', sessionKey: exportSessionKey(null) };
    const counters = { downloads: 0, notices: 0, errors: 0 };
    simulateOutcome(gate, ticket, loggedOutOrigin, 'success', counters);
    simulateOutcome(gate, ticket, loggedOutOrigin, 'failure', counters);
    expect(counters).toEqual({ downloads: 0, notices: 0, errors: 0 });
  });
});
