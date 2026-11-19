/**
 * APIレスポンスからエラーメッセージを抽出するユーティリティ
 */
export function extractErrorMessage(err: unknown, fallback: string): string {
  const resp = (err as { response?: { data?: { error?: { message?: string } } } })?.response;
  return resp?.data?.error?.message || fallback;
}

/**
 * 「対象が無い」を表す応答（HTTP 404）か。
 *
 * 詳細・編集の画面は「取得できなかった（再試行できる）」と「無い（もう戻れない）」を
 * 別の表示にする。後者を失敗として扱うと、削除済みの対象を開いた時に
 * 「読み込めませんでした＋再試行」が出て、押しても永久に戻らない（d1374）。
 * 404 は API が「その id のものは無い」と答えた結果なので、失敗ではなく不在として扱う。
 */
export function isNotFoundError(err: unknown): boolean {
  const status = (err as { response?: { status?: number } })?.response?.status;
  return status === 404;
}
