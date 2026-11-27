'use client';

import apiClient from '@/lib/api-client';
import { cachedGet, invalidateReadCache } from '@/lib/read-cache';
import type {
  TablePaginationSetting,
  BulkUpdateTablePaginationSettingItem,
  TableId,
} from '@struct-pass/shared';

interface ListPaginationSettingResponse {
  tableId: TableId;
  defaultPageSize: number;
  pageSizeOptions: string;
  createdAt: string;
  updatedAt: string;
  updatedById?: string | null;
  updatedBy?: { id: string; name: string } | null;
}

function toEntity(res: ListPaginationSettingResponse): TablePaginationSetting {
  return {
    tableId: res.tableId,
    defaultPageSize: res.defaultPageSize,
    pageSizeOptions: res.pageSizeOptions,
    createdAt: res.createdAt,
    updatedAt: res.updatedAt,
    updatedById: res.updatedById ?? null,
    updatedBy: res.updatedBy ?? null,
  };
}

/**
 * 一覧ページサイズ設定の控えの寿命（d1434）。管理画面で変えた直後は `force` で取り直す。
 */
const LIST_PAGINATION_CACHE_TTL_MS = 30_000;
const LIST_PAGINATION_CACHE_KEY = 'settings:list-pagination';

/**
 * 一覧ごとのページサイズ設定を取得する（d1434: 短い寿命で控える）。
 * 画面を移るたびに 1 本ずつ積み上がるため、同じ 60 秒の窓では控えを使い回す。
 */
export async function fetchListPaginationSettings(
  options: { force?: boolean } = {},
): Promise<TablePaginationSetting[]> {
  const res = await cachedGet<{ data: ListPaginationSettingResponse[] }>(
    LIST_PAGINATION_CACHE_KEY,
    '/list-pagination-settings',
    { ttlMs: LIST_PAGINATION_CACHE_TTL_MS, force: options.force },
  );
  return (res.data ?? []).map(toEntity);
}

export async function bulkUpdateListPaginationSettings(
  updates: BulkUpdateTablePaginationSettingItem[],
): Promise<TablePaginationSetting[]> {
  const res = await apiClient.put<{ data: ListPaginationSettingResponse[] }>(
    '/list-pagination-settings',
    { updates },
  );
  // 保存した内容で控えを置き換える（次の画面で古い設定を見せない）。
  invalidateReadCache(LIST_PAGINATION_CACHE_KEY);
  return (res.data.data ?? []).map(toEntity);
}
