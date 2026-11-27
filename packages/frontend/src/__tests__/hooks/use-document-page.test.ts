import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useDocumentPage } from '@/hooks/use-document-page';
import { takeTransitionWarnings as takeStashed } from '@/lib/transition-warnings';

vi.mock('@/lib/api-client', () => ({
  default: {
    put: vi.fn(),
  },
}));

vi.mock('react-hot-toast', () => ({
  default: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

import apiClient from '@/lib/api-client';
import toast from 'react-hot-toast';

describe('useDocumentPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('初期状態でtransitioningがfalseであること', () => {
    const { result } = renderHook(() =>
      useDocumentPage({ basePath: '/receivings', entityName: '入荷' }),
    );
    expect(result.current.transitioning).toBe(false);
  });

  describe('confirmDocument', () => {
    it('確定APIを呼びtrueを返すこと', async () => {
      vi.mocked(apiClient.put).mockResolvedValue({ data: {} });

      const { result } = renderHook(() =>
        useDocumentPage({ basePath: '/receivings', entityName: '入荷' }),
      );

      let success: boolean = false;
      await act(async () => {
        success = await result.current.confirmDocument(1);
      });

      expect(success).toBe(true);
      expect(apiClient.put).toHaveBeenCalledWith('/receivings/1/confirm');
      expect(toast.success).toHaveBeenCalledWith('入荷を確定しました');
    });

    it('エラー時にfalseを返すこと', async () => {
      vi.mocked(apiClient.put).mockRejectedValue({
        response: { data: { error: { message: 'DRAFT以外は確定不可' } } },
      });

      const { result } = renderHook(() =>
        useDocumentPage({ basePath: '/receivings', entityName: '入荷' }),
      );

      let success: boolean = true;
      await act(async () => {
        success = await result.current.confirmDocument(1);
      });

      expect(success).toBe(false);
      expect(toast.error).toHaveBeenCalledWith('DRAFT以外は確定不可');
    });
  });

  describe('complete', () => {
    it('完了APIを呼ぶこと', async () => {
      vi.mocked(apiClient.put).mockResolvedValue({ data: {} });

      const { result } = renderHook(() =>
        useDocumentPage({ basePath: '/receivings', entityName: '入荷' }),
      );

      await act(async () => {
        await result.current.complete(1);
      });

      expect(apiClient.put).toHaveBeenCalledWith('/receivings/1/complete');
    });
  });

  describe('ship', () => {
    it('出荷完了APIを呼ぶこと', async () => {
      vi.mocked(apiClient.put).mockResolvedValue({ data: {} });

      const { result } = renderHook(() =>
        useDocumentPage({ basePath: '/shipments', entityName: '出荷' }),
      );

      await act(async () => {
        await result.current.ship(1);
      });

      expect(apiClient.put).toHaveBeenCalledWith('/shipments/1/ship');
    });
  });
  describe('応答の警告（d1477）', () => {
    it('確定の応答に warnings があれば、遷移先の画面へ渡す（トーストにも触れる）', async () => {
      vi.mocked(apiClient.put).mockResolvedValue({
        data: {
          success: true,
          data: { id: 1, status: 'CONFIRMED' },
          warnings: ['商品 3: 在庫不足 (現在庫: 1, 出荷数: 5)'],
        },
      });

      const { result } = renderHook(() =>
        useDocumentPage({ basePath: '/shipments', entityName: '出荷' }),
      );

      let success = false;
      await act(async () => {
        success = await result.current.confirmDocument(1);
      });

      expect(success).toBe(true);
      // 再読み込みをまたいで出すため、画面側が読む場所へ置かれている。
      expect(takeStashed('/shipments/1')).toEqual(['商品 3: 在庫不足 (現在庫: 1, 出荷数: 5)']);
      // 警告がある時は、素の「確定しました」だけで終わらせない。
      expect(toast.success).toHaveBeenCalledWith('出荷を確定しました（確認が必要な点があります）');
    });

    it('warnings が無ければ素の完了メッセージで、置き場には何も残さない', async () => {
      vi.mocked(apiClient.put).mockResolvedValue({ data: { success: true, data: {} } });

      const { result } = renderHook(() =>
        useDocumentPage({ basePath: '/shipments', entityName: '出荷' }),
      );

      await act(async () => {
        await result.current.confirmDocument(1);
      });

      expect(toast.success).toHaveBeenCalledWith('出荷を確定しました');
      expect(takeStashed('/shipments/1')).toEqual([]);
    });

    it('warnings の形が壊れていても落ちない（文字列だけ拾う）', async () => {
      vi.mocked(apiClient.put).mockResolvedValue({
        data: { success: true, data: {}, warnings: ['在庫不足', 42, '', null] },
      });

      const { result } = renderHook(() =>
        useDocumentPage({ basePath: '/shipments', entityName: '出荷' }),
      );

      await act(async () => {
        await result.current.confirmDocument(1);
      });

      expect(takeStashed('/shipments/1')).toEqual(['在庫不足']);
    });
  });
});
