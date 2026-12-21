<script setup lang="ts">
import { RouterView } from 'vue-router';
</script>

<template>
  <div class="lifeos-shell">
    <header class="topbar">
      <a class="brand" href="/" aria-label="知生 LifeOS 首页">
        <span class="brand-mark">知</span>
        <span>
          <strong>知生</strong>
          <small>LifeOS</small>
        </span>
      </a>
      <span class="environment-badge">工程初始化阶段</span>
    </header>

    <main class="main-content">
      <RouterView />
    </main>

    <footer class="footer">
      <span>知生 · LifeOS</span>
      <span>由自己掌控的一生管理系统</span>
    </footer>
  </div>
</template>
