<script setup lang="ts">
import { ref } from 'vue';
import {
  DEFAULT_JIANWEI_URL,
  JIANWEI_URL_STORAGE_KEY,
  SHARED_CONTENT_NAS_PATH,
  normalizeJianweiUrl,
  sharedContentPaths,
} from '../jianwei';
import { useUiStore } from '../stores/ui';

const ui = useUiStore();
const paths = sharedContentPaths();
const stored =
  typeof window === 'undefined' ? null : window.localStorage.getItem(JIANWEI_URL_STORAGE_KEY);
const jianweiUrl = ref(normalizeJianweiUrl(stored));
const urlDraft = ref(jianweiUrl.value);
const urlError = ref('');
const embedOpen = ref(false);
const frameKey = ref(0);

function applyUrl(silent: boolean): boolean {
  urlError.value = '';
  const raw = urlDraft.value.trim();
  if (raw !== '') {
    try {
      const parsed = new URL(raw);
      if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.hostname === '') {
        throw new Error('unsupported');
      }
    } catch {
      urlError.value = '请输入 http:// 或 https:// 开头的本地转发地址。';
      return false;
    }
  }
  const normalized = normalizeJianweiUrl(raw);
  jianweiUrl.value = normalized;
  urlDraft.value = normalized;
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(JIANWEI_URL_STORAGE_KEY, normalized);
  }
  if (!silent) {
    ui.notify('见微工作台地址已保存。');
  }
  return true;
}

function resetUrl(): void {
  urlDraft.value = DEFAULT_JIANWEI_URL;
  applyUrl(false);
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
        <span class="chip">独立服务 · 本机转发</span>
      </div>
      <p class="muted">
        见微后台运行在极空间 NAS 回环地址（127.0.0.1:8765）。Mac 上请先保持 SSH
        转发，再点击进入；地址可在此修改并保存在本机浏览器。
      </p>
      <div class="jianwei-url-row">
        <label class="field">
          <span>见微工作台地址</span>
          <input
            v-model="urlDraft"
            type="url"
            spellcheck="false"
            placeholder="http://127.0.0.1:18765/"
            @keyup.enter="applyUrl(false)"
          />
        </label>
        <div class="jianwei-url-actions">
          <button class="btn ghost" type="button" @click="applyUrl(false)">保存地址</button>
          <button class="btn ghost" type="button" @click="resetUrl">恢复默认</button>
        </div>
      </div>
      <p v-if="urlError" class="form-error" role="alert">{{ urlError }}</p>
      <div class="jianwei-actions">
        <a class="btn primary" :href="jianweiUrl" target="_blank" rel="noopener noreferrer">
          打开见微工作台 ↗
        </a>
        <button class="btn ghost" type="button" @click="toggleEmbed">
          {{ embedOpen ? '收起内嵌工作台' : '在 LifeOS 内打开工作台' }}
        </button>
      </div>
      <p class="tiny-note">
        若页面无法打开，请确认 NAS 上见微容器运行中，且已在本机建立转发：
        <code>ssh -N -L 127.0.0.1:18765:127.0.0.1:8765 -p 10000 用户名@192.168.3.29</code>。
        当前地址：<code>{{ jianweiUrl }}</code>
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
