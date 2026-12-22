<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import type { DocumentSummary, EntrySummary, SearchResult } from '../../../../packages/contracts/src/index.ts';
import { ApiError, downloadDocument, fetchSearch } from '../api';
import { formatBytes, formatEntryTime, sensitivityLabel, triggerDownload } from '../format';
import { useAuthStore } from '../stores/auth';
import { useUiStore } from '../stores/ui';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const ui = useUiStore();

const query = ref('');
const result = ref<SearchResult | null>(null);
const loading = ref(false);
const error = ref('');
const downloadingId = ref('');

function syncFromRoute(): void {
  const q = route.query['q'];
  query.value = typeof q === 'string' ? q : '';
}

async function runSearch(keyword: string): Promise<void> {
  const trimmed = keyword.trim();
  error.value = '';
  if (trimmed === '') {
    result.value = null;
    return;
  }
  loading.value = true;
  try {
    result.value = await fetchSearch(trimmed);
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : '搜索失败，请稍后再试。';
  } finally {
    loading.value = false;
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
  return entries().length + documents().length;
}

onMounted(() => {
  syncFromRoute();
  if (query.value.trim() !== '') {
    void runSearch(query.value);
  }
});

watch(
  () => [route.query['q'], ui.dataVersion, auth.activeWorkspaceId],
  () => {
    syncFromRoute();
    void runSearch(query.value);
  },
);
</script>

<template>
  <div class="page-stack">
    <header class="page-head">
      <div>
        <p class="eyebrow">GLOBAL SEARCH</p>
        <h1>全局搜索</h1>
        <p class="page-desc">在记录标题、正文与文档标题、文件名中做中文关键词匹配。</p>
      </div>
    </header>

    <form class="search-bar" role="search" @submit.prevent="submit">
      <span aria-hidden="true">⌕</span>
      <input v-model="query" type="search" placeholder="输入关键词，例如：玉兰、相册、读书" aria-label="搜索关键词" />
      <button class="btn primary" type="submit">搜索</button>
    </form>

    <p v-if="error" class="alert error" role="alert">{{ error }}</p>

    <div v-if="loading" class="muted">正在搜索…</div>

    <div v-else-if="result === null" class="empty-state panel">
      <p>输入关键词，搜索这个空间里的记录与资料。</p>
    </div>

    <div v-else-if="totalCount() === 0" class="empty-state panel">
      <p>没有找到与「{{ result.query }}」匹配的内容，换一个词试试。</p>
    </div>

    <template v-else>
      <p class="muted result-count">
        「{{ result.query }}」共找到 {{ totalCount() }} 条结果：{{ entries().length }} 条记录，
        {{ documents().length }} 份资料。
      </p>

      <section v-if="entries().length > 0" class="panel">
        <header class="panel-head">
          <div>
            <p class="eyebrow">ENTRIES</p>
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
            <p class="eyebrow">DOCUMENTS</p>
            <h2>资料</h2>
          </div>
          <span class="section-count">{{ documents().length }}</span>
        </header>
        <ul class="doc-list">
          <li v-for="document in documents()" :key="document.id" class="doc-row">
            <div class="doc-icon" aria-hidden="true">▤</div>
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
    </template>

    <p class="tip">
      也可以在 <RouterLink to="/inbox" class="text-link">统一收件箱</RouterLink> 继续整理记录。
    </p>
  </div>
</template>
