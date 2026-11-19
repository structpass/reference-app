/**
 * お知らせの通知日を、閲覧者の端末のタイムゾーンに依らず日本時間の日付で表す（ADR0034 の JST 契約）。
 *
 * 実装: UTC の時刻に +9 時間してから `timeZone: 'UTC'` で組み立てる。端末の TZ を使わないため、
 * どこで開いても同じ日付になる。不正な日時は原文を返す（日付を捏造しない）。
 *
 * 一覧（announcement-list-item）と詳細（announcement-detail）が同じ日付を出すよう、この 1 か所に置く
 * （別々に持つと、日付境界の扱いが片側だけ変わって一覧と詳細で日付がずれる）。
 */
export function formatJstDate(isoString: string): string {
  const jst = new Date(new Date(isoString).getTime() + 9 * 60 * 60 * 1000);
  if (Number.isNaN(jst.getTime())) return isoString;
  return jst.toLocaleDateString('ja-JP', {
    timeZone: 'UTC',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
}
