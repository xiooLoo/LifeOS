<script setup lang="ts">
import { ref, watch } from 'vue';
import { ApiError, createEntry } from '../api';
import { useUiStore } from '../stores/ui';

const ui = useUiStore();
const title = ref('');
const body = ref('');
const date = ref('');
const sensitivity = ref<1 | 2 | 3>(2);
const error = ref('');
const saving = ref(false);

function reset(): void {
  title.value = '';
  body.value = '';
  date.value = '';
  sensitivity.value = 2;
  error.value = '';
}

watch(
  () => ui.captureOpen,
  (open) => {
    if (open) {
      reset();
    }
  },
);

async function submit(): Promise<void> {
  error.value = '';
  if (title.value.trim() === '') {
    error.value = '请先写下这件事的标题。';
    return;
  }
  saving.value = true;
  try {
    await createEntry(
      {
        title: title.value,
        body: body.value,
        date: date.value,
        sensitivity: sensitivity.value,
      },
      crypto.randomUUID(),
    );
    ui.closeCapture();
    ui.bumpData();
    ui.notify('已放入统一收件箱，可稍后确认归档。');
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : '保存失败，请稍后再试。';
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div v-if="ui.captureOpen" class="dialog-backdrop" @click.self="ui.closeCapture()">
    <section class="dialog" role="dialog" aria-modal="true" aria-labelledby="capture-title">
      <header class="dialog-head">
        <div>
          <p class="eyebrow">QUICK CAPTURE</p>
          <h2 id="capture-title">快速记录</h2>
        </div>
        <button class="icon-btn" type="button" aria-label="关闭" @click="ui.closeCapture()">×</button>
      </header>

      <form class="form" @submit.prevent="submit">
        <label class="field">
          <span>标题</span>
          <input v-model="title" maxlength="120" required autofocus placeholder="例如：沿着河岸，走到春天" />
        </label>
        <label class="field">
          <span>正文</span>
          <textarea v-model="body" rows="5" maxlength="10000" placeholder="记下此刻想保留的细节与感受" />
        </label>
        <div class="form-row">
          <label class="field">
            <span>发生时间</span>
            <input v-model="date" placeholder="2026 / 2026-03 / 2026-03-21，未知可留空" />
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
        <p v-if="error" class="form-error" role="alert">{{ error }}</p>
        <footer class="dialog-foot">
          <button class="btn ghost" type="button" @click="ui.closeCapture()">取消</button>
          <button class="btn primary" type="submit" :disabled="saving">
            {{ saving ? '正在保存…' : '放入收件箱' }}
          </button>
        </footer>
      </form>
    </section>
  </div>
</template>

<style scoped>
.toast-enter-active,
.toast-leave-active {
  transition: opacity 0.2s ease;
}
</style>
