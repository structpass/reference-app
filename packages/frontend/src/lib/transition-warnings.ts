/**
 * 状態遷移（確定・完了・出荷完了）の応答に載る警告を、画面へ渡すための置き場（d1477）。
 *
 * なぜ sessionStorage か: 遷移に成功した画面は、表示中の伝票を取り直すために
 * `window.location.reload()` する（`DocumentViewActions` / `DocumentForm`）。コンポーネントの
 * state はこの再読み込みで消えるため、応答の警告を同じ画面に出すには、読み込みをまたいで
 * 残る場所へ一度置く必要がある。サーバへは送らない（画面をまたぐ一時的な受け渡しだけ）。
 *
 * 鍵は「遷移した伝票」に結び付ける（`basePath/id`）。別の伝票を開いた時に前の警告が
 * 出ないようにするため。読んだら消す（再読み込みのたびに出し続けない）。
 *
 * 寿命も持たせる（d1477 の独立検証で実測: 遷移の後に表示側が描画されない経路を通ると鍵が
 * 残り、後で同じ伝票を開いた時に古い警告が今の出来事のように出る）。数分で失効させる。
 */

const STORAGE_PREFIX = 'reference:transition-warnings:';

/** 置いた警告を読む期限（これより古いものは出さない）。 */
export const TRANSITION_WARNING_TTL_MS = 5 * 60 * 1000;

interface StoredWarnings {
  at: number;
  warnings: string[];
}

/** sessionStorage。触れない環境（プライバシー設定等）では null。 */
function storage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function keyOf(key: string): string {
  return STORAGE_PREFIX + key;
}

/** 保存されている値を読む（形が違う・期限切れなら null）。 */
function readEntry(key: string): StoredWarnings | null {
  const store = storage();
  if (!store) return null;
  try {
    const raw = store.getItem(keyOf(key));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const entry = parsed as Partial<StoredWarnings>;
    if (typeof entry.at !== 'number' || !Array.isArray(entry.warnings)) return null;
    if (Date.now() - entry.at > TRANSITION_WARNING_TTL_MS) {
      store.removeItem(keyOf(key));
      return null;
    }
    const warnings = entry.warnings.filter(
      (item): item is string => typeof item === 'string' && item.length > 0,
    );
    return { at: entry.at, warnings };
  } catch {
    return null;
  }
}

/** 警告を置く（空なら何もしない＝前の警告を消さない）。 */
export function stashTransitionWarnings(key: string, warnings: readonly string[]): void {
  if (warnings.length === 0) return;
  const store = storage();
  if (!store) return;
  try {
    const entry: StoredWarnings = { at: Date.now(), warnings: [...warnings] };
    store.setItem(keyOf(key), JSON.stringify(entry));
  } catch {
    // 容量超過などで残せなくても、遷移そのものは成立させる（警告は出せないだけ）。
  }
}

/** 警告を取り出す（読んだら消す）。壊れていれば・期限切れなら空。 */
export function takeTransitionWarnings(key: string): string[] {
  const entry = readEntry(key);
  clearTransitionWarnings(key);
  return entry?.warnings ?? [];
}

/** 置いた警告を消す（表示後に閉じた時など）。 */
export function clearTransitionWarnings(key: string): void {
  const store = storage();
  if (!store) return;
  try {
    store.removeItem(keyOf(key));
  } catch {
    // 消せなくても害はない（次に読む時に消える）。
  }
}

/** 警告を消さずに中身だけ読む（表示側の初期化など、消すかどうかを後で決めたい時）。 */
export function readStashedWarnings(key: string): string[] {
  return readEntry(key)?.warnings ?? [];
}
