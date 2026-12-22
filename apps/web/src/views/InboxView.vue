<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import type { EntrySummary } from '../../../../packages/contracts/src/index.ts';
import { ApiError, archiveEntry, deleteEntry, fetchEntries, updateEntry } from '../api';
import { entryDateForInput, formatDateTime, formatEntryTime, sensitivityLabel } from '../format';
import { useAuthStore } from '../stores/auth';
import { useUiStore } from '../stores/ui';

const auth = useAuthStore();
const ui = useUiStore();
const entries = ref<EntrySummary[]>([]);
const loading = ref(true);
const error = ref('');
const busyId = ref('');

const editing = ref<EntrySummary | null>(null);
const editTitle = ref('');
const editBody = ref('');
const editDate = ref('');
const editSensitivity = ref<1 | 2 | 3>(2);
const editError = ref('');
const saving = ref(false);

async function load(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    entries.value = await fetchEntries({ status: 'INBOX' });
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : '加载收件箱失败。';
  } finally {
    loading.value = false;
  }
}

function openEdit(entry: EntrySummary): void {
  editing.value = entry;
  editTitle.value = entry.title;
  editBody.value = entry.body;
  editDate.value = entryDateForInput(entry.time);
  editSensitivity.value = entry.sensitivity === 1 || entry.sensitivity === 3 ? entry.sensitivity : 2;
  editError.value = '';
}

function closeEdit(): void {
  editing.value = null;
}

async function saveEdit(): Promise<void> {
  const current = editing.value;
  if (current === null) return;
  if (editTitle.value.trim() === '') {
    editError.value = '标题不能为空。';
    return;
  }
  if (editSensitivity.value < current.sensitivity) {
    const confirmed = window.confirm('确认降低此记录的敏感等级？');
    if (!confirmed) return;
  }
  saving.value = true;
  editError.value = '';
  try {
    await updateEntry(current.id, {
      version: current.version,
      title: editTitle.value,
      body: editBody.value,
      date: editDate.value,
      sensitivity: editSensitivity.value,
    });
    editing.value = null;
    ui.notify('修改已保存。');
    ui.bumpData();
    await load();
  } catch (caught) {
    editError.value = caught instanceof ApiError ? caught.message : '保存失败，请稍后再试。';
  } finally {
    saving.value = false;
  }
}

async function archive(entry: EntrySummary): Promise<void> {
  busyId.value = entry.id;
  try {
    await archiveEntry(entry.id, entry.version);
    ui.notify('已归档到生命时间轴。');
    ui.bumpData();
    await load();
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : '归档失败。';
    await load();
  } finally {
    busyId.value = '';
  }
}

async function remove(entry: EntrySummary): Promise<void> {
  const confirmed = window.confirm('删除这条记录？删除后不会显示在收件箱与时间轴中。');
  if (!confirmed) return;
  busyId.value = entry.id;
  try {
    await deleteEntry(entry.id, entry.version);
    ui.notify('已删除。');
    ui.bumpData();
    await load();
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : '删除失败。';
    await load();
  } finally {
    busyId.value = '';
  }
}

onMounted(() => {
  void load();
});

watch(
  () => [ui.dataVersion, auth.activeWorkspaceId],
  () => {
    void load();
  },
);
</script>

<template>
  <div class="page-stack">
    <header class="page-head">
      <div>
        <p class="eyebrow">UNIFIED INBOX</p>
        <h1>统一收件箱</h1>
        <p class="page-desc">先记下来，再慢慢整理。确认归档后，记录会进入生命时间轴。</p>
      </div>
      <button class="btn primary" type="button" @click="ui.openCapture()">＋ 快速记录</button>
    </header>

    <p v-if="error" class="alert error" role="alert">{{ error }}</p>

    <p v-if="loading" class="muted">正在加载收件箱…</p>
    <div v-else-if="entries.length === 0" class="empty-state panel">
      <p>收件箱是空的。无论多小的片段，都可以先放进来。</p>
      <button class="btn primary" type="button" @click="ui.openCapture()">记录一件事</button>
    </div>

    <section v-else class="entry-list">
      <article v-for="entry in entries" :key="entry.id" class="entry-card">
        <header class="entry-card-head">
          <div class="entry-meta">
            <span class="chip">{{ formatEntryTime(entry.time) }}</span>
            <span class="chip soft">{{ sensitivityLabel(entry.sensitivity) }}</span>
            <span class="chip soft">待整理</span>
          </div>
          <span class="version-tag">v{{ entry.version }}</span>
        </header>
        <h2>{{ entry.title }}</h2>
        <p v-if="entry.body !== ''" class="entry-body">{{ entry.body }}</p>
        <footer class="entry-card-foot">
          <span class="muted">更新于 {{ formatDateTime(entry.updatedAt) }}</span>
          <div class="action-row">
            <button
              class="btn primary small"
              type="button"
              :disabled="busyId === entry.id"
              @click="archive(entry)"
            >
              确认归档
            </button>
            <button class="btn ghost small" type="button" @click="openEdit(entry)">编辑</button>
            <button
              class="btn danger small"
              type="button"
              :disabled="busyId === entry.id"
              @click="remove(entry)"
            >
              删除
            </button>
          </div>
        </footer>
      </article>
    </section>

    <div v-if="editing" class="dialog-backdrop" @click.self="closeEdit()">
      <section class="dialog" role="dialog" aria-modal="true" aria-labelledby="edit-title">
        <header class="dialog-head">
          <div>
            <p class="eyebrow">EDIT ENTRY</p>
            <h2 id="edit-title">编辑记录</h2>
          </div>
          <button class="icon-btn" type="button" aria-label="关闭" @click="closeEdit()">×</button>
        </header>
        <form class="form" @submit.prevent="saveEdit">
          <label class="field">
            <span>标题</span>
            <input v-model="editTitle" maxlength="120" required />
          </label>
          <label class="field">
            <span>正文</span>
            <textarea v-model="editBody" rows="5" maxlength="10000" />
          </label>
          <div class="form-row">
            <label class="field">
              <span>发生时间</span>
              <input v-model="editDate" placeholder="2026 / 2026-03 / 2026-03-21，未知可留空" />
            </label>
            <label class="field">
              <span>敏感等级</span>
              <select v-model.number="editSensitivity">
                <option :value="1">S1 内部</option>
                <option :value="2">S2 私人</option>
                <option :value="3">S3 高度敏感</option>
              </select>
            </label>
          </div>
          <p v-if="editError" class="form-error" role="alert">{{ editError }}</p>
          <footer class="dialog-foot">
            <button class="btn ghost" type="button" @click="closeEdit()">取消</button>
            <button class="btn primary" type="submit" :disabled="saving">
              {{ saving ? '保存中…' : '保存修改' }}
            </button>
          </footer>
        </form>
      </section>
    </div>
  </div>
</template>
