<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { RouterLink } from 'vue-router';
import type {
  DashboardSummary,
  EntrySummary,
} from '../../../../../packages/contracts/src/index.ts';
import { almanacFor, chineseDate } from '../../almanac';
import { ApiError, fetchDashboard } from '../../api';
import { createRequestGate } from '../../behavior';
import { formatDateTime, formatEntryTime, sensitivityLabel } from '../../format';
import { useAuthStore } from '../../stores/auth';
import { useUiStore } from '../../stores/ui';

const auth = useAuthStore();
const ui = useUiStore();
const summary = ref<DashboardSummary | null>(null);
const loading = ref(true);
const error = ref('');
const gate = createRequestGate();
let lastWorkspaceId = auth.activeWorkspaceId;

const now = new Date();
const almanac = almanacFor(now);
const todayLabel = `${chineseDate(now)} · ${now.toLocaleDateString('zh-CN', { weekday: 'long' })}`;

const greeting = computed(() => {
  const hour = new Date().getHours();
  if (hour < 5) return '夜深露重，且记一念';
  if (hour < 9) return '晨光初照，今日可记';
  if (hour < 12) return '上午好，落笔正当时';
  if (hour < 14) return '午间小憩，慢记一二';
  if (hour < 18) return '午后清和，可书可思';
  if (hour < 22) return '暮色四合，温故知新';
  return '夜阑人静，灯下拾遗';
});

async function load(): Promise<void> {
  const ticket = gate.begin(auth.activeWorkspaceId);
  loading.value = true;
  error.value = '';
  try {
    const result = await fetchDashboard();
    if (!gate.isCurrent(ticket, auth.activeWorkspaceId)) {
      return;
    }
    summary.value = result;
  } catch (caught) {
    if (!gate.isCurrent(ticket, auth.activeWorkspaceId)) {
      return;
    }
    error.value = caught instanceof ApiError ? caught.message : '加载首页数据失败。';
  } finally {
    if (gate.isCurrent(ticket, auth.activeWorkspaceId)) {
      loading.value = false;
    }
  }
}

function when(entry: EntrySummary): string {
  return formatEntryTime(entry.time);
}

onMounted(() => {
  lastWorkspaceId = auth.activeWorkspaceId;
  void load();
});

watch(
  () => [ui.dataVersion, auth.activeWorkspaceId] as const,
  () => {
    if (auth.activeWorkspaceId !== lastWorkspaceId) {
      lastWorkspaceId = auth.activeWorkspaceId;
      gate.invalidate();
      summary.value = null;
      error.value = '';
    }
    void load();
  },
);
</script>

<template>
  <div class="page-stack">
    <section class="hero-card">
      <svg
        class="hero-mountains"
        viewBox="0 0 640 220"
        aria-hidden="true"
        preserveAspectRatio="none"
      >
        <path
          d="M0 190 C60 150 90 118 140 140 C190 162 220 84 280 96 C336 108 366 160 420 138 C474 116 512 58 570 82 C600 94 620 120 640 108 L640 220 L0 220 Z"
          fill="currentColor"
          opacity="0.10"
        />
        <path
          d="M0 206 C70 178 120 150 176 168 C236 188 280 132 340 146 C404 160 450 196 512 172 C560 154 604 138 640 150 L640 220 L0 220 Z"
          fill="currentColor"
          opacity="0.16"
        />
        <circle cx="520" cy="54" r="26" fill="currentColor" opacity="0.10" />
      </svg>
      <div class="hero-main">
        <p class="eyebrow">{{ todayLabel }} · {{ auth.activeWorkspace?.name ?? '个人空间' }}</p>
        <h1>{{ greeting }}</h1>
        <p class="hero-sub">一句话、一段正文、一个模糊的年份，都值得被认真收好。</p>
        <div class="hero-actions">
          <button class="btn primary" type="button" @click="ui.openCapture()">＋ 快速记录</button>
          <RouterLink class="btn ghost" to="/timeline">查看时间轴 →</RouterLink>
        </div>
      </div>
      <aside class="hero-poem" aria-label="今日一隅">
        <span class="poem-seal" aria-hidden="true">岁安</span>
        <p class="poem-line">{{ almanac.verse }}</p>
        <p class="poem-source">—— {{ almanac.verseSource }}</p>
        <p class="poem-season">
          {{ almanac.season }} · {{ almanac.monthAlias }} · {{ almanac.solarTerm }}
        </p>
      </aside>
    </section>

    <p v-if="error" class="alert error" role="alert">{{ error }}</p>

    <section class="stat-grid" aria-label="概览">
      <RouterLink to="/inbox" class="stat-card">
        <span class="stat-label">待整理 · 收件箱</span>
        <strong>{{ summary?.inboxCount ?? '—' }}</strong>
        <small>尚未归档的随手记录</small>
      </RouterLink>
      <RouterLink to="/inbox#review" class="stat-card">
        <span class="stat-label">待审核收件流</span>
        <strong>{{ summary?.pendingReviewCount ?? '—' }}</strong>
        <small>外部导入的待确认条目</small>
      </RouterLink>
      <RouterLink to="/timeline" class="stat-card">
        <span class="stat-label">生命时间轴</span>
        <strong>{{ summary?.timelineCount ?? '—' }}</strong>
        <small>已确认归档的岁月事件</small>
      </RouterLink>
      <RouterLink to="/documents" class="stat-card">
        <span class="stat-label">资料库</span>
        <strong>{{ summary?.documentCount ?? '—' }}</strong>
        <small>带 SHA-256 校验的本地文件</small>
      </RouterLink>
      <RouterLink to="/profile" class="stat-card">
        <span class="stat-label">最近导出归档</span>
        <strong class="stat-name">
          {{ summary?.lastExportAt ? formatDateTime(summary.lastExportAt) : '尚未导出' }}
        </strong>
        <small>完整离线备份将于 A8 接入</small>
      </RouterLink>
      <div class="stat-card accent">
        <span class="stat-label">所处空间</span>
        <strong class="stat-name">{{ auth.activeWorkspace?.name ?? '个人空间' }}</strong>
        <small
          >{{ auth.activeWorkspace?.workspaceType ?? 'PERSONAL' }} ·
          {{ auth.activeWorkspace?.role ?? 'OWNER' }}</small
        >
      </div>
    </section>

    <div class="home-columns">
      <section class="panel recent-panel">
        <header class="panel-head">
          <div>
            <p class="eyebrow">近笔 · 最近记录</p>
            <h2>最近落笔</h2>
          </div>
          <RouterLink class="text-link" to="/inbox">去收件箱整理 →</RouterLink>
        </header>

        <p v-if="loading && summary === null" class="muted">正在展开卷册…</p>
        <div v-else-if="(summary?.recent.length ?? 0) === 0" class="empty-state">
          <p>卷册尚白，正好落第一笔。</p>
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
              <span>{{ formatDateTime(entry.updatedAt) }} · 第 {{ entry.version }} 稿</span>
            </footer>
          </li>
        </ul>
      </section>

      <aside class="home-aside">
        <section class="panel verse-panel">
          <p class="eyebrow">起居三则</p>
          <h2>收放之间</h2>
          <ol class="ritual-list">
            <li>
              <span class="ritual-num">一</span>
              <div>
                <strong>先落笔，不急着归档</strong>
                <p>念头、见闻、片段先入收件箱，确认后再归入时间轴。</p>
              </div>
            </li>
            <li>
              <span class="ritual-num">二</span>
              <div>
                <strong>时间可粗可细</strong>
                <p>只记得年份也可记下；不确定的时间安静留在「时间待确认」。</p>
              </div>
            </li>
            <li>
              <span class="ritual-num">三</span>
              <div>
                <strong>原件各安其位</strong>
                <p>资料文件存于本地卷册并留校验和，导出时注明是否含原件。</p>
              </div>
            </li>
          </ol>
        </section>

        <section class="panel quiet-panel">
          <p class="eyebrow">边界</p>
          <p class="quiet-text">
            AI 能力保持关闭，数据不出本机；任何外传都需要你逐次、明确地授权。
          </p>
          <span class="seal-inline" aria-hidden="true">静观</span>
        </section>
      </aside>
    </div>
  </div>
</template>
