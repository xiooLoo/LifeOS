<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { RouterLink } from 'vue-router';
import type { EntrySummary } from '../../../../packages/contracts/src/index.ts';
import { ApiError, deleteEntry, fetchEntries } from '../api';
import { createRequestGate } from '../behavior';
import { formatDateTime, formatEntryTime, sensitivityLabel } from '../format';
import { useAuthStore } from '../stores/auth';
import { useUiStore } from '../stores/ui';

const PAGE_SIZE = 10;

const auth = useAuthStore();
const ui = useUiStore();
const gate = createRequestGate();
let lastWorkspaceId = auth.activeWorkspaceId;

const entries = ref<EntrySummary[]>([]);
const nextCursor = ref<string | null>(null);
const total = ref(0);
const loading = ref(true);
const loadingMore = ref(false);
const error = ref('');
const busyId = ref('');

function groupLabel(entry: EntrySummary): string {
  const time = entry.time;
  if (time.precision === 'UNKNOWN') {
    return '时间待确认';
  }
  if (time.precision === 'INSTANT') {
    return time.occurredAt.slice(0, 4);
  }
  if (time.precision === 'INTERVAL') {
    return time.startDate?.slice(0, 4) ?? '时间待确认';
  }
  return time.startDate.slice(0, 4);
}

// The server already orders archived entries by event time
// (COALESCE(start_date, '-infinity') DESC, updated_at DESC, id DESC) and pages
// with a stable keyset cursor, so grouping preserves that order across pages.
const groups = computed(() => {
  const result: { label: string; items: EntrySummary[] }[] = [];
  for (const entry of entries.value) {
    const label = groupLabel(entry);
    const existing = result.find((group) => group.label === label);
    if (existing !== undefined) {
      existing.items.push(entry);
    } else {
      result.push({ label, items: [entry] });
    }
  }
  return result;
});

async function load(reset: boolean): Promise<void> {
  const workspaceId = auth.activeWorkspaceId;
  const cursor = reset ? undefined : (nextCursor.value ?? undefined);
  if (!reset && cursor === undefined) {
    return;
  }
  const ticket = gate.begin(workspaceId);
  if (reset) {
    loading.value = true;
    error.value = '';
    entries.value = [];
    nextCursor.value = null;
    total.value = 0;
  } else {
    loadingMore.value = true;
    error.value = '';
  }
  try {
    const page = await fetchEntries({
      status: 'ARCHIVED',
      limit: PAGE_SIZE,
      ...(cursor === undefined ? {} : { cursor }),
    });
    if (!gate.isCurrent(ticket, auth.activeWorkspaceId)) {
      return;
    }
    entries.value = reset ? page.items : [...entries.value, ...page.items];
    nextCursor.value = page.nextCursor;
    total.value = page.total;
  } catch (caught) {
    if (!gate.isCurrent(ticket, auth.activeWorkspaceId)) {
      return;
    }
    error.value = caught instanceof ApiError ? caught.message : '加载时间轴失败。';
  } finally {
    if (gate.isCurrent(ticket, auth.activeWorkspaceId)) {
      loading.value = false;
      loadingMore.value = false;
    }
  }
}

async function remove(entry: EntrySummary): Promise<void> {
  const confirmed = window.confirm('从时间轴删除这条记录？');
  if (!confirmed) {
    return;
  }
  busyId.value = entry.id;
  try {
    await deleteEntry(entry.id, entry.version);
    ui.notify('已从时间轴删除。');
    ui.bumpData();
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : '删除失败。';
    await load(true);
  } finally {
    busyId.value = '';
  }
}

onMounted(() => {
  lastWorkspaceId = auth.activeWorkspaceId;
  void load(true);
});

watch(
  () => [ui.dataVersion, auth.activeWorkspaceId] as const,
  () => {
    if (auth.activeWorkspaceId !== lastWorkspaceId) {
      lastWorkspaceId = auth.activeWorkspaceId;
      gate.invalidate();
      entries.value = [];
      nextCursor.value = null;
      total.value = 0;
      error.value = '';
      busyId.value = '';
    }
    void load(true);
  },
);
</script>

<template>
  <div class="page-stack">
    <header class="page-head">
      <div>
        <p class="eyebrow">卷二 · 岁月 · 生命时间轴</p>
        <h1>生命时间轴</h1>
        <p class="page-desc">
          按事件发生的先后排列已归档的往事；只记得年份的，便只记年份；不确定的时间，安静地留在「时间待确认」。
        </p>
      </div>
    </header>

    <p v-if="error" class="alert error" role="alert">{{ error }}</p>
    <p class="list-summary" v-if="total > 0">
      时间轴共 <strong>{{ total }}</strong> 件事 · 已展开 {{ entries.length }} 件
    </p>
    <p v-if="loading && entries.length === 0" class="muted">正在整理时间轴…</p>
    <div v-else-if="entries.length === 0 && !loading" class="empty-state panel">
      <span class="empty-seal" aria-hidden="true">始</span>
      <p>时间轴还没有事件。去收件箱确认归档，或先快速记录一件事。</p>
      <RouterLink class="btn primary" to="/inbox">前往收件箱</RouterLink>
    </div>

    <div v-else class="timeline">
      <section v-for="group in groups" :key="group.label" class="timeline-group">
        <div class="timeline-year">
          <span>{{ group.label }}</span>
          <small>已展开 {{ group.items.length }} 件</small>
        </div>
        <div class="timeline-items">
          <article v-for="entry in group.items" :key="entry.id" class="timeline-card">
            <span class="timeline-dot" aria-hidden="true"></span>
            <header class="entry-meta">
              <span class="chip">{{ formatEntryTime(entry.time) }}</span>
              <span class="chip soft">{{ sensitivityLabel(entry.sensitivity) }}</span>
            </header>
            <h2>{{ entry.title }}</h2>
            <p v-if="entry.body !== ''" class="entry-body">{{ entry.body }}</p>
            <footer class="entry-card-foot">
              <span class="muted"
                >更新于 {{ formatDateTime(entry.updatedAt) }} · 第 {{ entry.version }} 稿</span
              >
              <button
                class="btn danger small"
                type="button"
                :disabled="busyId === entry.id"
                @click="remove(entry)"
              >
                删除
              </button>
            </footer>
          </article>
        </div>
      </section>
    </div>

    <div v-if="nextCursor !== null" class="load-more">
      <button class="btn ghost" type="button" :disabled="loadingMore" @click="load(false)">
        {{ loadingMore ? '正在翻阅…' : '翻阅更早的往事 ↓' }}
      </button>
    </div>
    <p v-else-if="entries.length > 0 && !loading" class="list-end">
      — 已至卷末，共 {{ total }} 件 —
    </p>
  </div>
</template>
