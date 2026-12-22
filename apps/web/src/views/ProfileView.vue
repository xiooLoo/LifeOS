<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import type { AuditEvent } from '../../../../packages/contracts/src/index.ts';
import { ApiError, exportWorkspace, fetchAudit } from '../api';
import { actionLabel, formatBytes, formatDateTime, triggerDownload } from '../format';
import { useAuthStore } from '../stores/auth';
import { useUiStore } from '../stores/ui';

const auth = useAuthStore();
const ui = useUiStore();
const router = useRouter();

const audit = ref<AuditEvent[]>([]);
const loading = ref(true);
const error = ref('');
const exporting = ref(false);

async function loadAudit(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    audit.value = await fetchAudit(50);
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : '加载操作记录失败。';
  } finally {
    loading.value = false;
  }
}

async function exportData(): Promise<void> {
  exporting.value = true;
  error.value = '';
  try {
    const bundle = await exportWorkspace();
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
    const stamp = new Date().toISOString().slice(0, 10);
    triggerDownload(blob, `lifeos-export-${stamp}.json`);
    ui.notify('已生成 JSON 导出文件并开始下载。');
    ui.bumpData();
    await loadAudit();
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : '导出失败。';
  } finally {
    exporting.value = false;
  }
}

async function logout(): Promise<void> {
  const confirmed = window.confirm('确定退出当前账号？本地会话会被立即撤销。');
  if (!confirmed) return;
  await auth.logout();
  await router.replace({ name: 'login' });
}

function metadataSummary(event: AuditEvent): string {
  const entries = Object.entries(event.metadata)
    .filter(([, value]) => typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')
    .map(([key, value]) => `${key}: ${String(value)}`);
  return entries.join(' · ');
}

onMounted(() => {
  void loadAudit();
});

watch(
  () => [ui.dataVersion, auth.activeWorkspaceId],
  () => {
    void loadAudit();
  },
);
</script>

<template>
  <div class="page-stack">
    <header class="page-head">
      <div>
        <p class="eyebrow">ACCOUNT & DATA</p>
        <h1>我的</h1>
        <p class="page-desc">账号、空间、数据导出与最近操作记录。数据只属于你本人。</p>
      </div>
      <button class="btn ghost" type="button" @click="logout">退出登录</button>
    </header>

    <p v-if="error" class="alert error" role="alert">{{ error }}</p>

    <section class="stat-grid two">
      <article class="panel profile-card">
        <p class="eyebrow">PRINCIPAL</p>
        <h2>{{ auth.principal?.displayName ?? 'Owner' }}</h2>
        <dl class="meta-list">
          <div>
            <dt>主体类型</dt>
            <dd>{{ auth.principal?.type ?? 'OWNER' }}</dd>
          </div>
          <div>
            <dt>主体 ID</dt>
            <dd class="mono">{{ auth.principal?.id.slice(0, 8) }}…</dd>
          </div>
          <div>
            <dt>会话有效期</dt>
            <dd>{{ auth.session ? formatDateTime(auth.session.expiresAt) : '—' }}</dd>
          </div>
        </dl>
      </article>

      <article class="panel profile-card">
        <p class="eyebrow">DATA OWNERSHIP</p>
        <h2>数据导出</h2>
        <p class="muted">
          导出当前空间的记录与文档元数据为 JSON（原始文件可逐个从资料库下载）。每次导出都会写入操作记录。
        </p>
        <button class="btn primary" type="button" :disabled="exporting" @click="exportData">
          {{ exporting ? '正在生成…' : '导出当前空间（JSON）' }}
        </button>
        <p class="tiny-note">本地保险库目录：<code>$HOME/.cache/lifeos/data/storage</code></p>
      </article>
    </section>

    <section class="panel">
      <header class="panel-head">
        <div>
          <p class="eyebrow">WORKSPACES</p>
          <h2>我的空间</h2>
        </div>
        <span class="section-count">{{ auth.workspaces.length }}</span>
      </header>
      <ul class="workspace-list">
        <li v-for="space in auth.workspaces" :key="space.id" :class="{ active: space.id === auth.activeWorkspaceId }">
          <div>
            <strong>{{ space.name }}</strong>
            <span class="muted">{{ space.workspaceType }} · {{ space.role }}</span>
          </div>
          <span v-if="space.id === auth.activeWorkspaceId" class="chip">当前空间</span>
        </li>
      </ul>
    </section>

    <section class="panel">
      <header class="panel-head">
        <div>
          <p class="eyebrow">AUDIT TRAIL</p>
          <h2>最近操作记录</h2>
        </div>
        <span class="section-count">{{ audit.length }}</span>
      </header>
      <p v-if="loading" class="muted">正在加载操作记录…</p>
      <div v-else-if="audit.length === 0" class="empty-state compact">
        <p>还没有操作记录。创建、编辑、归档、上传、下载与导出都会记录在这里。</p>
      </div>
      <ul v-else class="audit-list">
        <li v-for="event in audit" :key="event.id">
          <span class="audit-dot" aria-hidden="true"></span>
          <div class="audit-main">
            <strong>{{ actionLabel(event.action) }}</strong>
            <span class="muted">
              {{ event.resourceType }}
              <template v-if="event.resourceId"> · {{ event.resourceId.slice(0, 8) }}</template>
              <template v-if="metadataSummary(event)"> · {{ metadataSummary(event) }}</template>
            </span>
          </div>
          <time class="muted">{{ formatDateTime(event.createdAt) }}</time>
        </li>
      </ul>
    </section>

    <section class="panel security-note">
      <p class="eyebrow">SECURITY</p>
      <h2>边界说明</h2>
      <ul class="spec-list">
        <li>所有业务记录都经过会话认证、CSRF 校验、工作空间成员校验与数据库行级安全（RLS）。</li>
        <li>密码只以 Argon2id PHC 哈希存储；会话 Cookie 仅保存随机令牌，服务端只存其 SHA-256 哈希。</li>
        <li>文件 MIME 由内容嗅探确定，下载时强制 <code>Content-Disposition: attachment</code> 与 <code>X-Content-Type-Options: nosniff</code>。</li>
        <li>AI 能力保持关闭；本版本未接入任何外部模型或网络上传。</li>
      </ul>
      <p class="tiny-note">存储上限：单文件 5 MB；当前导出/列表上限 500 条记录。</p>
    </section>
  </div>
</template>
