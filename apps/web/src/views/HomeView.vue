<script setup lang="ts">
const foundationItems = [
  { title: '人生档案', description: '统一管理人物、事件、地点与重要经历。', state: '待开发' },
  { title: '生命时间轴', description: '以真实时间精度回顾人生经历。', state: '待开发' },
  { title: '统一收件箱', description: '先收集，再由本人确认归档。', state: '待开发' },
  { title: '资料库', description: '保存原始文件、版本与来源。', state: '待开发' },
];
</script>

<template>
  <section class="hero">
    <p class="eyebrow">A PERSONAL LIFE OPERATING SYSTEM</p>
    <h1>让人生有迹可循，<br /><em>让未来始终由自己掌控。</em></h1>
    <p class="hero-copy">
      这里将成为你的个人生命数据中枢。重要经历、知识、创作与决策，
      都可以被长期保存、理解、检索和迁移。
    </p>
    <div class="status-card">
      <span class="status-dot" />
      <div>
        <strong>工程骨架已就绪</strong>
        <p>当前仅创建前端入口与模块边界，尚未连接数据库或 AI 服务。</p>
      </div>
    </div>
  </section>

  <section class="section-heading">
    <div>
      <p class="eyebrow">FOUNDATION</p>
      <h2>生命数据内核</h2>
    </div>
    <span class="section-note">V0.1 · 基础能力规划</span>
  </section>

  <section class="foundation-grid">
    <article v-for="item in foundationItems" :key="item.title" class="foundation-card">
      <div class="card-topline">
        <span class="card-icon" />
        <span class="card-state">{{ item.state }}</span>
      </div>
      <h3>{{ item.title }}</h3>
      <p>{{ item.description }}</p>
    </article>
  </section>
</template>
