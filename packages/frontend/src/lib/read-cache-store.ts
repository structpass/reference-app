/**
 * 読み取りの控えの「置き場」だけを持つ下位モジュール（d1468）。
 *
 * なぜ分けるか: 控えを捨てる側（api-client の 401 とログイン画面）は axios を使う。
 * 控えの本体（read-cache.ts）は api-client を**動的 import** して循環を避けているが、逆方向
 * （api-client → read-cache）を静的に結ぶと読み込み順で片方が undefined になる。置き場だけを
 * 依存の無い 1 ファイルに切り出せば、捨てる側も安全に静的に import できる。
 *
 * 何を置くか: 控えの Map・sessionStorage の読み書き・失効の判定だけ。取得（axios）は持たない。
 */

export interface ReadCacheEntry {
  at: number;
  data: unknown;
}

const memory = new Map<string, ReadCacheEntry>();

/** sessionStorage の鍵の前置き（他の用途と混ざらないようにする）。 */
export const STORAGE_PREFIX = 'reference:read-cache:';

/** sessionStorage。触れない環境（プライバシー設定等）では null。 */
export function readCacheStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/** 控えを置く（module と sessionStorage の両方）。 */
export function setReadCacheEntry(key: string, entry: ReadCacheEntry): void {
  memory.set(key, entry);
  const store = readCacheStorage();
  if (!store) return;
  try {
    store.setItem(STORAGE_PREFIX + key, JSON.stringify(entry));
  } catch {
    // 容量超過などで控えられなくても、読み取り自体は成立させる。
  }
}

/** 控えを module から読む（sessionStorage は見ない）。 */
export function getReadCacheEntry(key: string): ReadCacheEntry | undefined {
  return memory.get(key);
}

/** sessionStorage から控えを読む（壊れていれば null）。 */
export function readStoredEntry(key: string): ReadCacheEntry | null {
  const store = readCacheStorage();
  if (!store) return null;
  try {
    const raw = store.getItem(STORAGE_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ReadCacheEntry;
    if (typeof parsed?.at !== 'number') return null;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * 世代の番号。控えを全部消すたびに進める（d1468）。
 *
 * なぜ要るか: 401 やログイン画面で控えを消しても、**その時点で進行中の取得**が後から解決すると、
 * 前の利用者のデータを控えへ書き戻してしまう（古い JWT で 200 が返る狭い窓）。取得側は
 * 始めた時の世代を覚えておき、解決時の世代が変わっていれば控えない。
 */
let generation = 0;

/**
 * 鍵ごとの世代の番号。その鍵の控えを消すたびに進める（d1470）。
 *
 * なぜ要るか: 全部消す時（401・ログイン画面）は全体の世代で足りるが、**1 つの鍵だけ捨てる**
 * （保存の直後・列幅の変更後）時は全体の世代が進まない。捨てる前に始まっていた取得が後から
 * 解決すると、更新前の値を控えへ書き戻して「保存したのに古い値」になる。鍵ごとに数える。
 */
const keyGenerations = new Map<string, number>();

/**
 * その鍵の失効番号（取得を始める時に読み、解決した時に読み直して比べる）。
 *
 * 全体の世代と鍵ごとの世代を 1 つの番号にまとめて返す（d1517）。呼ぶ側が 2 つの世代を
 * 両方比べる形にすると、片方だけ見る実装が生まれる（実測: catalog の取得が鍵の世代だけを
 * 見ており、全消去の後に前の利用者の控えを書き戻した）。**全消去でも鍵ごとの削除でも進む**
 * ので、取得側はこの番号 1 つを見ればよい。
 */
export function readCacheKeyGeneration(key: string): number {
  return generation + (keyGenerations.get(key) ?? 0);
}

/** その鍵の世代を進める（控えを消した時に呼ぶ）。 */
function bumpKeyGeneration(key: string): void {
  // 全体の世代を含めずに、鍵ごとの数だけを数える（readCacheKeyGeneration は和を返すため）。
  keyGenerations.set(key, (keyGenerations.get(key) ?? 0) + 1);
}

/**
 * 控えを全部消した時に呼ぶ後始末（進行中の取得を持つ側が登録する・d1470）。
 *
 * 「全部消す」の意味を 1 か所にするために置く。控えの本体（read-cache.ts）は進行中の取得を持ち、
 * 捨てる側（api-client の 401・ログイン画面）はこのファイルだけを読む。後始末を登録制にすれば、
 * どちらの入口から消しても同じ意味になる（片方だけ実装が漏れない）。
 */
const clearHooks = new Set<() => void>();

/** 控えを全部消した時の後始末を登録する。戻り値を呼ぶと解除する。 */
export function onReadCacheCleared(hook: () => void): () => void {
  clearHooks.add(hook);
  return () => {
    clearHooks.delete(hook);
  };
}

/** 鍵ごとの世代を 0 に戻す（試験の後始末専用）。 */
export function resetReadCacheKeyGenerations(): void {
  keyGenerations.clear();
}

/** module と sessionStorage の両方から 1 つの鍵を消す。進行中の取得は世代で無効になる。 */
export function dropReadCacheEntry(key: string): void {
  bumpKeyGeneration(key);
  memory.delete(key);
  const store = readCacheStorage();
  if (!store) return;
  try {
    store.removeItem(STORAGE_PREFIX + key);
  } catch {
    // 消せなくても動作は続く（寿命で無効になる）。
  }
}

/**
 * 控えの鍵を全部消す（module と sessionStorage の両方）。進行中の取得は世代で無効になる。
 */
export function clearReadCacheEntries(): void {
  generation += 1;
  // 登録された後始末（進行中の取得を捨てる）を先に走らせる。全画面遷移の前に呼ばれるため、
  // ここで走らせないと、遷移前の往復が控えを書き戻す余地が残る（d1470）。
  for (const hook of Array.from(clearHooks)) {
    try {
      hook();
    } catch {
      // 後始末の失敗で失効を止めない。
    }
  }
  for (const key of memory.keys()) dropReadCacheEntry(key);
  memory.clear();
  // module に載っていない（前の画面で置かれた）sessionStorage の控えも消す。
  const store = readCacheStorage();
  if (!store) return;
  try {
    const keys: string[] = [];
    for (let i = 0; i < store.length; i += 1) {
      const key = store.key(i);
      if (key && key.startsWith(STORAGE_PREFIX)) keys.push(key);
    }
    for (const key of keys) store.removeItem(key);
  } catch {
    // 消せなくても動作は続く（寿命で無効になる）。
  }
}
