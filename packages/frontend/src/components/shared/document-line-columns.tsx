'use client';

import type { LineColumn } from '@/components/shared/line-items-table';
import { ProductLineCell } from '@/components/shared/product-line-cell';
import { Input } from '@/components/ui/input';

interface ProductColumnContext {
  getProductDisplay: (productId: string) => string;
  openProductSearch: (index: number) => void;
}

/** 商品選択セルの列。入荷・出荷・棚卸で同じ列定義を使う。 */
export function createProductColumn<TLine extends { productId: string }>(
  isView: boolean,
  { getProductDisplay, openProductSearch }: ProductColumnContext,
  width = '40%',
): LineColumn<TLine> {
  return {
    key: 'productId',
    label: '商品',
    width,
    render: (line, index) => (
      <ProductLineCell
        isView={isView}
        productId={line.productId}
        getProductDisplay={getProductDisplay}
        onSearch={() => openProductSearch(index)}
      />
    ),
  };
}

interface PlannedActualLine {
  plannedQty: number;
  actualQty?: number;
}

/** 予定数量・実績数量の列。入荷と出荷で同じ列定義を使う。 */
export function createPlannedActualQtyColumns<TLine extends PlannedActualLine>(
  isView: boolean,
): LineColumn<TLine>[] {
  /**
   * 行の写しに 1 項目だけ書き換えて返す。
   *
   * `{ ...line, plannedQty: … } as TLine` のようなキャストをしないのは、TLine が
   * 「予定数量と実績数量を持つ」以上の形（品目・行番号など）を各画面で足しているため。
   * 写しを作ってから代入すれば、TLine のまま型が通り、増えた項目を潰さない（d1373）。
   */
  const withField = (line: TLine, patch: Partial<PlannedActualLine>): TLine => {
    const next = { ...line };
    return Object.assign(next, patch);
  };

  return [
    {
      key: 'plannedQty',
      label: '予定数量',
      width: '20%',
      render: (line, index, onChange) =>
        isView ? (
          <span>{line.plannedQty}</span>
        ) : (
          <Input
            type="number"
            min={1}
            value={line.plannedQty}
            onChange={(e) =>
              onChange(index, withField(line, { plannedQty: Number(e.target.value) || 0 }))
            }
          />
        ),
    },
    {
      key: 'actualQty',
      label: '実績数量',
      width: '20%',
      render: (line, index, onChange) =>
        isView ? (
          <span>{line.actualQty ?? '-'}</span>
        ) : (
          <Input
            type="number"
            min={0}
            value={line.actualQty ?? ''}
            onChange={(e) => {
              // 空欄は「未入力」として undefined にする（0 と区別する）。
              const val = e.target.value === '' ? undefined : Number(e.target.value);
              onChange(index, withField(line, { actualQty: val }));
            }}
          />
        ),
    },
  ];
}
