<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import { RouterLink, RouterView, useRoute, useRouter } from 'vue-router';
import { fetchDashboard } from '../api';
import { useAuthStore } from '../stores/auth';
import { useUiStore } from '../stores/ui';
import QuickCaptureDialog from './QuickCaptureDialog.vue';

const auth = useAuthStore();
const ui = useUiStore();
const route = useRoute();
const router = useRouter();
const inboxCount = ref(0);
const searchText = ref('');
const runtimeLabel = '本地实例 · AI 已关闭';

const navItems = [
  { name: 'home', label: '生命首页', path: '/', glyph: '◉' },
  { name: 'inbox', label: '统一收件箱', path: '/inbox', glyph: '◇' },
  { name: 'timeline', label: '生命时间轴', path: '/timeline', glyph: '│' },
  { name: 'search', label: '全局搜索', path: '/search', glyph: '⌕' },
  { name: 'documents', label: '资料库', path: '/documents', glyph: '▤' },
  { name: 'profile', label: '我的', path: '/profile', glyph: '☺' },
] as const;

async function refreshCount(): Promise<void> {
  try {
    const summary = await fetchDashboard();
    inboxCount.value = summary.inboxCount;
  } catch {
    // Keep the previous badge count when the API is temporarily unavailable.
  }
}

function onWorkspaceChange(event: Event): void {
  const target = event.target as HTMLSelectElement;
  auth.switchWorkspace(target.value);
  ui.bumpData();
}

function submitSearch(): void {
  const q = searchText.value.trim();
  void router.push({ name: 'search', query: q === '' ? {} : { q } });
}

function syncSearchFromRoute(): void {
  searchText.value = route.name === 'search' && typeof route.query['q'] === 'string' ? route.query['q'] : '';
}

onMounted(() => {
  syncSearchFromRoute();
  void refreshCount();
});

watch(() => [route.fullPath, ui.dataVersion], () => {
  syncSearchFromRoute();
  void refreshCount();
});
</script>

<template>
  <div class="app-shell">
    <aside class="sidebar">
      <RouterLink class="brand" to="/" aria-label="知生 LifeOS 首页">
        <span class="brand-seal">知</span>
        <span class="brand-text">
          <strong>知生</strong>
          <small>LifeOS</small>
        </span>
      </RouterLink>

      <nav class="nav" aria-label="主导航">
        <RouterLink
          v-for="item in navItems"
          :key="item.name"
          :to="item.path"
          class="nav-link"
          :class="{ active: route.name === item.name }"
        >
          <span class="nav-glyph" aria-hidden="true">{{ item.glyph }}</span>
          <span>{{ item.label }}</span>
          <span v-if="item.name === 'inbox' && inboxCount > 0" class="nav-badge">{{ inboxCount }}</span>
        </RouterLink>
      </nav>

      <div class="sidebar-note">
        <strong>私人生命档案</strong>
        <p>数据保存在本机数据库与本地文件库；<br />AI 能力默认关闭，外传需显式授权。</p>
        <span class="pill-muted">{{ runtimeLabel }}</span>
      </div>
    </aside>

    <div class="workspace">
      <header class="topbar">
        <div class="topbar-left">
          <span class="mobile-brand">知生 · LifeOS</span>
          <label class="workspace-select">
            <span class="visually-hidden">当前空间</span>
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

        <form class="topbar-search" role="search" @submit.prevent="submitSearch">
          <span aria-hidden="true">⌕</span>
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
    </div>

    <QuickCaptureDialog />

    <Transition name="toast">
      <div v-if="ui.toast" class="toast" role="status">{{ ui.toast }}</div>
    </Transition>
  </div>
</template>
