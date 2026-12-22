import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import type {
  AuthSessionPayload,
  WorkspaceSummary,
} from '../../../../packages/contracts/src/index.ts';
import {
  ApiError,
  fetchMe,
  fetchWorkspaces,
  login as apiLogin,
  logout as apiLogout,
  setApiSession,
} from '../api.ts';
import { decideLogoutFailure } from '../behavior.ts';

export type LogoutResult = { ok: boolean; message: string };

export const useAuthStore = defineStore('auth', () => {
  const session = ref<AuthSessionPayload | null>(null);
  const workspaces = ref<WorkspaceSummary[]>([]);
  const activeWorkspaceId = ref('');
  const ready = ref(false);
  const loading = ref(false);

  const isAuthenticated = computed(() => session.value !== null);
  const principal = computed(() => session.value?.principal ?? null);
  const activeWorkspace = computed<WorkspaceSummary | null>(() => {
    const active = workspaces.value.find((item) => item.id === activeWorkspaceId.value);
    if (active !== undefined) {
      return active;
    }
    return session.value?.workspace ?? workspaces.value[0] ?? null;
  });

  function applySession(next: AuthSessionPayload): void {
    session.value = next;
    const workspaceId = next.workspace?.id ?? '';
    activeWorkspaceId.value = workspaceId;
    setApiSession(next.csrfToken, workspaceId);
  }

  async function load(): Promise<void> {
    if (ready.value) {
      return;
    }
    try {
      const current = await fetchMe();
      applySession(current);
      workspaces.value = await fetchWorkspaces();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        clearSession();
      } else if (!(error instanceof ApiError && error.status === 0)) {
        clearSession();
      }
    } finally {
      ready.value = true;
    }
  }

  async function login(loginName: string, password: string): Promise<void> {
    loading.value = true;
    try {
      const current = await apiLogin(loginName, password);
      applySession(current);
      workspaces.value = await fetchWorkspaces();
    } finally {
      loading.value = false;
    }
  }

  function clearSession(): void {
    session.value = null;
    workspaces.value = [];
    activeWorkspaceId.value = '';
    setApiSession('', '');
  }

  async function logout(): Promise<LogoutResult> {
    if (session.value === null) {
      clearSession();
      return { ok: true, message: '已退出登录。' };
    }
    try {
      await apiLogout(session.value.csrfToken);
      clearSession();
      return { ok: true, message: '已退出登录，服务端会话已撤销。' };
    } catch (error) {
      const status = error instanceof ApiError ? error.status : 0;
      const decision = decideLogoutFailure(status);
      if (decision.cleared) {
        clearSession();
      }
      return { ok: decision.cleared, message: decision.message };
    }
  }

  function switchWorkspace(workspaceId: string): void {
    if (!workspaces.value.some((item) => item.id === workspaceId)) {
      return;
    }
    activeWorkspaceId.value = workspaceId;
    setApiSession(session.value?.csrfToken ?? '', workspaceId);
  }

  return {
    session,
    workspaces,
    activeWorkspaceId,
    ready,
    loading,
    isAuthenticated,
    principal,
    activeWorkspace,
    load,
    login,
    logout,
    clearSession,
    switchWorkspace,
  };
});
