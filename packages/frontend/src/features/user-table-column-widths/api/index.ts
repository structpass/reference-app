import type { TableId, UserTableColumnWidth } from '@struct-pass/shared';
import apiClient from '@/lib/api-client';
import { cachedGet, invalidateReadCache } from '@/lib/read-cache';

/**
 * 列幅の shape は shared の UserTableColumnWidth が単一ソース
 * （backend UserTableColumnWidthResponseDto も同型・手同期は不要）。
 * 既存利用箇所の後方互換のためここから再 export する。
 */
export type { UserTableColumnWidth };

const BASE = '/user-table-column-widths';

/**
 * 列幅の控えの寿命（d1434）。表ごとに 1 本ずつ、画面を移るたびに積み上がるため控える。
 * 列幅は自分で動かした時しか変わらず、その時は控えを捨てるので、寿命は長めでよい。
 * 幅を変えた直後は控えを捨てる（次の画面で古い幅を使わない）。
 */
const COLUMN_WIDTHS_CACHE_TTL_MS = 300_000;
const columnWidthsKey = (tableId: TableId) => `settings:column-widths:${tableId}`;

/** 列幅を取得する（d1434: 短い寿命で控える）。`force` で取り直す。 */
export async function fetchColumnWidths(
  tableId: TableId,
  options: { force?: boolean } = {},
): Promise<UserTableColumnWidth[]> {
  const res = await cachedGet<{ data?: UserTableColumnWidth[] }>(
    columnWidthsKey(tableId),
    `${BASE}/${tableId}`,
    { ttlMs: COLUMN_WIDTHS_CACHE_TTL_MS, force: options.force },
  );
  return res.data ?? [];
}

export async function upsertColumnWidth(
  tableId: TableId,
  columnKey: string,
  width: number,
): Promise<UserTableColumnWidth> {
  const res = await apiClient.put(`${BASE}/${tableId}/${encodeURIComponent(columnKey)}`, {
    width,
  });
  // 幅を変えたら控えを捨てる（次に開いた時に古い幅を使わない）。
  invalidateReadCache(columnWidthsKey(tableId));
  // backend は ok(dto) で包む → res.data.data が DTO 本体（getMine と同じ平坦 shape）
  return res.data.data as UserTableColumnWidth;
}
