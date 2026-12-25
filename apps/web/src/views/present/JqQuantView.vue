<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useUiStore } from '../../stores/ui';

type ProbeState = 'idle' | 'checking' | 'ok' | 'fail';

const DEFAULT_QUANT_URL = '/jq-quant/';
const QUANT_URL_STORAGE_KEY = 'lifeos.jqQuantUrl';

const ui = useUiStore();
const storedUrl =
  typeof window === 'undefined' ? null : window.localStorage.getItem(QUANT_URL_STORAGE_KEY);
const quantUrl = ref(normalizeUrl(storedUrl));
const urlDraft = ref(quantUrl.value);
const urlError = ref('');
const embedOpen = ref(false);
const frameKey = ref(0);
const probeState = ref<ProbeState>('idle');
const probeMessage = ref('');

function normalizeUrl(raw: string | null): string {
  const value = (raw ?? '').trim();
  if (value === '') {
    return DEFAULT_QUANT_URL;
  }
  if (value.startsWith('/')) {
    return value.endsWith('/') ? value : `${value}/`;
  }
  return value.endsWith('/') ? value : `${value}/`;
}

function isValidUrlInput(raw: string): boolean {
  const value = raw.trim();
  if (value.startsWith('/')) {
    return !value.startsWith('//');
  }
  return /^https?:\/\/[^\s]+$/i.test(value);
}

function applyUrl(silent: boolean): boolean {
  urlError.value = '';
  if (!isValidUrlInput(urlDraft.value)) {
    urlError.value = '请输入以 / 开头的同源路径（如 /jq-quant/），或 http:// / https:// 地址。';
    return false;
  }
  const normalized = normalizeUrl(urlDraft.value);
  quantUrl.value = normalized;
  urlDraft.value = normalized;
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(QUANT_URL_STORAGE_KEY, normalized);
  }
  probeState.value = 'idle';
  probeMessage.value = '';
  if (!silent) {
    ui.notify('量研 Pro 工作台地址已保存。');
  }
  return true;
}

async function probeWorkbench(silent = false): Promise<boolean> {
  const target = quantUrl.value;
  probeState.value = 'checking';
  probeMessage.value = '';
  try {
    if (target.startsWith('/')) {
      const response = await fetch(`${target}api/health`, {
        cache: 'no-store',
        credentials: 'omit',
      });
      const payload = (await response.json()) as { ok?: boolean };
      if (!response.ok || payload.ok !== true) {
        throw new Error('unhealthy');
      }
    } else {
      await fetch(`${target}api/health`, { mode: 'no-cors', cache: 'no-store' });
    }
    probeState.value = 'ok';
    probeMessage.value = '量研 Pro（jq-quant）工作台可达。';
    return true;
  } catch {
    probeState.value = 'fail';
    probeMessage.value = target.startsWith('/')
      ? '无法连接量研 Pro：请确认极空间 Docker 中 jq-quant 正在运行，且 LifeOS 已加入 jq-quant_default 网络。'
      : '无法连接量研 Pro：请确认转发地址可用且 jq-quant 容器正在运行。';
    if (!silent) {
      ui.notify('量研 Pro 连接检测未通过。');
    }
    return false;
  }
}

function resetUrl(): void {
  urlDraft.value = DEFAULT_QUANT_URL;
  if (applyUrl(false)) {
    void probeWorkbench(false);
  }
}

function checkConnection(): void {
  if (applyUrl(true)) {
    void probeWorkbench(false);
  }
}

function toggleEmbed(): void {
  if (!embedOpen.value) {
    if (!applyUrl(true)) {
      return;
    }
    frameKey.value += 1;
    embedOpen.value = true;
    return;
  }
  embedOpen.value = false;
}

function reloadFrame(): void {
  frameKey.value += 1;
}

onMounted(() => {
  void probeWorkbench(true);
});
</script>

<template>
  <div class="page-stack jianwei-page">
    <header class="page-head">
      <div>
        <p class="eyebrow">已接入项目 · jq-quant</p>
        <h1>量研 Pro</h1>
        <p class="page-desc">
          A 股短线研究工作台，独立运行于极空间 Docker 项目
          jq-quant；知生通过同源反向代理提供统一入口，不改动其数据库与容器配置。
        </p>
      </div>
      <span class="jianwei-seal" aria-hidden="true">量研</span>
    </header>

    <section class="panel jianwei-portal" aria-labelledby="quant-entry-title">
      <div class="panel-head">
        <div>
          <p class="eyebrow">工作台入口</p>
          <h2 id="quant-entry-title">进入量研 Pro</h2>
        </div>
        <span class="section-count">{{ probeState === 'ok' ? '可达' : '待检' }}</span>
      </div>

      <div class="jianwei-url-row">
        <label class="field">
          <span>工作台地址</span>
          <input v-model="urlDraft" maxlength="300" placeholder="/jq-quant/" />
        </label>
        <div class="jianwei-url-actions">
          <button class="btn ghost small" type="button" @click="applyUrl(false)">保存地址</button>
          <button class="btn ghost small" type="button" @click="resetUrl">恢复默认</button>
          <button class="btn ghost small" type="button" @click="checkConnection">检测连接</button>
          <button class="btn primary small" type="button" @click="toggleEmbed">
            {{ embedOpen ? '收起工作台' : '在知生内打开' }}
          </button>
        </div>
      </div>
      <p v-if="urlError" class="form-error" role="alert">{{ urlError }}</p>
      <p v-if="probeMessage" class="jianwei-probe" :class="{ ok: probeState === 'ok' }">
        {{ probeMessage }}
      </p>
      <p class="muted">
        首次使用请在量研页面输入 QUANT_TOKEN（仅存于浏览器会话
        sessionStorage，不写入知生数据库或日志）。
      </p>

      <div v-if="embedOpen" class="jianwei-frame-wrap">
        <div class="jianwei-frame-bar">
          <span>量研 Pro · 同源代理</span>
          <div class="jianwei-frame-tools">
            <button class="btn ghost small" type="button" @click="reloadFrame">重新载入</button>
          </div>
        </div>
        <iframe
          :key="frameKey"
          class="jianwei-frame"
          :src="quantUrl"
          title="量研 Pro 工作台"
          loading="lazy"
        />
      </div>
    </section>

    <section class="panel jianwei-card">
      <h2>接入边界</h2>
      <ul class="jianwei-flow-list">
        <li>保留 jq-quant 独立 Compose 项目、数据卷与访问令牌，不迁入 LifeOS 数据库。</li>
        <li>仅通过 Nginx 同源反向代理接入，上游 API 令牌由量研页面自行输入。</li>
        <li>只读研究工作台，无券商连接与自动下单能力。</li>
      </ul>
    </section>
  </div>
</template>
