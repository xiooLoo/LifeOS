<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import type { EntrySummary } from '../../../../packages/contracts/src/index.ts';
import { ApiError, deleteEntry, fetchEntries } from '../api';
import { formatDateTime, formatEntryTime, sensitivityLabel } from '../format';
import { useAuthStore } from '../stores/auth';
import { useUiStore } from '../stores/ui';

const auth = useAuthStore();
const ui = useUiStore();
const entries = ref<EntrySummary[]>([]);
const loading = ref(true);
const error = ref('');

function timeSortKey(entry: EntrySummary): string {
  switch (entry.time.precision) {
    case 'YEAR':
    case 'MONTH':
    case 'DAY':
      return entry.time.startDate;
    case 'INSTANT':
      return entry.time.occurredAt.slice(0, 10);
    default:
      return '';
  }
}

const sorted = computed(() =>
  [...entries.value].sort((a, b) => {
    const left = timeSortKey(a);
    const right = timeSortKey(b);
    if (left !== right) {
      if (left === '') return 1;
      if (right === '') return -1;
      return right.localeCompare(left);
    }
    return b.updatedAt.localeCompare(a.updatedAt);
  }),
);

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

const groups = computed(() => {
  const result: { label: string; items: EntrySummary[] }[] = [];
  for (const entry of sorted.value) {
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

async function load(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    entries.value = await fetchEntries({ status: 'ARCHIVED' });
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : '加载时间轴失败。';
  } finally {
    loading.value = false;
  }
}

async function remove(entry: EntrySummary): Promise<void> {
  const confirmed = window.confirm('从时间轴删除这条记录？');
  if (!confirmed) return;
  try {
    await deleteEntry(entry.id, entry.version);
    ui.notify('已从时间轴删除。');
    ui.bumpData();
    await load();
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : '删除失败。';
    await load();
  }
}

onMounted(() => {
  void load();
});

watch(
  () => [ui.dataVersion, auth.activeWorkspaceId],
  () => {
    void load();
  },
);
</script>

<template>
  <div class="page-stack">
    <header class="page-head">
      <div>
        <p class="eyebrow">LIFE TIMELINE</p>
        <h1>生命时间轴</h1>
        <p class="page-desc">按发生时间排列的已归档事件；不确定的时间会安静地留在「时间待确认」。</p>
      </div>
    </header>

    <p v-if="error" class="alert error" role="alert">{{ error }}</p>
    <p v-if="loading" class="muted">正在整理时间轴…</p>
    <div v-else-if="sorted.length === 0" class="empty-state panel">
      <p>时间轴还没有事件。去收件箱确认归档，或先快速记录一件事。</p>
      <RouterLink class="btn primary" to="/inbox">前往收件箱</RouterLink>
    </div>

    <div v-else class="timeline">
      <section v-for="group in groups" :key="group.label" class="timeline-group">
        <div class="timeline-year">
          <span>{{ group.label }}</span>
          <small>{{ group.items.length }} 条</small>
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
              <span class="muted">更新于 {{ formatDateTime(entry.updatedAt) }} · v{{ entry.version }}</span>
              <button class="btn danger small" type="button" @click="remove(entry)">删除</button>
            </footer>
          </article>
        </div>
      </section>
    </div>
  </div>
</template>
