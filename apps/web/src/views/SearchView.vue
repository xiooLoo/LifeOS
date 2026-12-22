<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import type {
  DocumentSummary,
  EntrySummary,
  SearchResult,
} from '../../../../packages/contracts/src/index.ts';
import { ApiError, downloadDocument, fetchSearch } from '../api';
import { createRequestGate } from '../behavior';
import { formatBytes, formatEntryTime, sensitivityLabel, triggerDownload } from '../format';
import { useAuthStore } from '../stores/auth';
import { useUiStore } from '../stores/ui';

const PAGE_SIZE = 10;

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const ui = useUiStore();
const gate = createRequestGate();
let lastWorkspaceId = auth.activeWorkspaceId;

const query = ref('');
const result = ref<SearchResult | null>(null);
const loading = ref(false);
const loadingMore = ref(false);
const error = ref('');
const downloadingId = ref('');

function syncFromRoute(): void {
  const q = route.query['q'];
  query.value = typeof q === 'string' ? q : '';
}

async function runSearch(keyword: string, reset: boolean): Promise<void> {
  const trimmed = keyword.trim();
  const workspaceId = auth.activeWorkspaceId;
  if (trimmed === '') {
    gate.invalidate();
    result.value = null;
    loading.value = false;
    loadingMore.value = false;
    error.value = '';
    return;
  }
  const cursor = reset ? undefined : (result.value?.nextCursor ?? undefined);
  if (!reset && cursor === undefined) {
    return;
  }
  const ticket = gate.begin(workspaceId);
  if (reset) {
    loading.value = true;
    error.value = '';
    result.value = null;
  } else {
    loadingMore.value = true;
    error.value = '';
  }
  try {
    const page = await fetchSearch(trimmed, {
      limit: PAGE_SIZE,
      ...(cursor === undefined ? {} : { cursor }),
    });
    if (!gate.isCurrent(ticket, auth.activeWorkspaceId)) {
      return;
    }
    if (reset || result.value === null) {
      result.value = page;
    } else {
      result.value = {
        ...page,
        entries: [...result.value.entries, ...page.entries],
        documents: [...result.value.documents, ...page.documents],
      };
    }
  } catch (caught) {
    if (!gate.isCurrent(ticket, auth.activeWorkspaceId)) {
      return;
    }
    error.value = caught instanceof ApiError ? caught.message : '搜索失败，请稍后再试。';
  } finally {
    if (gate.isCurrent(ticket, auth.activeWorkspaceId)) {
      loading.value = false;
      loadingMore.value = false;
    }
  }
}

function submit(): void {
  const trimmed = query.value.trim();
  void router.replace({ name: 'search', query: trimmed === '' ? {} : { q: trimmed } });
}

async function download(document: DocumentSummary): Promise<void> {
  downloadingId.value = document.id;
  try {
    const file = await downloadDocument(document);
    triggerDownload(file.blob, file.filename);
    ui.notify(`已开始下载 ${file.filename}`);
    ui.bumpData();
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : '下载失败。';
  } finally {
    downloadingId.value = '';
  }
}

function entries(): EntrySummary[] {
  return result.value?.entries ?? [];
}

function documents(): DocumentSummary[] {
  return result.value?.documents ?? [];
}

function totalCount(): number {
  const totals = result.value?.totals;
  return totals === undefined ? 0 : totals.entries + totals.documents;
}

function loadedCount(): number {
  return entries().length + documents().length;
}

onMounted(() => {
  lastWorkspaceId = auth.activeWorkspaceId;
  syncFromRoute();
  if (query.value.trim() !== '') {
    void runSearch(query.value, true);
  }
});

watch(
  () => [route.query['q'], ui.dataVersion, auth.activeWorkspaceId] as const,
  () => {
    if (auth.activeWorkspaceId !== lastWorkspaceId) {
      lastWorkspaceId = auth.activeWorkspaceId;
      gate.invalidate();
      result.value = null;
      error.value = '';
      loading.value = false;
      loadingMore.value = false;
      downloadingId.value = '';
    }
    syncFromRoute();
    void runSearch(query.value, true);
  },
);
</script>

<template>
  <div class="page-stack">
    <header class="page-head">
      <div>
        <p class="eyebrow">卷二 · 寻访 · 全局搜索</p>
        <h1>全局搜索</h1>
        <p class="page-desc">
          在记录标题、正文与资料标题、文件名中寻觅旧迹；结果可逐页翻阅，不设截断。
        </p>
      </div>
    </header>

    <form class="search-bar" role="search" @submit.prevent="submit">
      <span class="search-mark" aria-hidden="true">寻</span>
      <input
        v-model="query"
        type="search"
        placeholder="输入关键词，例如：玉兰、相册、读书"
        aria-label="搜索关键词"
      />
      <button class="btn primary" type="submit">寻觅</button>
    </form>

    <p v-if="error" class="alert error" role="alert">{{ error }}</p>

    <div v-if="loading" class="muted">正在翻检旧卷…</div>

    <div v-else-if="result === null" class="empty-state panel">
      <span class="empty-seal" aria-hidden="true">寻</span>
      <p>输入关键词，寻找这个空间里的记录与资料。</p>
    </div>

    <div v-else-if="totalCount() === 0" class="empty-state panel">
      <span class="empty-seal" aria-hidden="true">无</span>
      <p>没有找到与「{{ result.query }}」相合的内容，换一个词再寻。</p>
    </div>

    <template v-else>
      <p class="muted result-count">
        「{{ result.query }}」共找到 {{ totalCount() }} 处：{{ result.totals.entries }} 条记录、{{
          result.totals.documents
        }}
        份资料；已展开 {{ loadedCount() }} 处。
      </p>

      <section v-if="entries().length > 0" class="panel">
        <header class="panel-head">
          <div>
            <p class="eyebrow">卷中记录</p>
            <h2>记录</h2>
          </div>
          <span class="section-count">{{ entries().length }}</span>
        </header>
        <ul class="entry-list compact">
          <li v-for="entry in entries()" :key="entry.id" class="entry-row">
            <div class="entry-meta">
              <span class="chip">{{ formatEntryTime(entry.time) }}</span>
              <span class="chip soft">{{ entry.status === 'ARCHIVED' ? '已归档' : '待整理' }}</span>
              <span class="chip soft">{{ sensitivityLabel(entry.sensitivity) }}</span>
            </div>
            <h3>{{ entry.title }}</h3>
            <p v-if="entry.body !== ''" class="entry-body">{{ entry.body }}</p>
          </li>
        </ul>
      </section>

      <section v-if="documents().length > 0" class="panel">
        <header class="panel-head">
          <div>
            <p class="eyebrow">库中卷册</p>
            <h2>资料</h2>
          </div>
          <span class="section-count">{{ documents().length }}</span>
        </header>
        <ul class="doc-list">
          <li v-for="document in documents()" :key="document.id" class="doc-row">
            <div class="doc-icon" aria-hidden="true">册</div>
            <div class="doc-main">
              <strong>{{ document.title }}</strong>
              <span class="muted">
                {{ document.filename }} · {{ formatBytes(document.byteSize) }} ·
                {{ sensitivityLabel(document.sensitivity) }}
              </span>
            </div>
            <button
              class="btn ghost small"
              type="button"
              :disabled="downloadingId === document.id"
              @click="download(document)"
            >
              {{ downloadingId === document.id ? '下载中…' : '下载' }}
            </button>
          </li>
        </ul>
      </section>

      <div v-if="result.nextCursor !== null" class="load-more">
        <button
          class="btn ghost"
          type="button"
          :disabled="loadingMore"
          @click="runSearch(result.query, false)"
        >
          {{ loadingMore ? '正在翻检…' : '展开更多结果 ↓' }}
        </button>
      </div>
      <p v-else class="list-end">— 已展开全部 {{ totalCount() }} 处结果 —</p>
    </template>

    <p class="tip">
      也可以回到 <RouterLink to="/inbox" class="text-link">统一收件箱</RouterLink> 继续整理记录。
    </p>
  </div>
</template>
