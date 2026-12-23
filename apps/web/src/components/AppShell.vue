<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import { RouterLink, RouterView, useRoute, useRouter } from 'vue-router';
import { almanacFor } from '../almanac';
import { fetchDashboard } from '../api';
import { createRequestGate } from '../behavior';
import { useAuthStore } from '../stores/auth';
import { useUiStore } from '../stores/ui';
import QuickCaptureDialog from './QuickCaptureDialog.vue';

const auth = useAuthStore();
const ui = useUiStore();
const route = useRoute();
const router = useRouter();
const inboxCount = ref(0);
const searchText = ref('');
const runtimeLabel = '本机秘藏 · AI 默认关闭';
const gate = createRequestGate();
let lastWorkspaceId = auth.activeWorkspaceId;

const today = new Date();
const almanac = almanacFor(today);

const navGroups = [
  {
    title: '卷一 · 起居',
    items: [
      { name: 'home', label: '生命首页', path: '/', glyph: '首' },
      { name: 'inbox', label: '统一收件箱', path: '/inbox', glyph: '笺' },
      { name: 'timeline', label: '生命时间轴', path: '/timeline', glyph: '卷' },
    ],
  },
  {
    title: '卷二 · 寻访',
    items: [
      { name: 'search', label: '全局搜索', path: '/search', glyph: '寻' },
      { name: 'documents', label: '资料库', path: '/documents', glyph: '藏' },
    ],
  },
  {
    title: '卷三 · 己身',
    items: [{ name: 'profile', label: '我的', path: '/profile', glyph: '己' }],
  },
  {
    title: '卷四 · 见微',
    items: [{ name: 'jianwei', label: '见微创作', path: '/jianwei', glyph: '微' }],
  },
] as const;

async function refreshCount(): Promise<void> {
  const ticket = gate.begin(auth.activeWorkspaceId);
  try {
    const summary = await fetchDashboard();
    if (!gate.isCurrent(ticket, auth.activeWorkspaceId)) {
      return;
    }
    inboxCount.value = summary.inboxCount;
  } catch {
    // Keep the previous badge count when the API is temporarily unavailable.
  }
}

function onWorkspaceChange(event: Event): void {
  const target = event.target as HTMLSelectElement;
  if (target.value === auth.activeWorkspaceId) {
    return;
  }
  // Invalidate in-flight requests and clear derived counts before switching so
  // stale responses from the previous workspace can never be displayed.
  gate.invalidate();
  inboxCount.value = 0;
  lastWorkspaceId = target.value;
  auth.switchWorkspace(target.value);
  ui.bumpData();
}

function submitSearch(): void {
  const q = searchText.value.trim();
  void router.push({ name: 'search', query: q === '' ? {} : { q } });
}

function syncSearchFromRoute(): void {
  searchText.value =
    route.name === 'search' && typeof route.query['q'] === 'string' ? route.query['q'] : '';
}

onMounted(() => {
  lastWorkspaceId = auth.activeWorkspaceId;
  syncSearchFromRoute();
  void refreshCount();
});

watch(
  () => [route.fullPath, ui.dataVersion, auth.activeWorkspaceId] as const,
  () => {
    if (auth.activeWorkspaceId !== lastWorkspaceId) {
      gate.invalidate();
      inboxCount.value = 0;
      lastWorkspaceId = auth.activeWorkspaceId;
    }
    syncSearchFromRoute();
    void refreshCount();
  },
);
</script>

<template>
  <div class="app-shell">
    <aside class="sidebar">
      <RouterLink class="brand" to="/" aria-label="知生 LifeOS 首页">
        <span class="brand-seal" aria-hidden="true">知<em>生</em></span>
        <span class="brand-text">
          <strong>知生</strong>
          <small>一纸一墨 · 收好此生</small>
        </span>
      </RouterLink>

      <p class="sidebar-motto">观照日常，落笔成卷；<br />不疾不徐，自有山河。</p>

      <nav class="nav" aria-label="主导航">
        <template v-for="group in navGroups" :key="group.title">
          <p class="nav-group-title">{{ group.title }}</p>
          <RouterLink
            v-for="item in group.items"
            :key="item.name"
            :to="item.path"
            class="nav-link"
            :class="{ active: route.name === item.name }"
          >
            <span class="nav-glyph" aria-hidden="true">{{ item.glyph }}</span>
            <span class="nav-label">{{ item.label }}</span>
            <span v-if="item.name === 'inbox' && inboxCount > 0" class="nav-badge">{{
              inboxCount
            }}</span>
          </RouterLink>
        </template>
      </nav>

      <div class="sidebar-note">
        <svg
          class="sidebar-mountains"
          viewBox="0 0 240 84"
          aria-hidden="true"
          preserveAspectRatio="none"
        >
          <path
            d="M0 70 C28 52 44 40 66 48 C86 55 98 30 122 34 C146 38 158 58 182 50 C202 43 220 30 240 36 L240 84 L0 84 Z"
            fill="currentColor"
            opacity="0.16"
          />
          <path
            d="M0 78 C34 66 58 56 82 62 C108 68 126 48 150 54 C174 60 198 72 240 62 L240 84 L0 84 Z"
            fill="currentColor"
            opacity="0.24"
          />
        </svg>
        <strong>私人生命档案</strong>
        <p>数据藏于本机数据库与本地卷册；<br />AI 能力保持关闭，外传须逐次授权。</p>
        <span class="pill-muted">{{ runtimeLabel }}</span>
      </div>
    </aside>

    <div class="workspace">
      <header class="topbar">
        <div class="topbar-left">
          <span class="mobile-brand">知生 · LifeOS</span>
          <label class="workspace-select">
            <span class="workspace-select-label">所居空间</span>
            <select
              :value="auth.activeWorkspaceId"
              aria-label="当前空间"
              @change="onWorkspaceChange"
            >
              <option v-for="item in auth.workspaces" :key="item.id" :value="item.id">
                {{ item.name }}
              </option>
            </select>
          </label>
        </div>

        <div class="topbar-date" aria-hidden="true">
          {{ almanac.season }} · {{ almanac.solarTerm }} · {{ almanac.monthAlias }}
        </div>

        <form class="topbar-search" role="search" @submit.prevent="submitSearch">
          <span class="search-mark" aria-hidden="true">寻</span>
          <input
            v-model="searchText"
            type="search"
            placeholder="搜索标题、正文或文件名"
            aria-label="全局搜索"
          />
        </form>

        <button class="btn primary" type="button" @click="ui.openCapture()">＋ 快速记录</button>
      </header>

      <main class="page">
        <RouterView />
      </main>

      <footer class="page-footer">
        <span>知生 · 私人生命档案 · 本机留存</span>
        <span>山高水长，慢慢来</span>
      </footer>
    </div>

    <QuickCaptureDialog />

    <Transition name="toast">
      <div v-if="ui.toast" class="toast" role="status">{{ ui.toast }}</div>
    </Transition>
  </div>
</template>
