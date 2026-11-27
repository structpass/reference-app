'use client';

import {
  clearReadCacheEntries,
  dropReadCacheEntry,
  getReadCacheEntry,
  onReadCacheCleared,
  readCacheKeyGeneration,
  readStoredEntry,
  resetReadCacheKeyGenerations,
  setReadCacheEntry,
} from './read-cache-store';

/** 鍵の失効番号を外へも見せる（catalog など自前の取得を持つ機能が書き戻しを判定する・d1470・d1517）。 */
export { readCacheKeyGeneration } from './read-cache-store';

/**
 * api-client は**呼ぶ時に**解決する。
 *
 * 静的に import すると、試験の準備（vitest.setup.ts）が先に読み込んだ時点の実物へ結び付き、
 * 試験ファイル側のモック（`vi.mock('@/lib/api-client')`）が効かなくなる。呼ぶ時に解決すれば、
 * モックも差し替わった実物も、その時の状態で使える（動的 import は読み込み済みなら即座に返る）。
 */
async function apiClient() {
  const mod = await import('@/lib/api-client');
  return mod.default;
}

/**
 * 画面をまたいで使い回す読み取りの控え（d1434）。
 *
 * なぜ必要か: Reference の画面は、どの画面を開いても同じ 4 つの読み取りを行う
 * （`/auth/me`・`/permissions/my-permissions`・`/list-pagination-settings`・
 * `/system-settings/public/config`）。画面を移るたびに 1 本ずつ増えるため、22 画面を
 * 続けて開くと経路ごとに 24〜26 本になり、既定の上限（30 req/60s・経路ごと）まで残り数本に
 * なる。同じ 60 秒の窓でもう 1 周すると 429 になる（実測）。
 *
 * 何をするか: 読み取りの結果を短い寿命で控える。**寿命は呼び出し側が決める**
 * （権限や自分の情報は短く、設定類は長め）。明示的な取り直し（保存後・ログアウト時）は
 * `force` で控えを捨てて取り直す（進行中の取得にも相乗らない）。
 *
 * 控えを置く場所は 2 段（実体は `read-cache-store.ts`）:
 * - module の Map … 同じ画面内（React の再描画・複数の Provider）での重複を防ぐ。
 * - sessionStorage … 画面を開き直した時（F5・URL 直打ち）にも効かせる。ページを跨ぐと
 *   module の状態は消えるため、これが無いと「開き直すたびに 1 本」が残る。
 *
 * 控えないもの: 失敗した応答（次の機会に取り直せるようにする）と、`force` の指定。
 *
 * 失効（d1468）: 控えは利用者を区別しない鍵（`auth:me` 等）なので、身元が変わりうる経路では
 * 必ず捨てる。捨てる側は axios を使う（`lib/api-client.ts` の 401・`app/login`）ため、置き場だけを
 * `read-cache-store.ts` に分けてある（相互 import で読み込み順に依存しないようにする）。
 */

const inflight = new Map<string, Promise<unknown>>();

// 全部消す入口（`clearReadCacheEntries` を直接読む api-client の 401・ログイン画面）からも、
// 進行中の取得が捨てられるようにする（d1470）。
onReadCacheCleared(() => {
  inflight.clear();
});

/**
 * 控えから読む。寿命を過ぎていれば捨てる。
 * `now` を渡せるのは試験のため（時計を進めずに寿命を確かめられるように）。
 */
export function readCached<T>(key: string, ttlMs: number, now = Date.now()): T | null {
  const entry = getReadCacheEntry(key) ?? readStoredEntry(key);
  if (!entry) return null;
  if (now - entry.at > ttlMs) {
    dropReadCacheEntry(key);
    return null;
  }
  setReadCacheEntry(key, entry);
  return entry.data as T;
}

/**
 * 控えを置く。取得側が自分で応答を扱う経路（既に別の相乗り機構を持つ catalog など）で使う。
 */
export function writeReadCache<T>(key: string, data: T): void {
  setReadCacheEntry(key, { at: Date.now(), data });
}

/**
 * 控えを消す。`key` を省くと全部消す。
 *
 * 進行中の取得も一緒に捨てる（d1470）。捨てた直後の読み取りが、更新前の往復に相乗りすると
 * 「保存したのに古い値が返る」になる。全部消す時も同じ意味になるよう、置き場側の後始末
 * （`onReadCacheCleared`）に登録してある（ADR 0056）。
 */
export function invalidateReadCache(key?: string): void {
  if (key === undefined) {
    clearReadCacheEntries();
    return;
  }
  dropReadCacheEntry(key);
  inflight.delete(key);
}

/**
 * 読み取りを 1 回だけ行い、結果を控える。
 *
 * - 同じ鍵の取得が進行中なら、その 1 本に相乗りする（同時に呼ばれても往復は 1 回）。
 * - `force` の時は控えを捨てて取り直し、結果で控えを置き換える。**進行中の取得にも相乗らない**
 *   （d1518）。相乗ると、保存や権限変更の直後に取り直しても、変更前の往復の結果が返る。
 * - 失敗は控えない（次の機会に取り直す）。
 */
export async function cachedGet<T>(
  key: string,
  url: string,
  options: { ttlMs: number; force?: boolean } = { ttlMs: 0 },
): Promise<T> {
  const { ttlMs, force = false } = options;
  if (!force) {
    const cached = readCached<T>(key, ttlMs);
    if (cached !== null) return cached;
  } else {
    // 取り直しは「控えを捨ててから取り直す」と同じ意味にする。捨てないと、先に始まっていた
    // 往復が後から解決した時に、新しい値の上へ古い値を書き戻す（d1518）。
    dropReadCacheEntry(key);
  }
  const pending = force ? undefined : inflight.get(key);
  if (pending) return pending as Promise<T>;

  // 取得を始めた時の失効番号。解決までに控えが捨てられていたら（401・ログイン画面・
  // 保存後の鍵ごとの削除）、前の利用者のデータを書き戻さない（d1468・d1470）。
  // 番号は全消去でも鍵ごとの削除でも進む（d1517）。
  const startedAt = readCacheKeyGeneration(key);
  const request = apiClient()
    .then((client) => client.get<T>(url))
    .then((res) => {
      if (readCacheKeyGeneration(key) === startedAt) {
        setReadCacheEntry(key, { at: Date.now(), data: res.data });
      }
      return res.data;
    })
    .finally(() => {
      if (inflight.get(key) === request) inflight.delete(key);
    });
  inflight.set(key, request);
  return request;
}

/** 試験用: 控えと進行中の取得を空にする（本番の経路からは呼ばない）。 */
export function resetReadCacheForTest(): void {
  clearReadCacheEntries();
  inflight.clear();
  resetReadCacheKeyGenerations();
}
