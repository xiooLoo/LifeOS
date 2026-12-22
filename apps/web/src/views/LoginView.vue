<script setup lang="ts">
import { ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ApiError } from '../api';
import { useAuthStore } from '../stores/auth';

const auth = useAuthStore();
const route = useRoute();
const router = useRouter();

const loginName = ref('owner');
const password = ref('');
const error = ref('');
const submitting = ref(false);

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
      <div class="brand brand-large">
        <span class="brand-seal">知</span>
        <span class="brand-text">
          <strong>知生</strong>
          <small>LifeOS</small>
        </span>
      </div>
      <p class="eyebrow">PRIVATE LIFE ARCHIVE</p>
      <h1>把一生，<br /><em>慢慢收好。</em></h1>
      <p class="login-lead">
        记录、时间轴、资料与搜索都保存在你自己的本机实例里。原始人生数据属于本人，AI 默认关闭，任何外传都需要显式授权。
      </p>
      <ul class="login-points">
        <li><span>01</span> 快速记录先入收件箱，确认后再归档到时间轴</li>
        <li><span>02</span> 时间精度可表达为年、月、日或「时间待确认」</li>
        <li><span>03</span> 文件独立存放于本地保险库并校验 SHA-256</li>
      </ul>
    </section>

    <section class="login-card">
      <p class="eyebrow">WELCOME BACK</p>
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
          {{ submitting ? '正在验证…' : '进入知生' }}
        </button>
      </form>

      <div class="login-hint">
        <strong>第一次使用？</strong>
        <p>
          在源码目录执行 <code>bash scripts/dev/start-local.sh</code>，脚本会初始化数据库、打印本地 Owner
          登录凭据并同时启动 API 与前端。
        </p>
      </div>
    </section>
  </main>
</template>
