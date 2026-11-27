// d1434: 読み取りの控え（read-cache）の試験。
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { getMock } = vi.hoisted(() => ({ getMock: vi.fn() }));
vi.mock('@/lib/api-client', () => ({ default: { get: getMock } }));

import {
  cachedGet,
  invalidateReadCache,
  readCached,
  resetReadCacheForTest,
} from '@/lib/read-cache';

/**
 * d1434: 画面をまたいで毎回 1 本ずつ積み上がる読み取りを、短い寿命の控えで使い回す。
 * ここでは「使い回す」「明示的な取り直しは飛ばす」「失敗は控えない」を固定する。
 */
describe('read-cache（d1434）', () => {
  beforeEach(() => {
    resetReadCacheForTest();
    getMock.mockReset();
  });

  it('寿命の内は控えを返し、往復しない', async () => {
    getMock.mockResolvedValue({ data: { value: 1 } });
    const first = await cachedGet('k', '/x', { ttlMs: 10_000 });
    const second = await cachedGet('k', '/x', { ttlMs: 10_000 });
    expect(first).toEqual({ value: 1 });
    expect(second).toEqual({ value: 1 });
    expect(getMock).toHaveBeenCalledTimes(1);
  });

  it('寿命を過ぎたら取り直す', async () => {
    getMock.mockResolvedValue({ data: { value: 1 } });
    await cachedGet('k', '/x', { ttlMs: 10 });
    expect(readCached('k', 10, Date.now() + 11)).toBeNull();
    await cachedGet('k', '/x', { ttlMs: 10 });
    expect(getMock).toHaveBeenCalledTimes(2);
  });

  it('force は控えを飛ばして取り直し、結果で置き換える（保存後の取り直し）', async () => {
    getMock.mockResolvedValueOnce({ data: { value: 1 } });
    getMock.mockResolvedValueOnce({ data: { value: 2 } });

    expect(await cachedGet('k', '/x', { ttlMs: 10_000 })).toEqual({ value: 1 });
    expect(await cachedGet('k', '/x', { ttlMs: 10_000, force: true })).toEqual({ value: 2 });
    // 取り直した結果が次の控えになる。
    expect(await cachedGet('k', '/x', { ttlMs: 10_000 })).toEqual({ value: 2 });
    expect(getMock).toHaveBeenCalledTimes(2);
  });

  it('force は進行中の取得に相乗らず、古い応答で控えを上書きしない（d1518）', async () => {
    // 保存や権限変更の直後に取り直す場面。変更前から走っていた往復が残っていると、
    // それに相乗って変更前の値を受け取る（または後から控えへ書き戻す）。
    let resolveOld!: (v: unknown) => void;
    let resolveNew!: (v: unknown) => void;
    getMock.mockImplementationOnce(
      () =>
        new Promise((r) => {
          resolveOld = r;
        }),
    );
    getMock.mockImplementationOnce(
      () =>
        new Promise((r) => {
          resolveNew = r;
        }),
    );
    const old = cachedGet('k', '/x', { ttlMs: 10_000 });
    await vi.waitFor(() => expect(getMock).toHaveBeenCalledTimes(1));

    const fresh = cachedGet('k', '/x', { ttlMs: 10_000, force: true });
    // api-client は呼ぶ時に解決するため、新しい往復が始まるまで待つ。
    await vi.waitFor(() => expect(getMock).toHaveBeenCalledTimes(2));
    // 取り直しの後に来た通常の読み取りは、取り直しの往復に相乗る（往復を増やさない）。
    const joined = cachedGet('k', '/x', { ttlMs: 10_000 });
    expect(getMock).toHaveBeenCalledTimes(2);

    resolveNew({ data: { value: 2 } });
    expect(await fresh).toEqual({ value: 2 });
    expect(await joined).toEqual({ value: 2 });

    // 古い往復は後から解決しても、控えを上書きしない。
    resolveOld({ data: { value: 1 } });
    expect(await old).toEqual({ value: 1 });
    expect(readCached('k', 10_000)).toEqual({ value: 2 });
  });

  it('force が失敗すると控えは空のまま、次の読み取りで取り直す（d1518）', async () => {
    getMock.mockResolvedValueOnce({ data: { value: 1 } });
    expect(await cachedGet('k', '/x', { ttlMs: 10_000 })).toEqual({ value: 1 });

    getMock.mockRejectedValueOnce(new Error('boom'));
    await expect(cachedGet('k', '/x', { ttlMs: 10_000, force: true })).rejects.toThrow('boom');
    // 取り直しで捨てた控えは戻さない（失敗した値を古い値で埋めない）。
    expect(readCached('k', 10_000)).toBeNull();

    getMock.mockResolvedValueOnce({ data: { value: 2 } });
    expect(await cachedGet('k', '/x', { ttlMs: 10_000 })).toEqual({ value: 2 });
    expect(getMock).toHaveBeenCalledTimes(3);
  });

  it('同時に呼ばれた分は 1 回の往復にまとめる', async () => {
    let resolve!: (v: unknown) => void;
    getMock.mockImplementation(
      () =>
        new Promise((r) => {
          resolve = r;
        }),
    );
    const a = cachedGet('k', '/x', { ttlMs: 10_000 });
    const b = cachedGet('k', '/x', { ttlMs: 10_000 });
    // api-client は呼ぶ時に解決するため、実際に呼ばれるまで待ってから応答を返す。
    await vi.waitFor(() => expect(getMock).toHaveBeenCalledTimes(1));
    resolve({ data: { value: 1 } });
    expect(await Promise.all([a, b])).toEqual([{ value: 1 }, { value: 1 }]);
    expect(getMock).toHaveBeenCalledTimes(1);
  });

  it('失敗は控えない（次の機会に取り直せる）', async () => {
    getMock.mockRejectedValueOnce(new Error('boom'));
    await expect(cachedGet('k', '/x', { ttlMs: 10_000 })).rejects.toThrow('boom');
    getMock.mockResolvedValueOnce({ data: { value: 1 } });
    expect(await cachedGet('k', '/x', { ttlMs: 10_000 })).toEqual({ value: 1 });
    expect(getMock).toHaveBeenCalledTimes(2);
  });

  it('invalidateReadCache で消せる（ログアウト時に全部消す）', async () => {
    getMock.mockResolvedValue({ data: { value: 1 } });
    await cachedGet('k', '/x', { ttlMs: 10_000 });
    invalidateReadCache();
    expect(readCached('k', 10_000)).toBeNull();
  });

  it('鍵を指定して消すと、進行中の取得も捨てる（d1470・捨てた直後に古い往復へ相乗りしない）', async () => {
    // 更新の直後に取り直した時、捨てる前の往復に相乗ると「保存したのに古い値」が返る。
    let resolveFirst!: (v: unknown) => void;
    getMock.mockImplementationOnce(
      () =>
        new Promise((r) => {
          resolveFirst = r;
        }),
    );
    const inFlight = cachedGet('settings:list-pagination', '/list-pagination-settings', {
      ttlMs: 30_000,
    });
    await vi.waitFor(() => expect(getMock).toHaveBeenCalledTimes(1));

    invalidateReadCache('settings:list-pagination');

    getMock.mockResolvedValueOnce({ data: { value: 2 } });
    const afterSave = await cachedGet('settings:list-pagination', '/list-pagination-settings', {
      ttlMs: 30_000,
    });
    expect(afterSave).toEqual({ value: 2 });
    expect(getMock).toHaveBeenCalledTimes(2);

    // 捨てた前の往復が後から解決しても、控えは新しい値のまま。
    resolveFirst({ data: { value: 1 } });
    await inFlight;
    expect(readCached('settings:list-pagination', 30_000)).toEqual({ value: 2 });
  });

  it('全部消す時も進行中の取得を捨てる（d1470・ログアウト）', async () => {
    let resolveFirst!: (v: unknown) => void;
    getMock.mockImplementationOnce(
      () =>
        new Promise((r) => {
          resolveFirst = r;
        }),
    );
    const inFlight = cachedGet('auth:me', '/auth/me', { ttlMs: 30_000 });
    await vi.waitFor(() => expect(getMock).toHaveBeenCalledTimes(1));

    invalidateReadCache();

    getMock.mockResolvedValueOnce({ data: { id: 'next-user' } });
    expect(await cachedGet('auth:me', '/auth/me', { ttlMs: 30_000 })).toEqual({
      id: 'next-user',
    });
    expect(getMock).toHaveBeenCalledTimes(2);
    resolveFirst({ data: { id: 'old-user' } });
    await inFlight;
    // 捨てる前の往復が後から解決しても、控えは新しい利用者の値のまま。
    expect(readCached('auth:me', 30_000)).toEqual({ id: 'next-user' });
  });

  it('401 の入口（clearReadCacheEntries を直接呼ぶ）でも進行中の取得を捨てる（d1470）', async () => {
    // api-client の 401 とログイン画面は置き場だけを読む。入口が違っても「全部消す」の意味を
    // そろえる（片方だけ進行中の取得が残らない）。
    let resolveFirst!: (v: unknown) => void;
    getMock.mockImplementationOnce(
      () =>
        new Promise((r) => {
          resolveFirst = r;
        }),
    );
    const inFlight = cachedGet('permissions:mine', '/permissions/my-permissions', {
      ttlMs: 30_000,
    });
    await vi.waitFor(() => expect(getMock).toHaveBeenCalledTimes(1));

    const { clearReadCacheEntries } = await import('@/lib/read-cache-store');
    clearReadCacheEntries();

    getMock.mockResolvedValueOnce({ data: { value: 'next' } });
    expect(
      await cachedGet('permissions:mine', '/permissions/my-permissions', { ttlMs: 30_000 }),
    ).toEqual({ value: 'next' });
    expect(getMock).toHaveBeenCalledTimes(2);

    resolveFirst({ data: { value: 'old' } });
    await inFlight;
    expect(readCached('permissions:mine', 30_000)).toEqual({ value: 'next' });
  });

  it('全消去は、控えに載っていない鍵の失効番号も進める（d1517）', async () => {
    // 台帳（catalog）のように自前の取得を持つ機能は、控えの置き場に鍵が無い状態でも
    // 全消去で書き戻しを止められる必要がある（ログアウトは画面遷移の前）。
    const { clearReadCacheEntries, readCacheKeyGeneration } =
      await import('@/lib/read-cache-store');
    const before = readCacheKeyGeneration('catalog:object-types');
    clearReadCacheEntries();
    expect(readCacheKeyGeneration('catalog:object-types')).not.toBe(before);
  });

  it('鍵ごとの削除は、他の鍵の失効番号を動かさない（d1517・寿命の意味を変えない）', async () => {
    const { dropReadCacheEntry, readCacheKeyGeneration } = await import('@/lib/read-cache-store');
    const other = readCacheKeyGeneration('auth:me');
    const dropped = readCacheKeyGeneration('settings:list-pagination');
    dropReadCacheEntry('settings:list-pagination');
    expect(readCacheKeyGeneration('settings:list-pagination')).not.toBe(dropped);
    expect(readCacheKeyGeneration('auth:me')).toBe(other);
  });

  it('控えは sessionStorage にも置く（開き直しても効く）', async () => {
    getMock.mockResolvedValue({ data: { value: 7 } });
    await cachedGet('k', '/x', { ttlMs: 10_000 });
    const keys = Object.keys(window.sessionStorage).filter((key) => key.includes('read-cache'));
    expect(keys.length).toBeGreaterThan(0);
    const raw = window.sessionStorage.getItem(keys[0]);
    expect(raw).toContain('7');
  });
  it('sessionStorage だけに残った控えも invalidateReadCache で消える（d1468）', async () => {
    // ページを跨ぐと module の Map は消え、sessionStorage だけが残る。
    window.sessionStorage.setItem(
      'reference:read-cache:auth:me',
      JSON.stringify({ at: Date.now(), data: { id: 'old' } }),
    );
    invalidateReadCache();
    expect(window.sessionStorage.getItem('reference:read-cache:auth:me')).toBeNull();
    expect(readCached('auth:me', 10_000)).toBeNull();
  });

  it('401 の分岐で控えを捨てる（d1468・前の利用者の権限を読み戻さない）', async () => {
    getMock.mockResolvedValue({ data: { value: 1 } });
    await cachedGet('auth:me', '/auth/me', { ttlMs: 10_000 });
    const { clearReadCacheEntries } = await import('@/lib/read-cache-store');
    clearReadCacheEntries();
    expect(readCached('auth:me', 10_000)).toBeNull();
  });
  it('控えを捨てた後に解決した取得は書き戻さない（d1468・進行中の取得）', async () => {
    let resolveGet!: (v: unknown) => void;
    getMock.mockImplementation(
      () =>
        new Promise((r) => {
          resolveGet = r;
        }),
    );

    const pending = cachedGet('auth:me', '/auth/me', { ttlMs: 10_000 });
    // apiClient は動的 import なので、取得が始まるのを 1 度待ってから解決関数を得る。
    await Promise.resolve();
    await Promise.resolve();
    const { clearReadCacheEntries } = await import('@/lib/read-cache-store');
    // 取得の途中で身元が変わる（401 → silent-login・ログイン画面）。
    clearReadCacheEntries();
    resolveGet({ data: { id: 'old-user' } });
    await pending;

    expect(readCached('auth:me', 10_000)).toBeNull();
    const keys = Object.keys(window.sessionStorage).filter((key) => key.includes('read-cache'));
    expect(keys).toHaveLength(0);
  });
});
