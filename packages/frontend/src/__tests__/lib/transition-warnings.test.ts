import { describe, it, expect, beforeEach } from 'vitest';
import {
  clearTransitionWarnings,
  TRANSITION_WARNING_TTL_MS,
  readStashedWarnings,
  stashTransitionWarnings,
  takeTransitionWarnings,
} from '@/lib/transition-warnings';

/**
 * d1477: 状態遷移の警告を、再読み込みをまたいで 1 度だけ出すための置き場。
 * 鍵は遷移した伝票に結び付け、読んだら消えることを固定する。
 */
describe('transition-warnings', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  it('置いた警告を、同じ鍵で取り出せる（読むと消える）', () => {
    stashTransitionWarnings('/shipments/12', ['在庫不足']);
    expect(takeTransitionWarnings('/shipments/12')).toEqual(['在庫不足']);
    // 2 度目は空（再読み込みのたびに出し続けない）。
    expect(takeTransitionWarnings('/shipments/12')).toEqual([]);
  });

  it('別の伝票の警告は出さない', () => {
    stashTransitionWarnings('/shipments/12', ['在庫不足']);
    expect(takeTransitionWarnings('/shipments/13')).toEqual([]);
    expect(takeTransitionWarnings('/shipments/12')).toEqual(['在庫不足']);
  });

  it('空の警告は置かない（前の警告を消さない）', () => {
    stashTransitionWarnings('/shipments/12', ['在庫不足']);
    stashTransitionWarnings('/shipments/12', []);
    expect(takeTransitionWarnings('/shipments/12')).toEqual(['在庫不足']);
  });

  it('壊れた値は空として扱い、落ちない', () => {
    window.sessionStorage.setItem('reference:transition-warnings:/shipments/1', '{壊れ');
    expect(takeTransitionWarnings('/shipments/1')).toEqual([]);
    window.sessionStorage.setItem('reference:transition-warnings:/shipments/2', '{"a":1}');
    expect(takeTransitionWarnings('/shipments/2')).toEqual([]);
  });

  it('文字列以外は捨てる', () => {
    stashTransitionWarnings('/shipments/1', ['在庫不足', '', 42 as unknown as string]);
    expect(takeTransitionWarnings('/shipments/1')).toEqual(['在庫不足']);
  });

  it('消せる（表示後に閉じた時）', () => {
    stashTransitionWarnings('/shipments/1', ['在庫不足']);
    clearTransitionWarnings('/shipments/1');
    expect(takeTransitionWarnings('/shipments/1')).toEqual([]);
  });

  it('読まずに中身だけ確かめられる（表示側の初期化用）', () => {
    stashTransitionWarnings('/shipments/1', ['在庫不足']);
    expect(readStashedWarnings('/shipments/1')).toEqual(['在庫不足']);
    // 覗いただけでは消えない。
    expect(takeTransitionWarnings('/shipments/1')).toEqual(['在庫不足']);
  });
  it('古い警告は出さない（遷移の後に表示されない経路を通った時・d1477）', () => {
    // 期限（5 分）を超えて置かれていた警告は、後で同じ伝票を開いても出さない。
    const old = Date.now() - TRANSITION_WARNING_TTL_MS - 1000;
    window.sessionStorage.setItem(
      'reference:transition-warnings:/shipments/1',
      JSON.stringify({ at: old, warnings: ['古い在庫不足'] }),
    );
    expect(takeTransitionWarnings('/shipments/1')).toEqual([]);
    // 読んだ時に消える（残さない）。
    expect(window.sessionStorage.getItem('reference:transition-warnings:/shipments/1')).toBeNull();
  });

  it('期限内なら出し、置いた時刻を記録する', () => {
    stashTransitionWarnings('/shipments/2', ['在庫不足']);
    const raw = window.sessionStorage.getItem('reference:transition-warnings:/shipments/2');
    const entry = JSON.parse(raw ?? '{}') as { at?: number };
    expect(typeof entry.at).toBe('number');
    expect(Math.abs((entry.at ?? 0) - Date.now())).toBeLessThan(5000);
    expect(takeTransitionWarnings('/shipments/2')).toEqual(['在庫不足']);
  });

  it('古い形（配列だけ）は読まない（形が違えば空）', () => {
    window.sessionStorage.setItem(
      'reference:transition-warnings:/shipments/3',
      JSON.stringify(['古い形の警告']),
    );
    expect(takeTransitionWarnings('/shipments/3')).toEqual([]);
  });
});
