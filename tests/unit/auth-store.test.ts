import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import type { AuthSessionPayload, WorkspaceSummary } from '../../packages/contracts/src/index.ts';

const apiMocks = vi.hoisted(() => ({
  login: vi.fn(),
  fetchMe: vi.fn(),
  fetchWorkspaces: vi.fn(),
  logout: vi.fn(),
  setApiSession: vi.fn(),
}));

vi.mock('../../apps/web/src/api.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../apps/web/src/api.ts')>();
  return {
    ...actual,
    login: apiMocks.login,
    fetchMe: apiMocks.fetchMe,
    fetchWorkspaces: apiMocks.fetchWorkspaces,
    logout: apiMocks.logout,
    setApiSession: apiMocks.setApiSession,
  };
});

import { ApiError } from '../../apps/web/src/api.ts';
import { useAuthStore } from '../../apps/web/src/stores/auth.ts';

const workspace: WorkspaceSummary = {
  id: '00000000-0000-4000-8000-0000000000ff',
  name: '个人空间',
  workspaceType: 'PERSONAL',
  role: 'OWNER',
  isOwner: true,
};

const sessionPayload: AuthSessionPayload = {
  principal: { id: '00000000-0000-4000-8000-000000000001', type: 'OWNER', displayName: 'Owner' },
  workspace,
  csrfToken: 'csrf-token',
  expiresAt: '2026-12-31T00:00:00.000Z',
};

async function loadedStore() {
  apiMocks.fetchMe.mockResolvedValue(sessionPayload);
  apiMocks.fetchWorkspaces.mockResolvedValue([workspace]);
  const store = useAuthStore();
  await store.load();
  expect(store.isAuthenticated).toBe(true);
  return store;
}

beforeEach(() => {
  setActivePinia(createPinia());
  vi.clearAllMocks();
});

describe('auth store logout outcomes', () => {
  it('clears the session and reports server revocation only after a successful logout', async () => {
    const store = await loadedStore();
    apiMocks.logout.mockResolvedValue(undefined);

    const result = await store.logout();

    expect(result).toEqual({ ok: true, message: '已退出登录，服务端会话已撤销。' });
    expect(store.session).toBeNull();
    expect(apiMocks.logout).toHaveBeenCalledWith('csrf-token');
  });

  it('keeps the local session and never claims revocation when the server fails', async () => {
    const store = await loadedStore();
    apiMocks.logout.mockRejectedValue(
      new ApiError(500, {
        code: 'INTERNAL_ERROR',
        message: '服务暂时不可用。',
        requestId: 'req-1',
      }),
    );

    const result = await store.logout();

    expect(result.ok).toBe(false);
    expect(result.message).toContain('退出失败');
    expect(result.message).not.toContain('已退出登录');
    expect(result.message).not.toContain('服务端会话已撤销。');
    expect(store.session).not.toBeNull();
    expect(store.isAuthenticated).toBe(true);
  });

  it('keeps the local session on a network error', async () => {
    const store = await loadedStore();
    apiMocks.logout.mockRejectedValue(new TypeError('Failed to fetch'));

    const result = await store.logout();

    expect(result.ok).toBe(false);
    expect(result.message).toContain('退出失败');
    expect(result.message).not.toContain('服务端会话已撤销。');
    expect(store.session).not.toBeNull();
  });

  it('clears local state only for an already-invalid session (401) without claiming revocation', async () => {
    const store = await loadedStore();
    apiMocks.logout.mockRejectedValue(
      new ApiError(401, {
        code: 'UNAUTHENTICATED',
        message: '需要登录。',
        requestId: 'req-2',
      }),
    );

    const result = await store.logout();

    expect(result.ok).toBe(true);
    expect(result.message).toContain('已清除本地登录状态');
    expect(result.message).not.toContain('服务端会话已撤销');
    expect(store.session).toBeNull();
  });
});
