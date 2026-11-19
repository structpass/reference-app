'use client';

import type { SelectOption } from '@/hooks/use-select-options';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

/**
 * 倉庫マスタを選択肢へ変換する（伝票フォーム・一覧の絞り込みで同じ値・同じ並びを使う）。
 *
 * 引数は `Warehouse` そのものではなく「id と name を持つもの」にしてある。一覧画面は
 * `/warehouses` の応答を必要最小限の形で受けており、DTO 型を要求すると呼び側で型を合わせる
 * キャストが要る（d1373: 4 画面に同じ式が手書きされていた）。
 */
export const mapWarehouse = (w: { id: number; name: string }) => ({
  value: String(w.id),
  label: w.name,
});

interface WarehouseFieldProps {
  isView: boolean;
  value: number;
  options: SelectOption[];
  error?: string;
  onChange: (warehouseId: number) => void;
}

/**
 * 入荷・出荷・棚卸の伝票フォームが共有する倉庫欄。
 * 参照時は名称を読み取り専用で出し、編集時は倉庫マスタから選ばせる。
 */
export function WarehouseField({ isView, value, options, error, onChange }: WarehouseFieldProps) {
  return (
    <FormField label="倉庫" required={!isView} error={error}>
      {isView ? (
        <Input
          readOnly
          disabled
          value={options.find((o) => o.value === String(value))?.label ?? '-'}
        />
      ) : (
        <Select value={value ? String(value) : ''} onValueChange={(val) => onChange(Number(val))}>
          <SelectTrigger className="w-full">
            <SelectValue placeholder="倉庫を選択" />
          </SelectTrigger>
          <SelectContent>
            {options.map((opt) => (
              <SelectItem key={opt.value} value={opt.value}>
                {opt.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </FormField>
  );
}
