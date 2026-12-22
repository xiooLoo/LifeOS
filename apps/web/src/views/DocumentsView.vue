<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import type { DocumentSummary } from '../../../../packages/contracts/src/index.ts';
import { ApiError, downloadDocument, fetchDocuments, uploadDocument } from '../api';
import { formatBytes, formatDateTime, sensitivityLabel, triggerDownload } from '../format';
import { useAuthStore } from '../stores/auth';
import { useUiStore } from '../stores/ui';

const auth = useAuthStore();
const ui = useUiStore();
const MAX_UPLOAD = 5 * 1024 * 1024;

const documents = ref<DocumentSummary[]>([]);
const loading = ref(true);
const error = ref('');
const title = ref('');
const sensitivity = ref<1 | 2 | 3>(2);
const selectedFile = ref<File | null>(null);
const uploading = ref(false);
const uploadError = ref('');
const fileInput = ref<HTMLInputElement | null>(null);
const downloadingId = ref('');

async function load(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    documents.value = await fetchDocuments();
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : '加载资料库失败。';
  } finally {
    loading.value = false;
  }
}

function onFileChange(event: Event): void {
  const target = event.target as HTMLInputElement;
  const file = target.files?.[0] ?? null;
  selectedFile.value = file;
  uploadError.value = '';
  if (file !== null && title.value.trim() === '') {
    title.value = file.name.replace(/\.[^.]+$/, '') || file.name;
  }
  if (file !== null && file.size > MAX_UPLOAD) {
    uploadError.value = '文件不能超过 5 MB。';
  }
}

function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error('读取文件失败。'));
    reader.readAsDataURL(file);
  });
}

async function submitUpload(): Promise<void> {
  const file = selectedFile.value;
  uploadError.value = '';
  if (file === null) {
    uploadError.value = '请选择要上传的文件。';
    return;
  }
  if (file.size === 0) {
    uploadError.value = '空文件不能上传。';
    return;
  }
  if (file.size > MAX_UPLOAD) {
    uploadError.value = '文件不能超过 5 MB。';
    return;
  }
  if (title.value.trim() === '') {
    uploadError.value = '请填写文档标题。';
    return;
  }
  uploading.value = true;
  try {
    const contentBase64 = await readAsBase64(file);
    const created = await uploadDocument({
      title: title.value,
      filename: file.name,
      contentBase64,
      sensitivity: sensitivity.value,
    });
    ui.notify(`已保存「${created.title}」，校验和已记录。`);
    title.value = '';
    sensitivity.value = 2;
    selectedFile.value = null;
    if (fileInput.value !== null) {
      fileInput.value.value = '';
    }
    ui.bumpData();
    await load();
  } catch (caught) {
    uploadError.value = caught instanceof ApiError ? caught.message : '上传失败，请稍后再试。';
  } finally {
    uploading.value = false;
  }
}

async function download(document: DocumentSummary): Promise<void> {
  downloadingId.value = document.id;
  error.value = '';
  try {
    const file = await downloadDocument(document);
    triggerDownload(file.blob, file.filename);
    ui.notify(`已开始下载 ${file.filename}`);
    ui.bumpData();
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : '下载失败。';
  } finally {
    downloadingId.value = '';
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
        <p class="eyebrow">LOCAL VAULT</p>
        <h1>资料库</h1>
        <p class="page-desc">
          文件原件保存在本地保险库，数据库只记录元数据、版本与 SHA-256 校验和；单文件上限 5 MB。
        </p>
      </div>
    </header>

    <p v-if="error" class="alert error" role="alert">{{ error }}</p>

    <section class="panel upload-panel">
      <header class="panel-head">
        <div>
          <p class="eyebrow">UPLOAD</p>
          <h2>上传文件</h2>
        </div>
      </header>
      <form class="upload-form" @submit.prevent="submitUpload">
        <label class="file-drop">
          <input ref="fileInput" type="file" @change="onFileChange" />
          <span class="file-drop-title">{{ selectedFile?.name ?? '选择本地文件' }}</span>
          <small v-if="selectedFile">
            {{ formatBytes(selectedFile.size) }} · 将保存到当前空间的加密边界之外（本地保险库目录）
          </small>
          <small v-else>支持文本、图片、PDF、压缩包等常见类型；MIME 由内容嗅探确定</small>
        </label>
        <div class="form-row">
          <label class="field">
            <span>文档标题</span>
            <input v-model="title" maxlength="200" placeholder="例如：旧相册整理笔记" />
          </label>
          <label class="field">
            <span>敏感等级</span>
            <select v-model.number="sensitivity">
              <option :value="1">S1 内部</option>
              <option :value="2">S2 私人</option>
              <option :value="3">S3 高度敏感</option>
            </select>
          </label>
        </div>
        <p v-if="uploadError" class="form-error" role="alert">{{ uploadError }}</p>
        <div class="upload-actions">
          <button class="btn primary" type="submit" :disabled="uploading">
            {{ uploading ? '正在校验并保存…' : '上传并记录校验和' }}
          </button>
        </div>
      </form>
    </section>

    <section class="panel">
      <header class="panel-head">
        <div>
          <p class="eyebrow">DOCUMENTS</p>
          <h2>已保存资料</h2>
        </div>
        <span class="section-count">{{ documents.length }}</span>
      </header>

      <p v-if="loading" class="muted">正在加载资料库…</p>
      <div v-else-if="documents.length === 0" class="empty-state compact">
        <p>还没有上传过文件。</p>
      </div>
      <ul v-else class="doc-list">
        <li v-for="document in documents" :key="document.id" class="doc-row">
          <div class="doc-icon" aria-hidden="true">▤</div>
          <div class="doc-main">
            <strong>{{ document.title }}</strong>
            <span class="muted">
              {{ document.filename }} · {{ formatBytes(document.byteSize) }} · v{{ document.currentVersion }}
            </span>
            <span class="doc-hash">SHA-256 {{ document.sha256.slice(0, 16) }}…</span>
            <span class="muted">
              {{ sensitivityLabel(document.sensitivity) }} · {{ formatDateTime(document.createdAt) }}
            </span>
          </div>
          <button
            class="btn ghost small"
            type="button"
            :disabled="downloadingId === document.id"
            @click="download(document)"
          >
            {{ downloadingId === document.id ? '下载中…' : '下载' }}
          </button>
        </li>
      </ul>
    </section>
  </div>
</template>
