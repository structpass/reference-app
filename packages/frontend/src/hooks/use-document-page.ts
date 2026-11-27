'use client';

import { useState, useCallback } from 'react';
import apiClient from '@/lib/api-client';
import { extractErrorMessage } from '@/lib/error-utils';
import { stashTransitionWarnings } from '@/lib/transition-warnings';
import toast from 'react-hot-toast';

interface UseDocumentPageOptions {
  basePath: string;
  entityName: string;
}

/** 状態遷移の応答から警告の配列を読む（載っていなければ空）。 */
export function readResponseWarnings(body: unknown): string[] {
  if (!body || typeof body !== 'object') return [];
  const raw = (body as { warnings?: unknown }).warnings;
  if (!Array.isArray(raw)) return [];
  return raw.filter((item): item is string => typeof item === 'string' && item.length > 0);
}

export function useDocumentPage(options: UseDocumentPageOptions) {
  const { basePath, entityName } = options;
  const [transitioning, setTransitioning] = useState(false);

  const transition = useCallback(
    async (id: string | number, action: string, actionLabel: string): Promise<boolean> => {
      setTransitioning(true);
      try {
        // 応答を読む（d1477）。バックエンドは確定時に在庫不足の警告を warnings へ載せて返す。
        // 読まずに捨てると、画面は「確定しました」だけを出し、在庫がマイナスになることを
        // 知らせられない（仕様 B-2_shipment.md は警告バナーの表示を要求している）。
        const response = await apiClient.put(`${basePath}/${id}/${action}`);
        const warnings = readResponseWarnings(response?.data);
        if (warnings.length > 0) {
          // 遷移の後は表示中の伝票を取り直すため再読み込みする。この場で出すと消えるので、
          // 読み込みをまたいで残る場所へ渡す（画面側が取り出してバナーで出す）。
          stashTransitionWarnings(`${basePath}/${id}`, warnings);
          toast.success(`${entityName}を${actionLabel}しました（確認が必要な点があります）`);
        } else {
          toast.success(`${entityName}を${actionLabel}しました`);
        }
        return true;
      } catch (err: unknown) {
        toast.error(extractErrorMessage(err, `${entityName}の${actionLabel}に失敗しました`));
        return false;
      } finally {
        setTransitioning(false);
      }
    },
    [basePath, entityName],
  );

  const confirmDocument = useCallback(
    (id: string | number) => transition(id, 'confirm', '確定'),
    [transition],
  );

  const complete = useCallback(
    (id: string | number) => transition(id, 'complete', '完了'),
    [transition],
  );

  const ship = useCallback(
    (id: string | number) => transition(id, 'ship', '出荷完了'),
    [transition],
  );

  return { confirmDocument, complete, ship, transitioning };
}
