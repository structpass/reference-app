import { describe, it, expect, beforeEach, vi } from 'vitest';
import { StrictMode } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TransitionWarnings } from '@/components/shared/transition-warnings';
import { stashTransitionWarnings, takeTransitionWarnings } from '@/lib/transition-warnings';

/**
 * d1477: 出荷確定の在庫不足警告を画面に出す。
 * 仕様（B-2_shipment.md）は「在庫不足の場合: 警告メッセージを表示（処理は続行可能）」を
 * 求めているが、応答の warnings を読む配線が無く、画面には何も出ていなかった。
 */
describe('<TransitionWarnings>', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  it('置かれた警告を、在庫不足として見出しと明細で出す', async () => {
    stashTransitionWarnings('/shipments/12', [
      '商品 3: 在庫不足 (現在庫: 1, 出荷数: 5)',
      '商品 8: 在庫不足 (現在庫: 0, 出荷数: 2)',
    ]);

    render(<TransitionWarnings storageKey="/shipments/12" />);

    expect(await screen.findByText('在庫が不足しています')).toBeInTheDocument();
    expect(screen.getByText('商品 3: 在庫不足 (現在庫: 1, 出荷数: 5)')).toBeInTheDocument();
    expect(screen.getByText('商品 8: 在庫不足 (現在庫: 0, 出荷数: 2)')).toBeInTheDocument();
    // 確定は済んでいることを伝える（警告だけ見せて「失敗した」と誤解させない）。
    expect(screen.getByText(/このまま確定しています/)).toBeInTheDocument();
  });

  it('読み上げの対象に載せる（role=alert）', async () => {
    stashTransitionWarnings('/shipments/12', ['在庫不足']);
    render(<TransitionWarnings storageKey="/shipments/12" />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('在庫が不足しています');
  });

  it('警告が無ければ何も出さない', () => {
    const { container } = render(<TransitionWarnings storageKey="/shipments/12" />);
    expect(container).toBeEmptyDOMElement();
  });

  it('別の伝票の警告は出さない', async () => {
    stashTransitionWarnings('/shipments/99', ['他の伝票の警告']);
    const { container } = render(<TransitionWarnings storageKey="/shipments/12" />);
    expect(container).toBeEmptyDOMElement();
    // 別の伝票の警告は残す（その画面を開いた時に出す）。
    expect(takeTransitionWarnings('/shipments/99')).toEqual(['他の伝票の警告']);
  });

  it('閉じると消え、再読み込みしても出し直さない', async () => {
    stashTransitionWarnings('/shipments/12', ['在庫不足']);
    const user = userEvent.setup();
    const { unmount } = render(<TransitionWarnings storageKey="/shipments/12" />);

    await user.click(await screen.findByRole('button', { name: '閉じる' }));
    await waitFor(() => expect(screen.queryByText('在庫が不足しています')).not.toBeInTheDocument());

    unmount();
    const { container } = render(<TransitionWarnings storageKey="/shipments/12" />);
    expect(container).toBeEmptyDOMElement();
  });

  it('表示は 1 度だけ（再読み込みで同じ警告を繰り返さない）', async () => {
    stashTransitionWarnings('/shipments/12', ['在庫不足']);
    const { unmount } = render(<TransitionWarnings storageKey="/shipments/12" />);
    expect(await screen.findByText('在庫が不足しています')).toBeInTheDocument();
    unmount();

    const { container } = render(<TransitionWarnings storageKey="/shipments/12" />);
    expect(container).toBeEmptyDOMElement();
  });
  // d1477: React の開発モードは effect を 2 回走らせる。素直に取り出すと 1 度目で消えた後に
  // 2 度目が空を読み、警告が出ない（実測）。StrictMode でも出ることを固定する。
  it('StrictMode（effect が 2 回走る）でも警告を出す', async () => {
    stashTransitionWarnings('/shipments/strict', ['在庫不足']);
    render(
      <StrictMode>
        <TransitionWarnings storageKey="/shipments/strict" />
      </StrictMode>,
    );
    expect(await screen.findByText('在庫が不足しています')).toBeInTheDocument();
  });

  it('鍵が変われば取り直す（別の伝票へ移った時）', async () => {
    stashTransitionWarnings('/shipments/a', ['A の警告']);
    stashTransitionWarnings('/shipments/b', ['B の警告']);
    const { rerender } = render(<TransitionWarnings storageKey="/shipments/a" />);
    expect(await screen.findByText('A の警告')).toBeInTheDocument();

    rerender(<TransitionWarnings storageKey="/shipments/b" />);
    expect(await screen.findByText('B の警告')).toBeInTheDocument();
  });
});
