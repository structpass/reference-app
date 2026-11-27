import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, renderHook, waitFor, act } from '@testing-library/react';
import { PermissionsProvider, usePermissionsContext } from '@/contexts/permissions-provider';

vi.mock('@/lib/api-client', () => ({
  default: {
    get: vi.fn(),
  },
}));

// PermissionsProvider は useAuth() を経由して auth 解決を待つ。
// テストでは固定の SYS_ADMIN ユーザーを返して fetch が即座に走る状態を作る。
// IMPORTANT: useAuth() の戻り値オブジェクトは render 間で参照を安定させること。
// 都度 new object を返すと useEffect 依存が変化したと判定され再 fetch される。
vi.mock('@/features/auth/hooks/use-auth', () => {
  const fakeAuth = {
    user: { id: 'u1', name: 'tester', role: 'SYS_ADMIN' },
    loading: false,
    logout: vi.fn(),
    refreshUser: vi.fn(),
  };
  return {
    useAuth: () => fakeAuth,
    AuthContext: { Provider: ({ children }: { children: React.ReactNode }) => children },
  };
});

import apiClient from '@/lib/api-client';

describe('PermissionsProvider', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('mount 時に /permissions/my-permissions を 1 回だけ fetch すること', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({
      data: {
        data: {
          permissions: [
            {
              featureId: 'products',
              canView: true,
              canCreate: true,
              canUpdate: true,
              canDelete: true,
            },
          ],
        },
      },
    });

    const { result } = renderHook(() => usePermissionsContext(), {
      wrapper: PermissionsProvider,
    });

    await waitFor(() => {
      expect(result.current.loaded).toBe(true);
    });

    expect(apiClient.get).toHaveBeenCalledTimes(1);
    expect(apiClient.get).toHaveBeenCalledWith('/permissions/my-permissions');
    expect(result.current.permissions).toHaveLength(1);
    expect(result.current.error).toBe(false);
  });

  it('複数 consumer が居ても fetch は 1 回だけ（Context 共有）', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({
      data: {
        data: {
          permissions: [
            {
              featureId: 'products',
              canView: true,
              canCreate: false,
              canUpdate: false,
              canDelete: false,
            },
          ],
        },
      },
    });

    function Consumer() {
      const { loaded } = usePermissionsContext();
      return <span>{loaded ? 'ok' : 'pending'}</span>;
    }

    render(
      <PermissionsProvider>
        <Consumer />
        <Consumer />
        <Consumer />
      </PermissionsProvider>,
    );

    await waitFor(() => {
      expect(apiClient.get).toHaveBeenCalledTimes(1);
    });
  });

  it('refresh() を呼ぶと再 fetch されること（matrix 保存後の用途）', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({
      data: { data: { permissions: [] } },
    });

    const { result } = renderHook(() => usePermissionsContext(), {
      wrapper: PermissionsProvider,
    });

    await waitFor(() => {
      expect(result.current.loaded).toBe(true);
    });
    expect(apiClient.get).toHaveBeenCalledTimes(1);

    await act(async () => {
      await result.current.refresh();
    });

    expect(apiClient.get).toHaveBeenCalledTimes(2);
  });

  it('fetch 失敗時は fail-closed（loaded=true / error=true / permissions=[]）', async () => {
    vi.mocked(apiClient.get).mockRejectedValue(new Error('Network error'));

    const { result } = renderHook(() => usePermissionsContext(), {
      wrapper: PermissionsProvider,
    });

    await waitFor(() => {
      expect(result.current.loaded).toBe(true);
    });

    expect(result.current.error).toBe(true);
    expect(result.current.permissions).toEqual([]);
  });

  it('明示的な取り直しは進行中の取得に相乗らず、古い応答は画面を更新しない（d1518）', async () => {
    // mount の取得と取り直しを、別々の応答で解決できるようにする。
    let resolveMount: ((v: unknown) => void) | undefined;
    let resolveRefresh: ((v: unknown) => void) | undefined;
    vi.mocked(apiClient.get)
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveMount = resolve;
        }) as ReturnType<typeof apiClient.get>,
      )
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveRefresh = resolve;
        }) as ReturnType<typeof apiClient.get>,
      );

    const { result } = renderHook(() => usePermissionsContext(), {
      wrapper: PermissionsProvider,
    });

    // mount の取得が始まる（api-client の呼び時解決が済む）まで待つ。
    await waitFor(() => {
      expect(apiClient.get).toHaveBeenCalledTimes(1);
    });

    // mount-time fetch が進行中でも、refresh() は新しい往復を起こす（変更前の応答を
    // 新しい権限として受けない）。同時に呼んだ refresh どうしは 1 本にまとめる。
    await act(async () => {
      void result.current.refresh();
      void result.current.refresh();
      void result.current.refresh();
    });
    await waitFor(() => {
      expect(apiClient.get).toHaveBeenCalledTimes(2);
    });

    // 取り直しの応答が先に着く。
    await act(async () => {
      resolveRefresh?.({
        data: {
          data: {
            permissions: [
              {
                featureId: 'products',
                canView: true,
                canCreate: false,
                canUpdate: false,
                canDelete: false,
              },
            ],
          },
        },
      });
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(result.current.permissions).toHaveLength(1);
    });

    // 古い応答が後から着いても、新しい権限を上書きしない。
    await act(async () => {
      resolveMount?.({ data: { data: { permissions: [] } } });
      await Promise.resolve();
    });
    expect(result.current.permissions).toHaveLength(1);
    expect(result.current.loaded).toBe(true);
  });

  it('取り直しが成功した後、古い取得の失敗で error を立てない（d1518）', async () => {
    // 古い取得（mount）が後から失敗しても、新しい権限と loaded を壊さない。
    let rejectMount: ((reason: unknown) => void) | undefined;
    vi.mocked(apiClient.get)
      .mockReturnValueOnce(
        new Promise((_, reject) => {
          rejectMount = reject;
        }) as ReturnType<typeof apiClient.get>,
      )
      .mockResolvedValueOnce({
        data: {
          data: {
            permissions: [
              {
                featureId: 'products',
                canView: true,
                canCreate: false,
                canUpdate: false,
                canDelete: false,
              },
            ],
          },
        },
      });

    const { result } = renderHook(() => usePermissionsContext(), {
      wrapper: PermissionsProvider,
    });
    await waitFor(() => {
      expect(apiClient.get).toHaveBeenCalledTimes(1);
    });

    await act(async () => {
      void result.current.refresh();
    });
    await waitFor(() => {
      expect(result.current.permissions).toHaveLength(1);
    });

    await act(async () => {
      rejectMount?.(new Error('old failure'));
      await Promise.resolve();
    });
    expect(result.current.error).toBe(false);
    expect(result.current.permissions).toHaveLength(1);
  });

  it('Provider 外で usePermissionsContext を呼ぶと throw すること', () => {
    // suppress React's error boundary console output
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => renderHook(() => usePermissionsContext())).toThrow(/PermissionsProvider/);
    spy.mockRestore();
  });
});
