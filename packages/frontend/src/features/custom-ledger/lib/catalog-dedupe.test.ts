import { describe, it, expect, vi, beforeEach } from 'vitest';

const { getMock } = vi.hoisted(() => ({ getMock: vi.fn() }));
vi.mock('@/lib/api-client', () => ({ default: { get: getMock } }));

import { fetchObjectTypesStrict, resetObjectTypeCatalogShare } from './api';
import { resetReadCacheForTest } from '@/lib/read-cache';

/**
 * d1418: 同じ瞬間に複数の呼び出し元（左メニュー・権限ガード・権限マトリクス・台帳一覧）が
 * catalog を取りに行くと、1 画面で /object-types が 2〜6 回飛ぶ。22 画面を続けて開くと
 * 既定の上限（30req/60s）に当たり 429 になるため、同時に発生した分は 1 回の往復へまとめる。
 */
describe('fetchObjectTypesStrict — 同時取得の共有（d1418）', () => {
  beforeEach(() => {
    getMock.mockReset();
    resetReadCacheForTest();
    resetObjectTypeCatalogShare();
  });

  it('同じ瞬間の複数呼び出しは 1 回だけ取りに行き、同じ結果を返す', async () => {
    let resolve!: (v: unknown) => void;
    getMock.mockImplementation(
      () =>
        new Promise((r) => {
          resolve = r;
        }),
    );

    const a = fetchObjectTypesStrict();
    const b = fetchObjectTypesStrict();
    const c = fetchObjectTypesStrict();
    resolve({ data: { data: [{ id: 1, key: 'product', isPreset: true }] } });

    const [ra, rb, rc] = await Promise.all([a, b, c]);
    expect(getMock).toHaveBeenCalledTimes(1);
    expect(ra).toEqual(rb);
    expect(rb).toEqual(rc);
  });

  it('寿命の内は控えを返し、fresh 指定では取り直す（作成・編集後の再取得が効く）', async () => {
    getMock.mockResolvedValueOnce({ data: { data: [{ id: 1, key: 'product', isPreset: true }] } });
    getMock.mockResolvedValueOnce({
      data: { data: [{ id: 2, key: 'new-ledger', isPreset: false }] },
    });

    // d1434: 開き直すたびに 1 本ずつ積み上がらないよう、短い寿命で控える。
    const first = await fetchObjectTypesStrict();
    const second = await fetchObjectTypesStrict();
    expect(getMock).toHaveBeenCalledTimes(1);
    expect(first).toEqual(second);

    // 「取り直す」と決めた経路（fresh）は控えを飛ばす。
    const fresh = await fetchObjectTypesStrict({ fresh: true });
    expect(getMock).toHaveBeenCalledTimes(2);
    expect(fresh).toEqual([{ id: 2, key: 'new-ledger', isPreset: false }]);
  });

  it('台帳の変更通知で控えを捨てる（保存した内容が次の取得に出る）', async () => {
    getMock.mockResolvedValueOnce({ data: { data: [{ id: 1, key: 'product', isPreset: true }] } });
    await fetchObjectTypesStrict();
    expect(getMock).toHaveBeenCalledTimes(1);

    resetObjectTypeCatalogShare();
    getMock.mockResolvedValueOnce({
      data: { data: [{ id: 2, key: 'new-ledger', isPreset: false }] },
    });
    const after = await fetchObjectTypesStrict();
    expect(getMock).toHaveBeenCalledTimes(2);
    expect(after).toEqual([{ id: 2, key: 'new-ledger', isPreset: false }]);
  });

  it('捨てた後に解決した取得は控えを書き戻さない（d1470・保存中に走っていた往復）', async () => {
    // 台帳の保存中に走っていた取得が、保存後に解決する場面。捨てる前の結果を控えへ置くと、
    // 寿命（30 秒）の分だけ古い catalog が残る。
    let resolveStale!: (v: unknown) => void;
    getMock.mockImplementationOnce(
      () =>
        new Promise((r) => {
          resolveStale = r;
        }),
    );
    const stale = fetchObjectTypesStrict();

    resetObjectTypeCatalogShare();

    getMock.mockResolvedValueOnce({
      data: { data: [{ id: 2, key: 'new-ledger', isPreset: false }] },
    });
    const fresh = await fetchObjectTypesStrict();
    expect(fresh).toEqual([{ id: 2, key: 'new-ledger', isPreset: false }]);

    // 捨てる前の往復が後から解決しても、控えは新しい catalog のまま。
    resolveStale({ data: { data: [{ id: 1, key: 'product', isPreset: true }] } });
    await stale;

    getMock.mockResolvedValue({ data: { data: [] } });
    expect(await fetchObjectTypesStrict()).toEqual([{ id: 2, key: 'new-ledger', isPreset: false }]);
    expect(getMock).toHaveBeenCalledTimes(2);
  });

  it('寿命切れの控えを捨てた回の取得も控えに入る（d1470・往復を無駄に増やさない）', async () => {
    // 寿命切れで捨てた時に世代が進むため、世代を控え読みの前に取ると自分の取得が
    // 書き戻しを止めてしまい、次の呼び出しでもう 1 往復する。
    const freshCatalog = [{ id: 2, key: 'new-ledger', isPreset: false }];
    // 3 回目以降の応答（往復が増えた時に気付けるよう、空配列を返す）。
    getMock.mockResolvedValue({ data: { data: [] } });
    getMock.mockResolvedValueOnce({
      data: { data: [{ id: 1, key: 'product', isPreset: true }] },
    });
    await fetchObjectTypesStrict();
    expect(getMock).toHaveBeenCalledTimes(1);

    // 寿命（30 秒）を過ぎた状態を作る。
    const now = Date.now();
    vi.useFakeTimers();
    vi.setSystemTime(now + 31_000);
    getMock.mockResolvedValueOnce({ data: { data: freshCatalog } });
    expect(await fetchObjectTypesStrict()).toEqual(freshCatalog);
    vi.useRealTimers();

    // 取り直した結果が控えに入っている（もう 1 往復しない）。
    expect(await fetchObjectTypesStrict()).toEqual(freshCatalog);
    expect(getMock).toHaveBeenCalledTimes(2);
  });

  it('全消去（ログアウト）の後に解決した取得は控えを書き戻さない（d1517）', async () => {
    // ログアウトは画面遷移の前なので、控えの置き場（memory）には台帳の鍵が載っていない。
    // 鍵の世代だけを見ていると、全消去で鍵の世代が進まず、取得中の 1 本が前の利用者の
    // 台帳を寿命（30 秒）の分だけ書き戻す。
    let resolveStale!: (v: unknown) => void;
    getMock.mockImplementationOnce(
      () =>
        new Promise((r) => {
          resolveStale = r;
        }),
    );
    const stale = fetchObjectTypesStrict();
    await vi.waitFor(() => expect(getMock).toHaveBeenCalledTimes(1));

    const { clearReadCacheEntries } = await import('@/lib/read-cache-store');
    clearReadCacheEntries();

    resolveStale({ data: { data: [{ id: 1, key: 'previous-user', isPreset: true }] } });
    await stale;

    // 前の利用者の台帳は控えに残っていない（memory にも sessionStorage にも載らない）。
    expect(
      Object.keys(window.sessionStorage).filter((key) => key.includes('read-cache')),
    ).toHaveLength(0);
    // 次の取得は新しい往復になる（残っていれば控えから前の利用者の台帳が返る）。
    getMock.mockResolvedValueOnce({
      data: { data: [{ id: 2, key: 'new-ledger', isPreset: false }] },
    });
    expect(await fetchObjectTypesStrict()).toEqual([{ id: 2, key: 'new-ledger', isPreset: false }]);
    expect(getMock).toHaveBeenCalledTimes(2);
  });

  it('失敗した時も共有を解く（次の呼び出しで取り直せる）', async () => {
    getMock.mockRejectedValueOnce(new Error('boom'));
    await expect(fetchObjectTypesStrict()).rejects.toThrow('boom');

    getMock.mockResolvedValueOnce({ data: { data: [] } });
    await expect(fetchObjectTypesStrict()).resolves.toEqual([]);
    expect(getMock).toHaveBeenCalledTimes(2);
  });
});
