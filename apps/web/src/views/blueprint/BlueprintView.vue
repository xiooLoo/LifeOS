<script setup lang="ts">
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import { MENU_GROUPS, statusLabel, type MenuModule } from '../../menu';

const stats = computed(() => {
  const all = MENU_GROUPS.flatMap((group) => group.modules);
  return {
    total: all.length,
    groups: MENU_GROUPS.length,
    ready: all.filter((module) => module.status === 'ready').length,
    partial: all.filter((module) => module.status === 'partial').length,
    planned: all.filter((module) => module.status === 'planned').length,
  };
});

function targetOf(module: MenuModule): string {
  return module.route ?? `/planned/${module.id}`;
}

function linkLabel(module: MenuModule): string {
  return module.route ? '进入现有页面' : '查看设计说明';
}
</script>

<template>
  <div class="blueprint-page">
    <header class="page-head">
      <div>
        <p class="eyebrow">知生 · LifeOS · V2.0 信息架构</p>
        <h1>完整目录与菜单蓝图</h1>
        <p class="page-lead">
          依据《第二阶段：产品需求与工程架构设计 V2.0》2.1
          完整系统菜单。此页用于确认整体目录结构与模块划分；按设计约定，正式发布时侧边栏仅显示已实现模块，不展示空白占位页面。
        </p>
      </div>
      <RouterLink class="btn ghost small" to="/settings">显示偏好</RouterLink>
    </header>

    <section class="blueprint-stats" aria-label="模块统计">
      <div class="blueprint-stat">
        <strong>{{ stats.groups }}</strong>
        <span>一级分组</span>
      </div>
      <div class="blueprint-stat">
        <strong>{{ stats.total }}</strong>
        <span>规划菜单项</span>
      </div>
      <div class="blueprint-stat">
        <strong class="tone-ready">{{ stats.ready }}</strong>
        <span>已实现</span>
      </div>
      <div class="blueprint-stat">
        <strong class="tone-partial">{{ stats.partial }}</strong>
        <span>部分实现</span>
      </div>
      <div class="blueprint-stat">
        <strong class="tone-planned">{{ stats.planned }}</strong>
        <span>规划中</span>
      </div>
    </section>

    <section
      v-for="(group, index) in MENU_GROUPS"
      :key="group.key"
      class="blueprint-group panel"
      :aria-label="group.title"
    >
      <div class="blueprint-group-head">
        <div>
          <p class="eyebrow">分组 {{ String(index + 1).padStart(2, '0') }}</p>
          <h2>{{ group.title }}</h2>
          <p class="blueprint-group-sub">{{ group.subtitle }}</p>
        </div>
        <span class="section-count">{{ group.modules.length }} 项</span>
      </div>

      <ul class="blueprint-list">
        <li v-for="module in group.modules" :key="module.id" class="blueprint-item">
          <div class="blueprint-item-top">
            <RouterLink :to="targetOf(module)" class="blueprint-item-name">
              {{ module.label }}
            </RouterLink>
            <span class="version-tag">{{ module.version }}</span>
            <span class="status-badge" :class="`status-${module.status}`">
              {{ statusLabel(module.status) }}
            </span>
            <RouterLink :to="targetOf(module)" class="blueprint-item-link">
              {{ linkLabel(module) }} →
            </RouterLink>
          </div>
          <p class="blueprint-item-desc">{{ module.summary }}</p>
          <p v-if="module.foundation" class="blueprint-item-foundation">
            已有基础：{{ module.foundation }}
          </p>
        </li>
      </ul>
    </section>
  </div>
</template>
