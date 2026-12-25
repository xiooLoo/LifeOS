<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import type { AuditEvent } from '../../../../../packages/contracts/src/index.ts';
import { ApiError, exportWorkspace, fetchAudit } from '../../api';
import {
  createExportGate,
  createRequestGate,
  exportOutcomeApplies,
  exportSessionKey,
} from '../../behavior';
import { actionLabel, formatDateTime, triggerDownload } from '../../format';
import { useAuthStore } from '../../stores/auth';
import { useUiStore } from '../../stores/ui';

const auth = useAuthStore();
const ui = useUiStore();
const router = useRouter();
const gate = createRequestGate();
const exportGate = createExportGate();
let lastWorkspaceId = auth.activeWorkspaceId;

const audit = ref<AuditEvent[]>([]);
const loading = ref(true);
const error = ref('');
const message = ref('');
const exporting = ref(false);
const exportDialogOpen = ref(false);
const exportScope = ref<'METADATA_ONLY' | 'METADATA_AND_ORIGINALS'>('METADATA_ONLY');
const exportError = ref('');
const loggingOut = ref(false);

async function loadAudit(): Promise<void> {
  const ticket = gate.begin(auth.activeWorkspaceId);
  loading.value = true;
  error.value = '';
  try {
    const events = await fetchAudit(50);
    if (!gate.isCurrent(ticket, auth.activeWorkspaceId)) {
      return;
    }
    audit.value = events;
  } catch (caught) {
    if (!gate.isCurrent(ticket, auth.activeWorkspaceId)) {
      return;
    }
    error.value = caught instanceof ApiError ? caught.message : '加载操作记录失败。';
  } finally {
    if (gate.isCurrent(ticket, auth.activeWorkspaceId)) {
      loading.value = false;
    }
  }
}

function openExportDialog(): void {
  exportScope.value = 'METADATA_ONLY';
  exportError.value = '';
  message.value = '';
  exportDialogOpen.value = true;
}

function closeExportDialog(): void {
  if (!exporting.value) {
    exportDialogOpen.value = false;
  }
}

function currentExportOrigin(): { workspaceId: string; sessionKey: string } {
  return {
    workspaceId: auth.activeWorkspaceId,
    sessionKey: exportSessionKey(auth.session),
  };
}

function isExportStillCurrent(ticket: ReturnType<typeof exportGate.begin>): boolean {
  return exportOutcomeApplies(exportGate, ticket, currentExportOrigin());
}

async function confirmExport(): Promise<void> {
  const includeOriginals = exportScope.value === 'METADATA_AND_ORIGINALS';
  const ticket = exportGate.begin(currentExportOrigin());
  exporting.value = true;
  exportError.value = '';
  try {
    const bundle = await exportWorkspace({ includeOriginals });
    // A late response after switching workspace (including A→B→A), logging
    // out, or leaving the page must not create a Blob, download or notify.
    if (!isExportStillCurrent(ticket)) {
      return;
    }
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
    const stamp = new Date().toISOString().slice(0, 10);
    const suffix = includeOriginals ? 'with-originals' : 'metadata-only';
    triggerDownload(blob, `lifeos-export-${suffix}-${stamp}.json`);
    exportDialogOpen.value = false;
    const manifest = bundle.manifest;
    message.value = `已生成${manifest.originalsIncluded ? '含原件' : '仅元数据'}导出：${manifest.counts.entries} 条记录、${manifest.counts.documents} 份资料；已附完整性校验清单，导出不包含系统备份。`;
    ui.notify('已生成导出文件并开始下载。');
    ui.bumpData();
    await loadAudit();
  } catch (caught) {
    if (isExportStillCurrent(ticket)) {
      exportError.value = caught instanceof ApiError ? caught.message : '导出失败，未生成文件。';
    }
  } finally {
    if (isExportStillCurrent(ticket)) {
      exporting.value = false;
    }
  }
}

async function logout(): Promise<void> {
  const confirmed = window.confirm('确定退出当前账号？');
  if (!confirmed) {
    return;
  }
  loggingOut.value = true;
  error.value = '';
  try {
    const result = await auth.logout();
    if (!result.ok) {
      error.value = result.message;
      ui.notify(result.message);
      return;
    }
    ui.notify(result.message);
    await router.replace({ name: 'login' });
  } finally {
    loggingOut.value = false;
  }
}

function metadataSummary(event: AuditEvent): string {
  const entries = Object.entries(event.metadata)
    .filter(
      ([, value]) =>
        typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean',
    )
    .map(([key, value]) => `${key}: ${String(value)}`);
  return entries.join(' · ');
}

onMounted(() => {
  lastWorkspaceId = auth.activeWorkspaceId;
  void loadAudit();
});

onBeforeUnmount(() => {
  gate.invalidate();
  exportGate.invalidate();
});

watch(
  () => [ui.dataVersion, auth.activeWorkspaceId] as const,
  () => {
    if (auth.activeWorkspaceId !== lastWorkspaceId) {
      lastWorkspaceId = auth.activeWorkspaceId;
      gate.invalidate();
      exportGate.invalidate();
      audit.value = [];
      error.value = '';
      message.value = '';
      exportError.value = '';
      exportDialogOpen.value = false;
      exporting.value = false;
    }
    void loadAudit();
  },
);

watch(
  () => auth.session,
  (next, previous) => {
    if (previous !== null && next?.csrfToken !== previous.csrfToken) {
      exportGate.invalidate();
      exportDialogOpen.value = false;
      exporting.value = false;
    }
  },
);
</script>

<template>
  <div class="page-stack">
    <header class="page-head">
      <div>
        <p class="eyebrow">卷三 · 己身 · 我的</p>
        <h1>我的</h1>
        <p class="page-desc">账号、空间、数据导出与最近行止。此间所藏，只属于你本人。</p>
      </div>
      <button class="btn ghost" type="button" :disabled="loggingOut" @click="logout">
        退出登录
      </button>
    </header>

    <p v-if="error" class="alert error" role="alert">{{ error }}</p>
    <p v-if="message" class="alert calm" role="status">{{ message }}</p>

    <section class="stat-grid two">
      <article class="panel profile-card">
        <p class="eyebrow">持卷之人</p>
        <h2>{{ auth.principal?.displayName ?? 'Owner' }}</h2>
        <dl class="meta-list">
          <div>
            <dt>主体类型</dt>
            <dd>{{ auth.principal?.type ?? 'OWNER' }}</dd>
          </div>
          <div>
            <dt>主体编号</dt>
            <dd class="mono">{{ auth.principal?.id.slice(0, 8) }}…</dd>
          </div>
          <div>
            <dt>会话有效期</dt>
            <dd>{{ auth.session ? formatDateTime(auth.session.expiresAt) : '—' }}</dd>
          </div>
        </dl>
      </article>

      <article class="panel profile-card export-card">
        <p class="eyebrow">携带 · 数据导出</p>
        <h2>导出当前空间</h2>
        <p class="muted">
          导出基于一致快照分批读取全部记录与资料，不限条数，并附完整性校验清单。每次导出需明确确认，确认后会写入操作记录。
        </p>
        <ul class="scope-list">
          <li><strong>仅元数据</strong>：记录、资料目录与校验清单，不含原件。</li>
          <li>
            <strong>含原件</strong>：逐个复核保险库原件的 SHA-256
            后随包附上，任一校验失败则整次导出中止。
          </li>
          <li><strong>不含备份</strong>：导出文件不是数据库或系统的完整备份。</li>
        </ul>
        <button class="btn primary" type="button" :disabled="exporting" @click="openExportDialog">
          导出数据…
        </button>
        <p class="tiny-note">
          原件存放位置由服务端 <code>LIFEOS_STORAGE_ROOT</code> 决定：本机默认位于运行用户主目录下的
          <code>.cache/lifeos/data/storage</code>；Docker
          部署时位于容器挂载的数据卷。请以服务端配置与部署卷为准，不要按界面路径自行复制。
        </p>
      </article>
    </section>

    <section class="panel">
      <header class="panel-head">
        <div>
          <p class="eyebrow">所居之处</p>
          <h2>我的空间</h2>
        </div>
        <span class="section-count">{{ auth.workspaces.length }}</span>
      </header>
      <ul class="workspace-list">
        <li
          v-for="space in auth.workspaces"
          :key="space.id"
          :class="{ active: space.id === auth.activeWorkspaceId }"
        >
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
          <p class="eyebrow">行止留痕</p>
          <h2>最近操作记录</h2>
        </div>
        <span class="section-count">{{ audit.length }}</span>
      </header>
      <p v-if="loading" class="muted">正在翻阅操作记录…</p>
      <div v-else-if="audit.length === 0" class="empty-state compact">
        <p>尚无行止留痕。记录、修订、归档、上传、下载与导出都会记在这里。</p>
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
      <p class="eyebrow">分寸 · 边界说明</p>
      <h2>边界与分寸</h2>
      <ul class="spec-list">
        <li>
          所有业务读写、统计、搜索、下载、审计与导出都经过统一权限策略判定（对象、动作、用途、敏感上限、拒绝优先、撤销与过期）；未授权主体默认拒绝。
        </li>
        <li>
          密码仅以 Argon2id 哈希存储；会话 Cookie 只保存随机令牌，服务端仅存其 SHA-256
          摘要。退出失败时会明确提示，不会宣称服务端会话已撤销。
        </li>
        <li>
          资料类型由内容嗅探确定，下载强制 <code>Content-Disposition: attachment</code> 与
          <code>X-Content-Type-Options: nosniff</code>。
        </li>
        <li>AI 能力保持关闭，本版本未接入任何外部模型，也不会上传你的资料。</li>
      </ul>
      <p class="tiny-note">
        存储上限：单件资料 5 MB；列表、搜索与导出均使用稳定游标分批遍历，不再有 500
        条截断。就绪检查会实际探测数据库与保险库是否可用。
      </p>
    </section>

    <div v-if="exportDialogOpen" class="dialog-backdrop" @click.self="closeExportDialog()">
      <section class="dialog" role="dialog" aria-modal="true" aria-labelledby="export-title">
        <header class="dialog-head">
          <div>
            <p class="eyebrow">确认 · 数据导出</p>
            <h2 id="export-title">选择导出范围</h2>
          </div>
          <button
            class="icon-btn"
            type="button"
            aria-label="关闭"
            :disabled="exporting"
            @click="closeExportDialog()"
          >
            ×
          </button>
        </header>
        <div class="form">
          <label class="scope-option" :class="{ active: exportScope === 'METADATA_ONLY' }">
            <input v-model="exportScope" type="radio" value="METADATA_ONLY" :disabled="exporting" />
            <span>
              <strong>仅元数据（不含原件）</strong>
              <small
                >包含全部记录、资料目录、JSONL / Markdown / CSV
                视图与校验清单；文件较小，便于查看与迁移。</small
              >
            </span>
          </label>
          <label class="scope-option" :class="{ active: exportScope === 'METADATA_AND_ORIGINALS' }">
            <input
              v-model="exportScope"
              type="radio"
              value="METADATA_AND_ORIGINALS"
              :disabled="exporting"
            />
            <span>
              <strong>元数据与原件</strong>
              <small
                >在元数据基础上逐个读取本地保险库原件，并按 SHA-256
                复核；包体较大，耗时更长。</small
              >
            </span>
          </label>
          <p class="form-tip">
            导出不包含系统或数据库备份，也不能替代备份与恢复演练。确认后将读取当前空间的一致快照并记入操作记录。
          </p>
          <p v-if="exportError" class="form-error" role="alert">{{ exportError }}</p>
          <footer class="dialog-foot">
            <button
              class="btn ghost"
              type="button"
              :disabled="exporting"
              @click="closeExportDialog()"
            >
              取消
            </button>
            <button class="btn primary" type="button" :disabled="exporting" @click="confirmExport">
              {{ exporting ? '正在编织导出包…' : '确认并导出' }}
            </button>
          </footer>
        </div>
      </section>
    </div>
  </div>
</template>
