<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import type {
  EntrySummary,
  InboxItemRecord,
  LifeEventTime,
} from '../../../../../packages/contracts/src/index.ts';
import {
  ApiError,
  archiveEntry,
  deleteEntry,
  fetchEntries,
  fetchInboxItems,
  reviewInboxItem,
  updateEntry,
} from '../../api';
import {
  buildEntryEditPayload,
  clearEntryTimeStructured,
  createEntryTimeDraft,
  createRequestGate,
  needsSensitivityConfirm,
  updateEntryTimeText,
  type EntryTimeDraft,
} from '../../behavior';
import { formatDateTime, formatEntryTime, sensitivityLabel } from '../../format';
import { useAuthStore } from '../../stores/auth';
import { useUiStore } from '../../stores/ui';

const PAGE_SIZE = 10;

const auth = useAuthStore();
const ui = useUiStore();
const gate = createRequestGate();
let lastWorkspaceId = auth.activeWorkspaceId;

const entries = ref<EntrySummary[]>([]);
const nextCursor = ref<string | null>(null);
const total = ref(0);
const loading = ref(true);
const loadingMore = ref(false);
const error = ref('');
const busyId = ref('');

const editing = ref<EntrySummary | null>(null);
const editTitle = ref('');
const editBody = ref('');
const editDateText = ref('');
const editStructuredTime = ref<LifeEventTime | null>(null);
const editTimeDraft = ref<EntryTimeDraft | null>(null);
const editSensitivity = ref<1 | 2 | 3>(2);
const editError = ref('');
const saving = ref(false);

const inboxItems = ref<InboxItemRecord[]>([]);
const reviewError = ref('');
const reviewBusyId = ref('');
const reviewing = ref<InboxItemRecord | null>(null);
const reviewTitle = ref('');
const reviewBody = ref('');
const reviewDate = ref('');
const reviewSensitivity = ref<1 | 2 | 3>(2);
const reviewSaving = ref(false);

function isPendingReview(status: string): boolean {
  return ['RECEIVED', 'PROCESSING', 'NEEDS_REVIEW'].includes(status);
}

function reviewStatusLabel(status: string): string {
  switch (status) {
    case 'RECEIVED':
      return '待审核';
    case 'PROCESSING':
      return '处理中';
    case 'NEEDS_REVIEW':
      return '需确认';
    case 'ACCEPTED':
      return '已接受';
    case 'REJECTED':
      return '已拒绝';
    case 'FAILED':
      return '失败';
    default:
      return status;
  }
}

async function loadInboxItems(): Promise<void> {
  const ticket = gate.begin(auth.activeWorkspaceId);
  try {
    const items = await fetchInboxItems(100);
    if (!gate.isCurrent(ticket, auth.activeWorkspaceId)) {
      return;
    }
    inboxItems.value = items;
    reviewError.value = '';
  } catch (caught) {
    if (!gate.isCurrent(ticket, auth.activeWorkspaceId)) {
      return;
    }
    reviewError.value = caught instanceof ApiError ? caught.message : '加载收件流失败。';
  }
}

function openReview(item: InboxItemRecord): void {
  reviewing.value = item;
  reviewTitle.value = (item.textContent ?? '').split('\n')[0]?.trim().slice(0, 200) ?? '';
  reviewBody.value = item.textContent ?? '';
  reviewDate.value = '';
  reviewSensitivity.value = 2;
  reviewError.value = '';
}

function closeReview(): void {
  reviewing.value = null;
}

async function confirmAccept(): Promise<void> {
  const item = reviewing.value;
  if (item === null) {
    return;
  }
  if (reviewTitle.value.trim() === '') {
    reviewError.value = '标题不能为空。';
    return;
  }
  reviewSaving.value = true;
  reviewError.value = '';
  try {
    await reviewInboxItem(item.id, {
      decision: 'ACCEPT',
      title: reviewTitle.value,
      body: reviewBody.value,
      ...(reviewDate.value === '' ? {} : { date: reviewDate.value }),
      sensitivity: reviewSensitivity.value,
    });
    reviewing.value = null;
    ui.notify('已接受并转入收件箱，可继续编辑或归档。');
    ui.bumpData();
    await Promise.all([load(true), loadInboxItems()]);
  } catch (caught) {
    reviewError.value = caught instanceof ApiError ? caught.message : '审核失败。';
  } finally {
    reviewSaving.value = false;
  }
}

async function rejectItem(item: InboxItemRecord): Promise<void> {
  const confirmed = window.confirm('拒绝这条待审核收件？原始条目将标记为 REJECTED，不会生成记录。');
  if (!confirmed) {
    return;
  }
  reviewBusyId.value = item.id;
  reviewError.value = '';
  try {
    await reviewInboxItem(item.id, { decision: 'REJECT' });
    ui.notify('已拒绝该条收件。');
    ui.bumpData();
    await loadInboxItems();
  } catch (caught) {
    reviewError.value = caught instanceof ApiError ? caught.message : '审核失败。';
  } finally {
    reviewBusyId.value = '';
  }
}

async function load(reset: boolean): Promise<void> {
  const workspaceId = auth.activeWorkspaceId;
  const cursor = reset ? undefined : (nextCursor.value ?? undefined);
  if (!reset && cursor === undefined) {
    return;
  }
  const ticket = gate.begin(workspaceId);
  if (reset) {
    loading.value = true;
    error.value = '';
    entries.value = [];
    nextCursor.value = null;
    total.value = 0;
  } else {
    loadingMore.value = true;
    error.value = '';
  }
  try {
    const page = await fetchEntries({
      status: 'INBOX',
      limit: PAGE_SIZE,
      ...(cursor === undefined ? {} : { cursor }),
    });
    if (!gate.isCurrent(ticket, auth.activeWorkspaceId)) {
      return;
    }
    entries.value = reset ? page.items : [...entries.value, ...page.items];
    nextCursor.value = page.nextCursor;
    total.value = page.total;
    if (reset) {
      void loadInboxItems();
    }
  } catch (caught) {
    if (!gate.isCurrent(ticket, auth.activeWorkspaceId)) {
      return;
    }
    error.value = caught instanceof ApiError ? caught.message : '加载收件箱失败。';
  } finally {
    if (gate.isCurrent(ticket, auth.activeWorkspaceId)) {
      loading.value = false;
      loadingMore.value = false;
    }
  }
}

function openEdit(entry: EntrySummary): void {
  editing.value = entry;
  editTitle.value = entry.title;
  editBody.value = entry.body;
  // Tracks untouched / modified / cleared so an untouched date round-trips
  // the full original object, including rawText, precision and boundaries.
  const draft = createEntryTimeDraft(entry.time);
  editTimeDraft.value = draft;
  editDateText.value = draft.structured === null ? draft.text : '';
  editStructuredTime.value = draft.structured;
  editSensitivity.value =
    entry.sensitivity === 1 || entry.sensitivity === 3 ? entry.sensitivity : 2;
  editError.value = '';
}

function closeEdit(): void {
  editing.value = null;
  editTimeDraft.value = null;
}

function onDateInput(event: Event): void {
  const target = event.target as HTMLInputElement | null;
  if (target === null) {
    return;
  }
  editDateText.value = target.value;
  if (editTimeDraft.value !== null) {
    editTimeDraft.value = updateEntryTimeText(editTimeDraft.value, target.value);
  }
}

function clearStructuredTime(): void {
  if (editTimeDraft.value !== null) {
    editTimeDraft.value = clearEntryTimeStructured(editTimeDraft.value);
  }
  editStructuredTime.value = null;
  editDateText.value = '';
}

const preservedRawText = computed<string | null>(() => {
  const draft = editTimeDraft.value;
  if (draft === null || draft.touched || draft.structured !== null) {
    return null;
  }
  const original = draft.original;
  return 'rawText' in original && typeof original.rawText === 'string' ? original.rawText : null;
});

function timeLabel(time: LifeEventTime | null): string {
  return time === null ? '' : formatEntryTime(time);
}

async function saveEdit(): Promise<void> {
  const current = editing.value;
  if (current === null) {
    return;
  }
  if (editTitle.value.trim() === '') {
    editError.value = '标题不能为空。';
    return;
  }
  if (needsSensitivityConfirm(current.sensitivity, editSensitivity.value)) {
    const confirmed = window.confirm('确认降低此记录的敏感等级？');
    if (!confirmed) {
      return;
    }
  }
  saving.value = true;
  editError.value = '';
  try {
    const draft = editTimeDraft.value;
    const payload =
      draft !== null
        ? buildEntryEditPayload(current, {
            title: editTitle.value,
            body: editBody.value,
            timeDraft: draft,
            sensitivity: editSensitivity.value,
          })
        : buildEntryEditPayload(current, {
            title: editTitle.value,
            body: editBody.value,
            date: editStructuredTime.value ?? editDateText.value,
            sensitivity: editSensitivity.value,
          });
    await updateEntry(current.id, payload);
    editing.value = null;
    editTimeDraft.value = null;
    ui.notify('修改已保存。');
    ui.bumpData();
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
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : '归档失败。';
    await load(true);
  } finally {
    busyId.value = '';
  }
}

async function remove(entry: EntrySummary): Promise<void> {
  const confirmed = window.confirm('删除这条记录？删除后不会显示在收件箱与时间轴中。');
  if (!confirmed) {
    return;
  }
  busyId.value = entry.id;
  try {
    await deleteEntry(entry.id, entry.version);
    ui.notify('已删除。');
    ui.bumpData();
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : '删除失败。';
    await load(true);
  } finally {
    busyId.value = '';
  }
}

onMounted(() => {
  lastWorkspaceId = auth.activeWorkspaceId;
  void load(true);
});

watch(
  () => [ui.dataVersion, auth.activeWorkspaceId] as const,
  () => {
    if (auth.activeWorkspaceId !== lastWorkspaceId) {
      lastWorkspaceId = auth.activeWorkspaceId;
      gate.invalidate();
      entries.value = [];
      nextCursor.value = null;
      total.value = 0;
      editing.value = null;
      error.value = '';
      busyId.value = '';
      inboxItems.value = [];
      reviewing.value = null;
    }
    void load(true);
  },
);
</script>

<template>
  <div class="page-stack">
    <header class="page-head">
      <div>
        <p class="eyebrow">卷一 · 待理 · 统一收件箱</p>
        <h1>统一收件箱</h1>
        <p class="page-desc">
          先把想到的、遇到的都放进来，不必急着分类。确认归档之后，它才会进入生命时间轴。
        </p>
      </div>
      <button class="btn primary" type="button" @click="ui.openCapture()">＋ 快速记录</button>
    </header>

    <p v-if="error" class="alert error" role="alert">{{ error }}</p>

    <section id="review" class="panel review-panel">
      <header class="panel-head">
        <div>
          <p class="eyebrow">待审核 · 原始收件流</p>
          <h2>收件流审核</h2>
        </div>
        <span class="section-count">
          {{ inboxItems.filter((item) => isPendingReview(item.status)).length }} 待审
        </span>
      </header>
      <p v-if="reviewError" class="alert error" role="alert">{{ reviewError }}</p>
      <p v-if="inboxItems.length === 0" class="muted">
        暂无原始收件流条目。经 API 或连接器导入的资料会先在此等待确认，接受后进入下方收件箱。
      </p>
      <ul v-else class="review-list">
        <li v-for="item in inboxItems" :key="item.id" class="review-item">
          <div class="review-item-head">
            <span class="chip soft">{{ item.inputType }}</span>
            <span v-if="item.sourceId" class="chip">来源：{{ item.sourceId }}</span>
            <span
              class="status-badge"
              :class="{
                'status-ready': item.status === 'ACCEPTED',
                'status-partial': isPendingReview(item.status),
                'status-planned': item.status === 'REJECTED' || item.status === 'FAILED',
              }"
            >
              {{ reviewStatusLabel(item.status) }}
            </span>
            <span class="muted">{{ formatDateTime(item.receivedAt) }}</span>
          </div>
          <p v-if="item.textContent" class="review-item-body">{{ item.textContent }}</p>
          <div v-if="isPendingReview(item.status)" class="review-item-actions">
            <button class="btn primary small" type="button" @click="openReview(item)">
              接受并入库
            </button>
            <button
              class="btn danger small"
              type="button"
              :disabled="reviewBusyId === item.id"
              @click="rejectItem(item)"
            >
              拒绝
            </button>
          </div>
        </li>
      </ul>
    </section>

    <p class="list-summary">
      收件箱共 <strong>{{ total }}</strong> 条 · 已展开 {{ entries.length }} 条
    </p>

    <p v-if="loading && entries.length === 0" class="muted">正在翻阅收件箱…</p>
    <div v-else-if="entries.length === 0 && !loading" class="empty-state panel">
      <span class="empty-seal" aria-hidden="true">空</span>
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
          <span class="version-tag">第 {{ entry.version }} 稿</span>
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

    <div v-if="nextCursor !== null" class="load-more">
      <button class="btn ghost" type="button" :disabled="loadingMore" @click="load(false)">
        {{ loadingMore ? '正在展开…' : '展开更多 ↓' }}
      </button>
    </div>
    <p v-else-if="entries.length > 0 && !loading" class="list-end">
      — 已至卷末，共 {{ total }} 条 —
    </p>

    <div v-if="editing" class="dialog-backdrop" @click.self="closeEdit()">
      <section class="dialog" role="dialog" aria-modal="true" aria-labelledby="edit-title">
        <header class="dialog-head">
          <div>
            <p class="eyebrow">修订 · 编辑记录</p>
            <h2 id="edit-title">修订这一笔</h2>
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
            <div class="field">
              <span>发生时间</span>
              <template v-if="editStructuredTime === null">
                <input
                  :value="editDateText"
                  placeholder="2026 / 2026-03 / 2026-03-21，未知可留空"
                  @input="onDateInput"
                />
                <p v-if="preservedRawText !== null" class="tiny-note">
                  日期未改动时，原文「{{ preservedRawText }}」会一并保留；清空则移除时间与原文。
                </p>
              </template>
              <template v-else>
                <p class="preserve-time">
                  精确时间「{{
                    timeLabel(editStructuredTime)
                  }}」将原样保留，只改标题也不会丢失精度。
                </p>
                <button class="btn ghost small" type="button" @click="clearStructuredTime">
                  改为手动填写时间
                </button>
              </template>
            </div>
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

    <div v-if="reviewing" class="dialog-backdrop" @click.self="closeReview()">
      <section class="dialog" role="dialog" aria-modal="true" aria-labelledby="review-title">
        <header class="dialog-head">
          <div>
            <p class="eyebrow">审核 · 接受原始收件</p>
            <h2 id="review-title">确认接受并转入收件箱</h2>
          </div>
          <button class="icon-btn" type="button" aria-label="关闭" @click="closeReview()">×</button>
        </header>
        <form class="form" @submit.prevent="confirmAccept">
          <label class="field">
            <span>标题</span>
            <input v-model="reviewTitle" maxlength="200" required />
          </label>
          <label class="field">
            <span>正文</span>
            <textarea v-model="reviewBody" rows="6" maxlength="20000"></textarea>
          </label>
          <div class="form-row">
            <label class="field">
              <span>时间原文（可选）</span>
              <input
                v-model="reviewDate"
                maxlength="200"
                placeholder="未知则留空，显示时间待确认"
              />
            </label>
            <label class="field">
              <span>敏感等级</span>
              <select v-model.number="reviewSensitivity">
                <option :value="1">S1 内部</option>
                <option :value="2">S2 私人</option>
                <option :value="3">S3 高度敏感</option>
              </select>
            </label>
          </div>
          <p v-if="reviewError" class="form-error" role="alert">{{ reviewError }}</p>
          <footer class="dialog-foot">
            <button class="btn ghost" type="button" @click="closeReview()">取消</button>
            <button class="btn primary" type="submit" :disabled="reviewSaving">
              {{ reviewSaving ? '提交中…' : '确认接受' }}
            </button>
          </footer>
        </form>
      </section>
    </div>
  </div>
</template>
