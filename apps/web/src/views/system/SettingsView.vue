<script setup lang="ts">
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import { MENU_GROUPS, statusLabel } from '../../menu';
import { useUiStore } from '../../stores/ui';

const ui = useUiStore();
const themes = [
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' },
  { value: 'system', label: '跟随系统' },
] as const;

const summary = computed(() => {
  const all = MENU_GROUPS.flatMap((group) => group.modules);
  return {
    total: all.length,
    ready: all.filter((module) => module.status === 'ready').length,
    partial: all.filter((module) => module.status === 'partial').length,
    planned: all.filter((module) => module.status === 'planned').length,
  };
});
</script>

<template>
  <div class="settings-page">
    <header class="page-head">
      <div>
        <p class="eyebrow">智能与系统 · V0.1</p>
        <h1>系统设置</h1>
        <p class="page-lead">
          当前仅提供外观与信息架构显示偏好；模块业务功能尚未开发，整体划分可在蓝图中逐项确认。
        </p>
      </div>
      <RouterLink class="btn ghost small" to="/blueprint">完整目录蓝图</RouterLink>
    </header>

    <section class="panel">
      <h2>外观主题</h2>
      <p class="settings-hint">遵循 V2.0 UI 规范：松石绿主色、浅色底、深色底与跟随系统。</p>
      <div class="settings-options" role="group" aria-label="外观主题">
        <button
          v-for="item in themes"
          :key="item.value"
          type="button"
          class="settings-option"
          :class="{ selected: ui.theme === item.value }"
          @click="ui.setTheme(item.value)"
        >
          {{ item.label }}
        </button>
      </div>
    </section>

    <section class="panel">
      <h2>菜单显示范围</h2>
      <p class="settings-hint">
        完整结构用于本次目录确认；正式发布时可切换为仅显示已实现模块，不展示空白占位页面。
      </p>
      <div class="settings-options" role="group" aria-label="菜单显示范围">
        <button
          type="button"
          class="settings-option"
          :class="{ selected: ui.showPlanned }"
          @click="ui.setShowPlanned(true)"
        >
          显示完整目录（含规划中）
        </button>
        <button
          type="button"
          class="settings-option"
          :class="{ selected: !ui.showPlanned }"
          @click="ui.setShowPlanned(false)"
        >
          仅显示已实现模块
        </button>
      </div>
    </section>

    <section class="panel">
      <h2>右侧 AI 助手面板</h2>
      <p class="settings-hint">
        按 V2.0 布局预留右侧可收起面板；AI 能力默认关闭，未接入任何模型，不上传资料。
      </p>
      <div class="settings-options" role="group" aria-label="AI 助手面板">
        <button
          type="button"
          class="settings-option"
          :class="{ selected: ui.assistantOpen }"
          @click="ui.setAssistantOpen(true)"
        >
          展开
        </button>
        <button
          type="button"
          class="settings-option"
          :class="{ selected: !ui.assistantOpen }"
          @click="ui.setAssistantOpen(false)"
        >
          收起
        </button>
      </div>
    </section>

    <section class="panel">
      <h2>模块划分现状</h2>
      <p class="settings-hint">
        共 {{ summary.total }} 项规划菜单：已实现 {{ summary.ready }}、部分实现
        {{ summary.partial }}、规划中 {{ summary.planned }}。
      </p>
      <div class="settings-groups">
        <div v-for="group in MENU_GROUPS" :key="group.key" class="settings-group-row">
          <div>
            <strong>{{ group.title }}</strong>
            <span class="settings-group-count">{{ group.modules.length }} 项</span>
          </div>
          <div class="settings-group-tags">
            <span
              v-for="module in group.modules"
              :key="module.id"
              class="status-badge"
              :class="`status-${module.status}`"
              :title="`${module.label} · ${module.version}`"
            >
              {{ module.label }} · {{ statusLabel(module.status) }}
            </span>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>
