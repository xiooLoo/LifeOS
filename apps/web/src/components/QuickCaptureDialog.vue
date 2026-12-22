<script setup lang="ts">
import { ref, watch } from 'vue';
import { ApiError, createEntry } from '../api';
import { createIdempotencyScope } from '../behavior';
import { useUiStore } from '../stores/ui';

const ui = useUiStore();
const title = ref('');
const body = ref('');
const date = ref('');
const sensitivity = ref<1 | 2 | 3>(2);
const error = ref('');
const saving = ref(false);
// One key per intent: retrying the same draft after a lost response reuses the
// same Idempotency-Key, while editing the draft yields a fresh key.
const idempotency = createIdempotencyScope(() => crypto.randomUUID());

function reset(): void {
  title.value = '';
  body.value = '';
  date.value = '';
  sensitivity.value = 2;
  error.value = '';
  idempotency.reset();
}

function signature(): string {
  return JSON.stringify([title.value.trim(), body.value, date.value.trim(), sensitivity.value]);
}

watch(
  () => ui.captureOpen,
  (open) => {
    if (open) {
      reset();
    } else {
      idempotency.reset();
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
        title: title.value.trim(),
        body: body.value,
        date: date.value.trim(),
        sensitivity: sensitivity.value,
      },
      idempotency.keyFor(signature()),
    );
    idempotency.settle();
    ui.closeCapture();
    ui.bumpData();
    ui.notify('已放入统一收件箱，可稍后确认归档。');
  } catch (caught) {
    if (caught instanceof ApiError && caught.status === 409) {
      // The key is bound to another payload or a deleted record: next attempt
      // must start with a fresh intent key.
      idempotency.reset();
    }
    error.value =
      caught instanceof ApiError
        ? caught.message
        : '保存失败；网络中断时可直接重试，不会重复创建。';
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
          <p class="eyebrow">落笔 · 快速记录</p>
          <h2 id="capture-title">记下一件事</h2>
        </div>
        <button class="icon-btn" type="button" aria-label="关闭" @click="ui.closeCapture()">
          ×
        </button>
      </header>

      <form class="form" @submit.prevent="submit">
        <label class="field">
          <span>标题</span>
          <input
            v-model="title"
            maxlength="120"
            required
            autofocus
            placeholder="例如：沿着河岸，走到春天"
          />
        </label>
        <label class="field">
          <span>正文</span>
          <textarea
            v-model="body"
            rows="5"
            maxlength="10000"
            placeholder="记下此刻想保留的细节与感受"
          />
        </label>
        <div class="form-row">
          <label class="field">
            <span>发生时间 <small class="field-hint">可只知年份，未知可留空</small></span>
            <input v-model="date" placeholder="2026 / 2026-03 / 2026-03-21" />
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
        <p class="form-tip">留空则记为「时间待确认」；网络中断后直接重试，不会重复创建。</p>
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
