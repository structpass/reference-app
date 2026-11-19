import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { WarehouseField, mapWarehouse } from '@/components/shared/warehouse-field';

/**
 * 伝票フォーム共通の倉庫欄（d1373）。
 *
 * 共通部品の操作分岐（編集時の倉庫の選択変更・参照時の名称表示）が一度も実行されていなかったため、
 * 画面から同じ操作をして固定する。
 */
describe('WarehouseField', () => {
  const options = [
    mapWarehouse({ id: 1, name: '東京倉庫' }),
    mapWarehouse({ id: 2, name: '大阪倉庫' }),
  ];

  it('参照時は倉庫名を読み取り専用で表示すること', () => {
    render(<WarehouseField isView value={2} options={options} onChange={vi.fn()} />);

    const input = screen.getByDisplayValue('大阪倉庫');
    expect(input).toBeDisabled();
    // 選択の操作要素（トリガ）は出さない。
    expect(screen.queryByRole('button', { name: /倉庫を選択/ })).not.toBeInTheDocument();
  });

  it('編集時は倉庫を選べて、選んだ倉庫の id（数値）を返すこと', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<WarehouseField isView={false} value={1} options={options} onChange={onChange} />);

    // 現在の値（東京倉庫）が出ている。
    const trigger = screen.getByRole('button', { name: /東京倉庫/ });
    expect(trigger).toHaveAttribute('aria-haspopup', 'listbox');

    await user.click(trigger);
    await user.click(await screen.findByRole('option', { name: '大阪倉庫' }));

    // 画面の選択肢は文字列だが、呼び元（フォームの状態）は数値で持つ。
    expect(onChange).toHaveBeenCalledWith(2);
  });

  it('倉庫が未選択でも選択肢を開けること（value 0 の時）', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<WarehouseField isView={false} value={0} options={options} onChange={onChange} />);

    await user.click(screen.getByRole('button', { name: /倉庫を選択/ }));
    await user.click(await screen.findByRole('option', { name: '東京倉庫' }));

    expect(onChange).toHaveBeenCalledWith(1);
  });

  it('参照時で選択肢に無い倉庫 id は「-」を表示すること', () => {
    // 倉庫マスタから消えた倉庫を指す伝票を開いた時（選択肢の取得が済んでいない時も同じ）。
    render(<WarehouseField isView value={99} options={options} onChange={vi.fn()} />);

    expect(screen.getByDisplayValue('-')).toBeInTheDocument();
  });

  it('検証エラーがある時はその文言を出すこと', () => {
    render(
      <WarehouseField
        isView={false}
        value={0}
        options={options}
        error="倉庫は必須です"
        onChange={vi.fn()}
      />,
    );

    expect(screen.getByText('倉庫は必須です')).toBeInTheDocument();
  });
});

describe('mapWarehouse', () => {
  it('id を文字列の value、name を label にすること（画面の選択肢と API の型を揃える）', () => {
    expect(mapWarehouse({ id: 12, name: '名古屋倉庫' })).toEqual({
      value: '12',
      label: '名古屋倉庫',
    });
  });
});
