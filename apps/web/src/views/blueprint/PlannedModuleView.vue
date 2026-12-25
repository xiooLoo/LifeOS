<script setup lang="ts">
import { computed } from 'vue';
import { RouterLink, useRoute } from 'vue-router';
import { findModule, groupTitle, statusLabel } from '../../menu';

const route = useRoute();
const moduleId = computed(() =>
  typeof route.params['moduleId'] === 'string' ? route.params['moduleId'] : '',
);
const current = computed(() => findModule(moduleId.value));
</script>

<template>
  <div class="planned-page">
    <template v-if="current">
      <header class="page-head">
        <div>
          <p class="eyebrow">{{ groupTitle(current.group) }} · {{ current.version }}</p>
          <h1>{{ current.label }}</h1>
          <p class="page-lead">{{ current.summary }}</p>
        </div>
        <span class="status-badge" :class="`status-${current.status}`">
          {{ statusLabel(current.status) }}
        </span>
      </header>

      <section class="panel planned-note">
        <h2>当前状态</h2>
        <p>
          本模块按 V2.0
          总设计已纳入完整目录与菜单划分，但具体业务功能尚未开发。本页为设计说明，不是空白占位页面；正式发布时可在「系统设置」中切换为「仅显示已实现模块」。
        </p>
      </section>

      <section v-if="current.foundation" class="panel">
        <h2>已具备的底层基础</h2>
        <p>{{ current.foundation }}</p>
      </section>

      <section v-if="current.nextStep" class="panel">
        <h2>后续建设方向</h2>
        <p>{{ current.nextStep }}</p>
      </section>

      <div class="planned-actions">
        <RouterLink v-if="current.route" class="btn primary" :to="current.route">
          进入已有基础页面
        </RouterLink>
        <RouterLink class="btn ghost" to="/blueprint">查看完整目录蓝图</RouterLink>
        <RouterLink class="btn ghost" to="/">返回生命首页</RouterLink>
      </div>
    </template>

    <template v-else>
      <header class="page-head">
        <div>
          <p class="eyebrow">未知模块</p>
          <h1>未找到模块定义</h1>
          <p class="page-lead">标识「{{ moduleId }}」不在 V2.0 完整菜单中。</p>
        </div>
      </header>
      <div class="planned-actions">
        <RouterLink class="btn primary" to="/blueprint">查看完整目录蓝图</RouterLink>
      </div>
    </template>
  </div>
</template>
