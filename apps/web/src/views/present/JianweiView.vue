<script setup lang="ts">
import { onMounted, ref } from 'vue';
import {
  DEFAULT_JIANWEI_URL,
  JIANWEI_URL_STORAGE_KEY,
  LEGACY_JIANWEI_TUNNEL_URL,
  SHARED_CONTENT_NAS_PATH,
  isValidJianweiUrlInput,
  normalizeJianweiUrl,
  sharedContentPaths,
} from '../../jianwei';
import { useUiStore } from '../../stores/ui';

type ProbeState = 'idle' | 'checking' | 'ok' | 'fail';

const ui = useUiStore();
const paths = sharedContentPaths();
const storedUrl =
  typeof window === 'undefined' ? null : window.localStorage.getItem(JIANWEI_URL_STORAGE_KEY);
const jianweiUrl = ref(normalizeJianweiUrl(storedUrl));
const urlDraft = ref(jianweiUrl.value);
const urlError = ref('');
const embedOpen = ref(false);
const frameKey = ref(0);
const probeState = ref<ProbeState>('idle');
const probeMessage = ref('');

function applyUrl(silent: boolean): boolean {
  urlError.value = '';
  if (!isValidJianweiUrlInput(urlDraft.value)) {
    urlError.value = '请输入以 / 开头的同源路径（如 /jianwei/），或 http:// / https:// 地址。';
    return false;
  }
  const normalized = normalizeJianweiUrl(urlDraft.value);
  jianweiUrl.value = normalized;
  urlDraft.value = normalized;
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(JIANWEI_URL_STORAGE_KEY, normalized);
  }
  probeState.value = 'idle';
  probeMessage.value = '';
  if (!silent) {
    ui.notify('见微工作台地址已保存。');
  }
  return true;
}

async function probeWorkbench(silent = false): Promise<boolean> {
  const target = jianweiUrl.value;
  probeState.value = 'checking';
  probeMessage.value = '';
  try {
    if (target.startsWith('/')) {
      const response = await fetch(`${target}health`, { cache: 'no-store', credentials: 'omit' });
      const text = await response.text();
      if (!response.ok || text.trim() !== 'ok') {
        throw new Error('unhealthy');
      }
    } else {
      // Cross-origin tunnel address: opaque no-cors request resolves when reachable.
      await fetch(`${target}health`, { mode: 'no-cors', cache: 'no-store' });
    }
    probeState.value = 'ok';
    probeMessage.value = '见微工作台可达。';
    return true;
  } catch {
    probeState.value = 'fail';
    probeMessage.value = target.startsWith('/')
      ? '无法连接见微工作台：请确认极空间 Docker 中见微项目 jianwei 正在运行，且当前 LifeOS 由极空间部署（与见微共享 Docker 网络）。'
      : '无法连接见微工作台：请确认本机转发已建立，且见微容器正在运行。';
    if (!silent) {
      ui.notify('见微工作台连接检测未通过。');
    }
    return false;
  }
}

async function detectDefault(): Promise<void> {
  if (storedUrl !== null && storedUrl.trim() !== '') {
    await probeWorkbench(true);
    return;
  }
  const reachable = await probeWorkbench(true);
  if (!reachable && jianweiUrl.value === DEFAULT_JIANWEI_URL) {
    // Mac 本地 lifeos-local 不在 NAS 的 jianwei_default 网络：回退到原本机转发地址。
    jianweiUrl.value = LEGACY_JIANWEI_TUNNEL_URL;
    urlDraft.value = LEGACY_JIANWEI_TUNNEL_URL;
    probeState.value = 'idle';
    probeMessage.value =
      '同源代理暂不可用，已暂用本机转发地址 http://127.0.0.1:18765/；如已建立 SSH 转发可直接打开。';
  }
}

function resetUrl(): void {
  urlDraft.value = DEFAULT_JIANWEI_URL;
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
  void detectDefault();
});
</script>

<template>
  <div class="page-stack jianwei-page">
    <header class="page-head">
      <div>
        <p class="eyebrow">卷四 · 见微 · 创作台</p>
        <h1>见微创作</h1>
        <p class="page-desc">
          见微是知生的创作工作台：每日采集、撰稿、生图、配音与成片；知生主平台为它留出一方入口，并统一收纳所有自动产出。
        </p>
      </div>
      <span class="jianwei-seal" aria-hidden="true">见微</span>
    </header>

    <section class="panel jianwei-portal" aria-labelledby="jianwei-entry-title">
      <div class="panel-head">
        <div>
          <p class="eyebrow">入口 · 创作工作台</p>
          <h2 id="jianwei-entry-title">进入见微</h2>
        </div>
        <span class="chip">同源反向代理 · 无需转发</span>
      </div>
      <p class="muted">
        见微工作台运行在极空间 NAS 的 <code>jianwei</code> 容器网络内，LifeOS 通过同源路径
        <code>/jianwei/</code> 反向代理直接接入，无需再手工建立 SSH
        转发。首次打开时浏览器会提示输入见微管理口令（Basic
        认证），输入一次即可。也可在下方改为本机转发地址。
      </p>
      <div class="jianwei-url-row">
        <label class="field">
          <span>见微工作台地址</span>
          <input
            v-model="urlDraft"
            type="text"
            spellcheck="false"
            placeholder="/jianwei/"
            @keyup.enter="checkConnection"
          />
        </label>
        <div class="jianwei-url-actions">
          <button class="btn ghost" type="button" @click="applyUrl(false)">保存地址</button>
          <button class="btn ghost" type="button" @click="resetUrl">恢复默认</button>
          <button class="btn ghost" type="button" @click="checkConnection">检测连接</button>
        </div>
      </div>
      <p v-if="urlError" class="form-error" role="alert">{{ urlError }}</p>
      <p v-if="probeState === 'checking'" class="tiny-note jianwei-probe">
        正在检测见微工作台连通性…
      </p>
      <p v-else-if="probeState === 'ok'" class="tiny-note jianwei-probe ok">
        {{ probeMessage }}
      </p>
      <p v-else-if="probeState === 'fail'" class="form-error" role="alert">{{ probeMessage }}</p>
      <p v-else-if="probeMessage" class="tiny-note jianwei-probe">{{ probeMessage }}</p>
      <div class="jianwei-actions">
        <a class="btn primary" :href="jianweiUrl" target="_blank" rel="noopener noreferrer">
          打开见微工作台 ↗
        </a>
        <button class="btn ghost" type="button" @click="toggleEmbed">
          {{ embedOpen ? '收起内嵌工作台' : '在 LifeOS 内打开工作台' }}
        </button>
      </div>
      <p class="tiny-note">
        当前地址：<code>{{ jianweiUrl }}</code
        >。若同源地址不可用（例如 Mac 本地 <code>lifeos-local</code> 与 NAS 不在同一 Docker
        网络），可建立 SSH 转发后把地址改为 <code>http://127.0.0.1:18765/</code>：<code
          >ssh -N -L 127.0.0.1:18765:127.0.0.1:8765 -p 10000 用户名@192.168.3.29</code
        >。
      </p>

      <div v-if="embedOpen" class="jianwei-frame-wrap">
        <div class="jianwei-frame-bar">
          <span>见微 · 创作工作台（内嵌）</span>
          <span class="jianwei-frame-tools">
            <button class="btn ghost small" type="button" @click="reloadFrame">重新载入</button>
            <a class="btn ghost small" :href="jianweiUrl" target="_blank" rel="noopener noreferrer"
              >新窗口打开</a
            >
          </span>
        </div>
        <iframe
          :key="frameKey"
          :src="jianweiUrl"
          class="jianwei-frame"
          title="见微创作工作台"
          referrerpolicy="no-referrer"
          allow="clipboard-read; clipboard-write"
        ></iframe>
      </div>
    </section>

    <div class="stat-grid two">
      <section class="panel jianwei-card" aria-labelledby="jianwei-flow-title">
        <div class="panel-head">
          <div>
            <p class="eyebrow">工序 · 每日制作</p>
            <h2 id="jianwei-flow-title">从选题到成片</h2>
          </div>
          <span class="section-count">三</span>
        </div>
        <ul class="scope-list jianwei-flow-list">
          <li>
            <strong>采集与撰稿</strong>：北京时间 08:30 起采集
            RSS，建立每日制作任务；见微按授权生成文章、文案、六镜口播与画面提示。
          </li>
          <li>
            <strong>生图与交付</strong>：本地隔离生图、配音与剪辑；日包先交付到
            <code>{{ paths.jianweiDaily }}</code>，供后台验收与重做。
          </li>
          <li>
            <strong>归档与留存</strong>：成品由 vlog 服务校验后导出到
            <code>{{ paths.jianweiVlog }}</code>，保留历史版本，不自动发布。
          </li>
        </ul>
        <p class="tiny-note">
          制作、审核与发布仍由你在见微工作台内完成；知生只做入口与统一内容目录，不改变见微原有权限、密钥与调度逻辑。
        </p>
      </section>

      <section class="panel jianwei-card" aria-labelledby="jianwei-content-title">
        <div class="panel-head">
          <div>
            <p class="eyebrow">库藏 · 统一内容目录</p>
            <h2 id="jianwei-content-title">抖音原料Data</h2>
          </div>
          <span class="section-count">统一</span>
        </div>
        <p class="muted">
          见微与 LifeOS 的自动产出统一落在极空间
          <code>{{ SHARED_CONTENT_NAS_PATH }}</code>，不再分散到多个目录。
        </p>
        <dl class="meta-list jianwei-paths">
          <div>
            <dt>统一根目录</dt>
            <dd>
              <code>{{ paths.root }}</code>
            </dd>
          </div>
          <div>
            <dt>见微每日原料</dt>
            <dd>
              <code>{{ paths.jianweiDaily }}</code>
            </dd>
          </div>
          <div>
            <dt>见微归档（Vlog）</dt>
            <dd>
              <code>{{ paths.jianweiVlog }}</code>
            </dd>
          </div>
          <div>
            <dt>LifeOS 自动产出</dt>
            <dd>
              <code>{{ paths.lifeosOutputs }}</code>
            </dd>
          </div>
        </dl>
        <p class="tiny-note">
          原 <code>nvme11-15193404196/文档空间/见微Vlog</code> 已整体迁移至
          <code>抖音原料Data/见微Vlog</code>；历史目录仅保留只读备份待核验后清理。
        </p>
      </section>
    </div>
  </div>
</template>
