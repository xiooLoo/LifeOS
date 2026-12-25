<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { RouterLink, RouterView, useRoute, useRouter } from 'vue-router';
import { almanacFor } from '../almanac';
import { fetchDashboard } from '../api';
import { createRequestGate } from '../behavior';
import { MENU_GROUPS, type MenuModule } from '../menu';
import { useAuthStore } from '../stores/auth';
import { useUiStore } from '../stores/ui';
import QuickCaptureDialog from './QuickCaptureDialog.vue';

const auth = useAuthStore();
const ui = useUiStore();
const route = useRoute();
const router = useRouter();
const inboxCount = ref(0);
const searchText = ref('');
const sidebarOpen = ref(false);
const gate = createRequestGate();
let lastWorkspaceId = auth.activeWorkspaceId;

const today = new Date();
const almanac = almanacFor(today);

const visibleGroups = computed(() =>
  MENU_GROUPS.map((group) => ({
    ...group,
    modules: ui.showPlanned
      ? group.modules
      : group.modules.filter((module) => module.status !== 'planned'),
  })).filter((group) => group.modules.length > 0),
);

const themeLabel = computed(() => {
  switch (ui.theme) {
    case 'light':
      return '浅色';
    case 'dark':
      return '深色';
    case 'system':
      return '跟随系统';
  }
});

function moduleTarget(module: MenuModule): string {
  return module.route ?? `/planned/${module.id}`;
}

function isActive(module: MenuModule): boolean {
  return route.path === moduleTarget(module);
}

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
  gate.invalidate();
  inboxCount.value = 0;
  lastWorkspaceId = target.value;
  auth.switchWorkspace(target.value);
  ui.bumpData();
}

function submitSearch(): void {
  const q = searchText.value.trim();
  sidebarOpen.value = false;
  void router.push({ name: 'search', query: q === '' ? {} : { q } });
}

function syncSearchFromRoute(): void {
  searchText.value =
    route.name === 'search' && typeof route.query['q'] === 'string' ? route.query['q'] : '';
}

function cycleTheme(): void {
  const next = ui.theme === 'light' ? 'dark' : ui.theme === 'dark' ? 'system' : 'light';
  ui.setTheme(next);
}

onMounted(() => {
  lastWorkspaceId = auth.activeWorkspaceId;
  syncSearchFromRoute();
  void refreshCount();
});

watch(
  () => [route.fullPath, ui.dataVersion, auth.activeWorkspaceId] as const,
  () => {
    sidebarOpen.value = false;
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
  <div
    class="app-shell"
    :class="{
      'with-assistant': ui.assistantOpen,
      'sidebar-expanded': sidebarOpen,
    }"
  >
    <aside class="sidebar">
      <div class="sidebar-top">
        <RouterLink class="brand" to="/" aria-label="知生 LifeOS 首页">
          <span class="brand-seal" aria-hidden="true">知<em>生</em></span>
          <span class="brand-text">
            <strong>知生</strong>
            <small>知过往，观当下，向未来</small>
          </span>
        </RouterLink>
      </div>

      <nav class="nav" aria-label="主导航">
        <template v-for="group in visibleGroups" :key="group.key">
          <p class="nav-group-title">{{ group.title }}</p>
          <RouterLink
            v-for="module in group.modules"
            :key="module.id"
            :to="moduleTarget(module)"
            class="nav-link"
            :class="{
              active: isActive(module),
              'is-planned': module.status === 'planned',
            }"
            :title="module.summary"
          >
            <span class="nav-label">{{ module.label }}</span>
            <span class="nav-version">{{ module.version }}</span>
            <span v-if="module.id === 'inbox' && inboxCount > 0" class="nav-badge">
              {{ inboxCount }}
            </span>
          </RouterLink>
        </template>

        <p class="nav-group-title">已接入项目</p>
        <RouterLink
          to="/jianwei"
          class="nav-link"
          :class="{ active: route.name === 'jianwei' }"
          title="见微创作工作台（独立项目入口）"
        >
          <span class="nav-label">见微创作</span>
          <span class="nav-version">已接入</span>
        </RouterLink>
        <RouterLink
          to="/jq-quant"
          class="nav-link"
          :class="{ active: route.name === 'jq-quant' }"
          title="量研 Pro · A股短线研究工作台（jq-quant）"
        >
          <span class="nav-label">量研 Pro</span>
          <span class="nav-version">已接入</span>
        </RouterLink>
      </nav>

      <div class="sidebar-note">
        <RouterLink class="sidebar-blueprint" to="/blueprint">
          <span>完整目录与菜单蓝图</span>
          <span aria-hidden="true">→</span>
        </RouterLink>
        <div class="sidebar-toggles">
          <button type="button" class="sidebar-toggle" @click="ui.setShowPlanned(!ui.showPlanned)">
            {{ ui.showPlanned ? '仅显示已实现' : '显示完整目录' }}
          </button>
        </div>
        <p class="sidebar-boundary">数据留存于本机与私有云；AI 默认关闭，外传须逐次授权。</p>
      </div>
    </aside>

    <div class="workspace">
      <header class="topbar">
        <div class="topbar-left">
          <button
            class="icon-btn mobile-nav-btn"
            type="button"
            aria-label="展开或收起菜单"
            @click="sidebarOpen = !sidebarOpen"
          >
            ☰
          </button>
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
            placeholder="全局搜索标题、正文或文件名"
            aria-label="全局搜索"
          />
        </form>

        <div class="topbar-actions">
          <button
            class="btn ghost small"
            type="button"
            :title="`外观主题：${themeLabel}`"
            @click="cycleTheme"
          >
            {{ themeLabel }}
          </button>
          <button
            class="btn ghost small"
            type="button"
            :title="ui.assistantOpen ? '收起 AI 助手面板' : '展开 AI 助手面板'"
            @click="ui.setAssistantOpen(!ui.assistantOpen)"
          >
            {{ ui.assistantOpen ? '收起助手' : 'AI 助手' }}
          </button>
          <button class="btn primary" type="button" @click="ui.openCapture()">＋ 快速记录</button>
          <RouterLink class="topbar-profile" to="/profile" aria-label="我的">
            {{ auth.principal?.displayName ?? 'Owner' }}
          </RouterLink>
        </div>
      </header>

      <main class="page">
        <RouterView />
      </main>

      <footer class="page-footer">
        <span>知生 · 私人生命档案 · 本机留存</span>
        <span>山高水长，慢慢来</span>
      </footer>
    </div>

    <aside v-if="ui.assistantOpen" class="assistant-panel" aria-label="AI 助手面板">
      <div class="assistant-head">
        <div>
          <p class="eyebrow">AI 私人助手 · V0.1</p>
          <h2>静默待启</h2>
        </div>
        <button
          class="icon-btn"
          type="button"
          aria-label="收起 AI 助手面板"
          @click="ui.setAssistantOpen(false)"
        >
          ×
        </button>
      </div>
      <div class="assistant-body">
        <p>
          AI
          能力默认关闭，当前未接入任何模型，也不会上传或索引你的私人资料。核心记录、浏览、检索与导出均可在无
          AI 状态下正常使用。
        </p>
        <p class="assistant-foundation">
          已有基础：packages/model-gateway 类型定义与权限网关约束；后续按 V0.2 / V0.4 分批接入。
        </p>
        <RouterLink class="btn ghost small" to="/planned/ai-assistant">查看模块设计</RouterLink>
        <RouterLink class="btn ghost small" to="/blueprint">查看完整目录</RouterLink>
      </div>
    </aside>

    <QuickCaptureDialog />

    <Transition name="toast">
      <div v-if="ui.toast" class="toast" role="status">{{ ui.toast }}</div>
    </Transition>
  </div>
</template>
