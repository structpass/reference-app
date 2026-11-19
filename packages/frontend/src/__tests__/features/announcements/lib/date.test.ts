import { describe, it, expect } from 'vitest';
import { formatJstDate } from '@/features/announcements/lib/date';

/**
 * d1314: お知らせの通知日は、一覧と詳細で同じ日本時間の日付になる（ADR0034 の JST 契約）。
 * 固定するのは ①UTC の日付境界（15:00）を跨ぐ時の翌日表示 ②明示オフセット付きの入力
 * ③不正な文字列は原文を返す（日付を捏造しない）。
 *
 * 端末 TZ に依存しないことは、実装が `+9h → timeZone: 'UTC'` で組む構造で担保する
 * （テストの時間軸は vitest.config.ts で TZ=UTC に固定されている）。
 */
describe('formatJstDate (d1314)', () => {
  it('UTC 15:00 は日本時間の翌日として出る（日付境界）', () => {
    expect(formatJstDate('2026-08-01T15:00:00Z')).toBe('2026/08/02');
    expect(formatJstDate('2026-08-01T14:59:00Z')).toBe('2026/08/01');
  });

  it('明示オフセット付きの時刻も日本時間の日付に揃える', () => {
    expect(formatJstDate('2026-08-02T00:00:00+09:00')).toBe('2026/08/02');
    expect(formatJstDate('2026-08-01T23:59:00+09:00')).toBe('2026/08/01');
    expect(formatJstDate('2026-08-01T18:00:00-05:00')).toBe('2026/08/02');
  });

  it('不正な文字列は原文を返す（日付を捏造しない）', () => {
    expect(formatJstDate('not-a-date')).toBe('not-a-date');
    expect(formatJstDate('')).toBe('');
  });
});
