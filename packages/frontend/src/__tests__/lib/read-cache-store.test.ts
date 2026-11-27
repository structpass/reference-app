import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  STORAGE_PREFIX,
  clearReadCacheEntries,
  dropReadCacheEntry,
  getReadCacheEntry,
  readCacheStorage,
  readStoredEntry,
  setReadCacheEntry,
} from '@/lib/read-cache-store';

/**
 * 控えの置き場の異常系（d1520）。
 *
 * 控えは sessionStorage に置くが、プライバシー設定・容量超過・壊れた値で触れないことがある。
 * その時に読み取りそのものを止めない（控えが効かないだけで、画面は動く）ことを固定する。
 * 前は正常系しか試験が無く、例外を投げる実装へ変えても緑のまま通った。
 */
// sessionStorage の元の定義（差し替えた後に戻す）。
const storageDescriptor =
  Object.getOwnPropertyDescriptor(window, 'sessionStorage') ??
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(window), 'sessionStorage');

describe('read-cache-store の異常系（d1520）', () => {
  afterEach(() => {
    // sessionStorage の差し替えを元の定義へ戻す。
    if (storageDescriptor) Object.defineProperty(window, 'sessionStorage', storageDescriptor);
    vi.restoreAllMocks();
    window.sessionStorage.clear();
  });

  it('sessionStorage を触れない環境でも、控えは module だけで成立する', () => {
    Object.defineProperty(window, 'sessionStorage', {
      configurable: true,
      get() {
        throw new Error('denied');
      },
    });

    expect(readCacheStorage()).toBeNull();
    expect(() => setReadCacheEntry('k', { at: Date.now(), data: 1 })).not.toThrow();
    expect(getReadCacheEntry('k')).toEqual({ at: expect.any(Number), data: 1 });
    expect(readStoredEntry('k')).toBeNull();
    expect(() => dropReadCacheEntry('k')).not.toThrow();
    expect(() => clearReadCacheEntries()).not.toThrow();
  });

  it('容量超過で書けなくても、控えは module に残る', () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });

    expect(() => setReadCacheEntry('k', { at: Date.now(), data: { value: 1 } })).not.toThrow();
    expect(getReadCacheEntry('k')?.data).toEqual({ value: 1 });

    setItem.mockRestore();
    expect(window.sessionStorage.getItem(STORAGE_PREFIX + 'k')).toBeNull();
  });

  it('読めない時（getItem が投げる）は null を返す', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });

    expect(readStoredEntry('k')).toBeNull();
  });

  it('壊れた値・形の違う値は控えとして扱わない', () => {
    window.sessionStorage.setItem(STORAGE_PREFIX + 'broken', '{not json');
    window.sessionStorage.setItem(STORAGE_PREFIX + 'shape', JSON.stringify({ data: 1 }));

    expect(readStoredEntry('broken')).toBeNull();
    expect(readStoredEntry('shape')).toBeNull();
  });

  it('消せない時（removeItem が投げる）でも、消す操作は止まらない', () => {
    // module の控えにも置く（消す対象が sessionStorage だけにならないように）。
    setReadCacheEntry('k', { at: Date.now(), data: 1 });
    window.sessionStorage.setItem(
      STORAGE_PREFIX + 'k',
      JSON.stringify({ at: Date.now(), data: 1 }),
    );
    const removeItem = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('denied');
    });

    expect(() => dropReadCacheEntry('k')).not.toThrow();
    expect(getReadCacheEntry('k')).toBeUndefined();

    removeItem.mockRestore();
  });

  it('全部消す時に消せなくても、例外を投げない（401・ログイン画面の経路を止めない）', () => {
    // 前の画面が置いた控え（module には無い）だけがある状態で、削除が失敗する。
    window.sessionStorage.setItem(
      STORAGE_PREFIX + 'a',
      JSON.stringify({ at: Date.now(), data: 1 }),
    );
    const removeItem = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('denied');
    });

    expect(() => clearReadCacheEntries()).not.toThrow();

    // module の控えがある場合も同じ（鍵ごとの削除の失敗で止まらない）。
    setReadCacheEntry('b', { at: Date.now(), data: 2 });
    expect(() => clearReadCacheEntries()).not.toThrow();
    expect(getReadCacheEntry('b')).toBeUndefined();

    removeItem.mockRestore();
    expect(() => clearReadCacheEntries()).not.toThrow();
  });

  it('全部消す時は、控えの前置きが付いた鍵だけを消す（他の用途を巻き込まない）', () => {
    window.sessionStorage.setItem(
      STORAGE_PREFIX + 'a',
      JSON.stringify({ at: Date.now(), data: 1 }),
    );
    window.sessionStorage.setItem('other:key', '残す');

    clearReadCacheEntries();

    expect(window.sessionStorage.getItem(STORAGE_PREFIX + 'a')).toBeNull();
    expect(window.sessionStorage.getItem('other:key')).toBe('残す');
  });
});
