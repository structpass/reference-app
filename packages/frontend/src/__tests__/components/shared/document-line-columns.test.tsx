import { useState } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  createPlannedActualQtyColumns,
  createProductColumn,
} from '@/components/shared/document-line-columns';

/**
 * 予定数量・実績数量の共通列（d1373）。
 *
 * 実績数量の「空欄 → undefined」の分岐が一度も実行されていなかったため、入力の操作から固定する。
 * あわせて、行の写しに 1 項目だけ書き換えても他の項目（品目・行番号）が消えないことを見る。
 *
 * 入力は値が props で決まる形（制御）なので、試験ではフォームと同じく「変更を受けて状態を
 * 持ち直す」小さな入れ物を挟む。そうしないと打鍵が前の値へ積み上がり、実際の画面と違う動きになる。
 */
interface TestLine {
  lineNo: number;
  productId: string;
  plannedQty: number;
  actualQty?: number;
}

function renderColumns(line: TestLine, isView = false) {
  const onChange = vi.fn();

  function Harness() {
    const [current, setCurrent] = useState(line);
    const columns = createPlannedActualQtyColumns<TestLine>(isView);
    const planned = columns.find((c) => c.key === 'plannedQty')!;
    const actual = columns.find((c) => c.key === 'actualQty')!;
    const handleChange = (index: number, updated: TestLine) => {
      onChange(index, updated);
      setCurrent(updated);
    };

    return (
      <div>
        <div data-testid="planned">{planned.render(current, 0, handleChange)}</div>
        <div data-testid="actual">{actual.render(current, 0, handleChange)}</div>
      </div>
    );
  }

  render(<Harness />);
  return { onChange };
}

describe('createPlannedActualQtyColumns', () => {
  it('実績数量を空欄にすると undefined になること（0 と区別する）', async () => {
    const user = userEvent.setup();
    const { onChange } = renderColumns({
      lineNo: 1,
      productId: 'p-1',
      plannedQty: 5,
      actualQty: 3,
    });

    await user.clear(screen.getByDisplayValue('3'));

    expect(onChange).toHaveBeenCalled();
    const [, updated] = onChange.mock.calls.at(-1)!;
    expect(updated.actualQty).toBeUndefined();
    // 行の他の項目は消えない（写しに 1 項目だけ書き換える）。
    expect(updated).toMatchObject({ lineNo: 1, productId: 'p-1', plannedQty: 5 });
  });

  it('実績数量を入力すると数値になること', async () => {
    const user = userEvent.setup();
    const { onChange } = renderColumns({ lineNo: 2, productId: 'p-2', plannedQty: 4 });

    await user.type(screen.getByTestId('actual').querySelector('input')!, '7');

    const [, updated] = onChange.mock.calls.at(-1)!;
    expect(updated.actualQty).toBe(7);
    expect(updated).toMatchObject({ lineNo: 2, productId: 'p-2' });
  });

  it('予定数量を変えると数値になり、他の項目は残ること', async () => {
    const user = userEvent.setup();
    const { onChange } = renderColumns({ lineNo: 3, productId: 'p-3', plannedQty: 1 });

    const planned = screen.getByTestId('planned').querySelector('input')!;
    await user.clear(planned);
    await user.type(planned, '9');

    const [, updated] = onChange.mock.calls.at(-1)!;
    expect(updated.plannedQty).toBe(9);
    expect(updated).toMatchObject({ lineNo: 3, productId: 'p-3' });
  });

  it('予定数量を空欄にすると 0 になること（数量は未入力にしない）', async () => {
    const user = userEvent.setup();
    const { onChange } = renderColumns({ lineNo: 4, productId: 'p-4', plannedQty: 8 });

    await user.clear(screen.getByTestId('planned').querySelector('input')!);

    const [, updated] = onChange.mock.calls.at(-1)!;
    expect(updated.plannedQty).toBe(0);
  });

  it('参照時は入力欄を出さず、数量を文字で表示すること', () => {
    renderColumns({ lineNo: 5, productId: 'p-5', plannedQty: 6, actualQty: 2 }, true);

    expect(screen.getByTestId('planned')).toHaveTextContent('6');
    expect(screen.getByTestId('actual')).toHaveTextContent('2');
    expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument();
  });

  it('参照時で実績が未入力なら「-」を表示すること', () => {
    renderColumns({ lineNo: 6, productId: 'p-6', plannedQty: 6 }, true);

    expect(screen.getByTestId('actual')).toHaveTextContent('-');
  });
});

describe('createProductColumn', () => {
  it('編集時は商品名と検索ボタンを出し、押すと行の index で検索を開くこと', async () => {
    const user = userEvent.setup();
    const openProductSearch = vi.fn();
    const columns = createProductColumn<TestLine>(false, {
      getProductDisplay: () => 'りんご',
      openProductSearch,
    });

    render(<div>{columns.render({ lineNo: 7, productId: 'p-7', plannedQty: 1 }, 2, vi.fn())}</div>);

    expect(screen.getByText('りんご')).toBeInTheDocument();
    await user.click(screen.getByRole('button'));
    expect(openProductSearch).toHaveBeenCalledWith(2);
  });

  it('未選択の時は「商品を選択」を出すこと', () => {
    const columns = createProductColumn<TestLine>(false, {
      getProductDisplay: () => 'りんご',
      openProductSearch: vi.fn(),
    });

    render(<div>{columns.render({ lineNo: 8, productId: '', plannedQty: 1 }, 0, vi.fn())}</div>);

    expect(screen.getByText('商品を選択')).toBeInTheDocument();
  });

  it('参照時は検索ボタンを出さず、商品名だけを表示すること', () => {
    const columns = createProductColumn<TestLine>(true, {
      getProductDisplay: () => 'りんご',
      openProductSearch: vi.fn(),
    });

    render(<div>{columns.render({ lineNo: 9, productId: 'p-9', plannedQty: 1 }, 0, vi.fn())}</div>);

    expect(screen.getByText('りんご')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
