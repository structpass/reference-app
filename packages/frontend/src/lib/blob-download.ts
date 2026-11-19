/**
 * Blob を `<a download>` 経由でブラウザに保存させる共通処理（d1311）。
 *
 * なぜ共通にするか: 保存の手順（object URL の作成 → a の生成 → click → 後始末）が、
 * 一覧の書き出し（useFileDownload）と掲示の添付ダウンロード（announcements/lib/api）で
 * 別々に実装されていた。片方だけが click の例外時に URL を解放せず、メモリの解放漏れになる。
 * 通信・toast・throw の扱いは呼び元ごとに違う（一覧は toast を出す・添付は投げる）ので、
 * ここでは保存の手順と後始末だけを共有する。
 *
 * cleanup 保証: click が例外を投げても URL を解放する（finally）。解放は次フレーム以降に
 * 遅らせる: `a.click()` は同期で返るが、ブラウザが保存を始めるのは次フレーム以降のため、
 * 即時に revoke すると保存が失敗しうる。rAF の無い環境（jsdom 等）では setTimeout(0) で代替する。
 */
export function saveBlob(blob: Blob, filename: string): void {
  const objectUrl = URL.createObjectURL(blob);
  // a の生成も try の中に置く: 生成で例外が出ても、作った URL は必ず解放する。
  let link: HTMLAnchorElement | null = null;
  try {
    link = document.createElement('a');
    link.href = objectUrl;
    link.setAttribute('download', filename);
    document.body.appendChild(link);
    link.click();
  } finally {
    link?.remove();
    deferRevoke(objectUrl);
  }
}

/** object URL の解放を次フレーム以降へ遅らせる（即時解放で保存が失敗するのを避ける）。 */
function deferRevoke(objectUrl: string): void {
  const defer =
    typeof requestAnimationFrame !== 'undefined'
      ? requestAnimationFrame
      : (cb: () => void) => setTimeout(cb, 0);
  defer(() => URL.revokeObjectURL(objectUrl));
}
