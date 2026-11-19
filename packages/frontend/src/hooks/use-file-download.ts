'use client';

import { useCallback } from 'react';
import apiClient from '@/lib/api-client';
import { saveBlob } from '@/lib/blob-download';
import toast from 'react-hot-toast';

export function useFileDownload() {
  const download = useCallback(
    async (url: string, filename: string, params?: Record<string, unknown>) => {
      try {
        const res = await apiClient.get(url, {
          params,
          responseType: 'blob',
        });
        saveBlob(new Blob([res.data]), filename);
        toast.success('ファイルをダウンロードしました');
      } catch {
        toast.error('ダウンロードに失敗しました');
      }
    },
    [],
  );

  /**
   * クライアント側で生成済みの文字列をファイルとしてダウンロードさせる。
   * サーバー fetch を伴わない（取込エラー CSV のフロント生成等で使用）。
   */
  const downloadText = useCallback((content: string, filename: string, mimeType = 'text/csv') => {
    try {
      saveBlob(new Blob([content], { type: mimeType }), filename);
      toast.success('ファイルをダウンロードしました');
    } catch {
      toast.error('ダウンロードに失敗しました');
    }
  }, []);

  return { download, downloadText };
}
