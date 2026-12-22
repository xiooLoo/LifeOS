<script setup lang="ts">
import { ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { almanacFor, chineseDate } from '../almanac';
import { ApiError } from '../api';
import { useAuthStore } from '../stores/auth';

const auth = useAuthStore();
const route = useRoute();
const router = useRouter();

const loginName = ref('owner');
const password = ref('');
const error = ref('');
const submitting = ref(false);

const now = new Date();
const almanac = almanacFor(now);
const todayLabel = chineseDate(now);

async function submit(): Promise<void> {
  error.value = '';
  if (loginName.value.trim() === '' || password.value === '') {
    error.value = '请输入登录名与密码。';
    return;
  }
  submitting.value = true;
  try {
    await auth.login(loginName.value, password.value);
    password.value = '';
    const redirect = typeof route.query['redirect'] === 'string' ? route.query['redirect'] : '/';
    await router.replace(redirect.startsWith('/') ? redirect : '/');
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : '登录失败，请稍后再试。';
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <main class="login-page">
    <section class="login-intro">
      <svg
        class="login-mountains"
        viewBox="0 0 720 320"
        aria-hidden="true"
        preserveAspectRatio="none"
      >
        <path
          d="M0 260 C70 210 120 160 180 190 C240 220 290 110 360 130 C430 150 470 230 540 196 C610 162 660 80 720 110 L720 320 L0 320 Z"
          fill="currentColor"
          opacity="0.10"
        />
        <path
          d="M0 286 C90 246 150 214 220 236 C290 258 340 180 420 202 C500 224 560 268 640 232 C680 214 704 200 720 206 L720 320 L0 320 Z"
          fill="currentColor"
          opacity="0.16"
        />
        <circle cx="590" cy="70" r="34" fill="currentColor" opacity="0.10" />
      </svg>

      <div class="brand brand-large">
        <span class="brand-seal" aria-hidden="true">知<em>生</em></span>
        <span class="brand-text">
          <strong>知生</strong>
          <small>一纸一墨 · 收好此生</small>
        </span>
      </div>

      <p class="eyebrow">私人生命档案 · {{ todayLabel }}</p>
      <h1>把一生，<br /><em>慢慢收好。</em></h1>
      <p class="login-lead">
        记录、时间轴、资料与寻觅，都藏在你自己的本机实例里。原始人生数据只属于本人；AI
        默认关闭，任何外传都须显式授权。
      </p>

      <ul class="login-points">
        <li>
          <span class="point-mark">壹</span>
          <div>
            <strong>随手落笔，先入收件箱</strong>
            <p>念头与见闻不必先分类，确认归档后再缓缓进入时间轴。</p>
          </div>
        </li>
        <li>
          <span class="point-mark">贰</span>
          <div>
            <strong>时间可粗可细，各有分寸</strong>
            <p>只记得年份、月份或某一天都可记下；不确定的，便留在「时间待确认」。</p>
          </div>
        </li>
        <li>
          <span class="point-mark">叁</span>
          <div>
            <strong>卷册与原件，各有其所</strong>
            <p>资料原件存于本地保险库，并以 SHA-256 校验，导出时可选择是否携原件。</p>
          </div>
        </li>
      </ul>

      <blockquote class="login-verse">
        <p>{{ almanac.verse }}</p>
        <cite>—— {{ almanac.verseSource }}</cite>
      </blockquote>
    </section>

    <section class="login-card">
      <span class="login-seal" aria-hidden="true">私藏</span>
      <p class="eyebrow">启卷 · 入内</p>
      <h2>登录你的个人空间</h2>
      <p class="muted">使用启动脚本初始化的 Owner 账号登录。</p>

      <form class="form" @submit.prevent="submit">
        <label class="field">
          <span>登录名</span>
          <input
            v-model="loginName"
            autocomplete="username"
            maxlength="100"
            required
            placeholder="owner"
          />
        </label>
        <label class="field">
          <span>密码</span>
          <input
            v-model="password"
            type="password"
            autocomplete="current-password"
            maxlength="512"
            required
            placeholder="请输入本地 Owner 密码"
          />
        </label>
        <p v-if="error" class="form-error" role="alert">{{ error }}</p>
        <button class="btn primary block" type="submit" :disabled="submitting">
          {{ submitting ? '正在验明身份…' : '入内 · 进入知生' }}
        </button>
      </form>

      <div class="login-hint">
        <strong>初来乍到？</strong>
        <p>
          在源码目录执行 <code>bash scripts/dev/start-local.sh</code>，脚本会初始化数据库、打印本地
          Owner 登录凭据并同时启动 API 与前端。
        </p>
      </div>
    </section>
  </main>
</template>
