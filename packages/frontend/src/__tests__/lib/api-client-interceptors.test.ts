import { describe, it, expect, vi, beforeEach } from 'vitest';

const toastError = vi.hoisted(() => vi.fn());
vi.mock('react-hot-toast', () => ({ default: { error: toastError, success: vi.fn() } }));

describe('api-client interceptors', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('withCredentials: trueが設定されていること', async () => {
    const { default: apiClient } = await import('@/lib/api-client');
    expect(apiClient.defaults.withCredentials).toBe(true);
  });

  it('401レスポンス時にAuthorizationヘッダーが存在しないこと', async () => {
    const { default: apiClient } = await import('@/lib/api-client');
    // リクエストインターセプターが存在しないことを確認
    const handlers = (
      apiClient.interceptors.request as unknown as {
        handlers: Array<{ fulfilled: unknown } | null>;
      }
    ).handlers.filter(Boolean);
    // Authorizationヘッダーを注入するインターセプターは存在しない
    expect(handlers.length).toBe(0);
  });

  it('429 は「待てば直る」案内を出し、続けて起きた分は 1 回にまとめる（d1418）', async () => {
    const { default: apiClient, RATE_LIMIT_MESSAGE } = await import('@/lib/api-client');
    const handlers = (
      apiClient.interceptors.response as unknown as {
        handlers: Array<{ rejected: (e: unknown) => Promise<unknown> }>;
      }
    ).handlers.filter(Boolean);

    const error = { response: { status: 429, data: { error: { code: 'TOO_MANY_REQUESTS' } } } };
    // 1 回目は案内を出す。2 回目（同じ瞬間）は出さない。
    await expect(handlers[0].rejected(error)).rejects.toBe(error);
    await expect(handlers[0].rejected(error)).rejects.toBe(error);
    expect(toastError).toHaveBeenCalledTimes(1);
    expect(toastError).toHaveBeenCalledWith(RATE_LIMIT_MESSAGE);
    // 文言は「少し待てば直る」ことが分かる日本語にする（内部コード・英語を出さない）。
    expect(RATE_LIMIT_MESSAGE).toContain('少し待って');
  });

  it('429 以外（500）では案内を出さない', async () => {
    const { default: apiClient } = await import('@/lib/api-client');
    const handlers = (
      apiClient.interceptors.response as unknown as {
        handlers: Array<{ rejected: (e: unknown) => Promise<unknown> }>;
      }
    ).handlers.filter(Boolean);
    const before = toastError.mock.calls.length;
    const error = { response: { status: 500, data: { error: { code: 'INTERNAL_ERROR' } } } };
    await expect(handlers[0].rejected(error)).rejects.toBe(error);
    expect(toastError.mock.calls.length).toBe(before);
  });

  it('401 では読み取りの控えを捨てる（d1468・d1520）', async () => {
    const { default: apiClient } = await import('@/lib/api-client');
    const { getReadCacheEntry, setReadCacheEntry } = await import('@/lib/read-cache-store');
    // 前の利用者の読み取り結果が控えに残っている状態を作る（2 鍵・sessionStorage にも）。
    setReadCacheEntry('auth:me', { at: Date.now(), data: { id: 'old-user' } });
    setReadCacheEntry('permissions:mine', { at: Date.now(), data: { permissions: ['products'] } });
    // 前の画面が置いた控え（module には載っていない）も、消える対象に入る。
    window.sessionStorage.setItem(
      'reference:read-cache:settings:public-config',
      JSON.stringify({ at: Date.now(), data: { theme: 'old' } }),
    );
    expect(getReadCacheEntry('auth:me')).toBeDefined();
    expect(window.sessionStorage.length).toBeGreaterThan(0);

    const handlers = (
      apiClient.interceptors.response as unknown as {
        handlers: Array<{ rejected: (e: unknown) => Promise<unknown> }>;
      }
    ).handlers.filter(Boolean);
    const error = { response: { status: 401 }, config: { url: '/auth/me' } };

    // silent-login へ遷移する経路（jsdom では遷移だけ起きない）。控えは遷移の前に捨てる。
    await expect(handlers[0].rejected(error)).rejects.toBe(error);
    expect(getReadCacheEntry('auth:me')).toBeUndefined();
    expect(getReadCacheEntry('permissions:mine')).toBeUndefined();
    // 開き直しに効く sessionStorage 側も消えている。
    const remaining = Object.keys(window.sessionStorage).filter((key) =>
      key.startsWith('reference:read-cache:'),
    );
    expect(remaining).toEqual([]);
  });

  it('レスポンスインターセプターが登録されていること', async () => {
    const { default: apiClient } = await import('@/lib/api-client');
    const handlers = (
      apiClient.interceptors.response as unknown as {
        handlers: Array<{ fulfilled: unknown } | null>;
      }
    ).handlers.filter(Boolean);
    expect(handlers.length).toBeGreaterThan(0);
  });
});
