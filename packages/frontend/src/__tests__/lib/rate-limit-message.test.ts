import { describe, it, expect } from 'vitest';
import { RATE_LIMIT_MESSAGE } from '@/lib/rate-limit-message';

/**
 * d1418・d1519: 429 は「待てば直る」失敗。文言は 1 か所で持ち、toast と画面の失敗表示で
 * 同じ言葉を使う。どの失敗に添えるかは、その失敗自身の応答（429 かどうか）で決める。
 */
describe('rate-limit-message（d1418・d1519）', () => {
  it('文言は「少し待てば直る」ことが分かる日本語（英語・内部コードを出さない）', () => {
    expect(RATE_LIMIT_MESSAGE).toContain('少し待って');
    expect(RATE_LIMIT_MESSAGE).not.toMatch(/Throttler|Too Many Requests|429/);
  });
});
