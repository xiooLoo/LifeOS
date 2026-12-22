<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { RouterLink } from 'vue-router';
import type { DashboardSummary, EntrySummary } from '../../../../packages/contracts/src/index.ts';
import { ApiError, fetchDashboard } from '../api';
import { formatDateTime, formatEntryTime, sensitivityLabel } from '../format';
import { useAuthStore } from '../stores/auth';
import { useUiStore } from '../stores/ui';

const auth = useAuthStore();
const ui = useUiStore();
const summary = ref<DashboardSummary | null>(null);
const loading = ref(true);
const error = ref('');

const today = new Date().toLocaleDateString('zh-CN', {
  month: 'long',
  day: 'numeric',
  weekday: 'long',
});

const greeting = computed(() => {
  const hour = new Date().getHours();
  if (hour < 6) return '夜深了，今天想记住什么？';
  if (hour < 12) return '早上好，今天想记住什么？';
  if (hour < 18) return '下午好，今天想记住什么？';
  return '晚上好，今天想记住什么？';
});

async function load(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    summary.value = await fetchDashboard();
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : '加载首页数据失败。';
  } finally {
    loading.value = false;
  }
}

function when(entry: EntrySummary): string {
  return formatEntryTime(entry.time);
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
    <section class="hero-card">
      <div>
        <p class="eyebrow">{{ today }} · {{ auth.activeWorkspace?.name ?? '个人空间' }}</p>
        <h1>{{ greeting }}</h1>
        <p class="hero-sub">一句话、一段正文、一个模糊的年份，都值得被认真收好。</p>
      </div>
      <div class="hero-actions">
        <button class="btn primary" type="button" @click="ui.openCapture()">＋ 快速记录</button>
        <RouterLink class="btn ghost" to="/timeline">查看时间轴 →</RouterLink>
      </div>
    </section>

    <p v-if="error" class="alert error" role="alert">{{ error }}</p>

    <section class="stat-grid" aria-label="概览">
      <RouterLink to="/inbox" class="stat-card">
        <span class="stat-label">待整理 · 收件箱</span>
        <strong>{{ summary?.inboxCount ?? '—' }}</strong>
        <small>尚未归档的快速记录</small>
      </RouterLink>
      <RouterLink to="/timeline" class="stat-card">
        <span class="stat-label">生命时间轴</span>
        <strong>{{ summary?.timelineCount ?? '—' }}</strong>
        <small>已确认归档的事件</small>
      </RouterLink>
      <RouterLink to="/documents" class="stat-card">
        <span class="stat-label">资料库</span>
        <strong>{{ summary?.documentCount ?? '—' }}</strong>
        <small>带校验和的本地文件</small>
      </RouterLink>
      <div class="stat-card accent">
        <span class="stat-label">当前空间</span>
        <strong class="stat-name">{{ auth.activeWorkspace?.name ?? '个人空间' }}</strong>
        <small>{{ auth.activeWorkspace?.workspaceType ?? 'PERSONAL' }} · {{ auth.activeWorkspace?.role ?? 'OWNER' }}</small>
      </div>
    </section>

    <section class="panel">
      <header class="panel-head">
        <div>
          <p class="eyebrow">RECENT ENTRIES</p>
          <h2>最近记录</h2>
        </div>
        <RouterLink class="text-link" to="/inbox">全部收件箱 →</RouterLink>
      </header>

      <p v-if="loading" class="muted">正在加载…</p>
      <div v-else-if="(summary?.recent.length ?? 0) === 0" class="empty-state">
        <p>这里还很安静。写下第一件想记住的事吧。</p>
        <button class="btn primary" type="button" @click="ui.openCapture()">开始记录</button>
      </div>
      <ul v-else class="entry-list">
        <li v-for="entry in summary?.recent ?? []" :key="entry.id" class="entry-row">
          <div class="entry-meta">
            <span class="chip">{{ when(entry) }}</span>
            <span class="chip soft">{{ entry.status === 'ARCHIVED' ? '已归档' : '待整理' }}</span>
            <span class="chip soft">{{ sensitivityLabel(entry.sensitivity) }}</span>
          </div>
          <h3>{{ entry.title }}</h3>
          <p v-if="entry.body !== ''" class="entry-body">{{ entry.body }}</p>
          <footer class="entry-foot">
            <span>{{ formatDateTime(entry.updatedAt) }} · v{{ entry.version }}</span>
          </footer>
        </li>
      </ul>
    </section>
  </div>
</template>
