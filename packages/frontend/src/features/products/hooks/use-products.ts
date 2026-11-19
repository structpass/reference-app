'use client';

import { useCallback } from 'react';
import type { Product, CreateProductDto, UpdateProductDto } from '@struct-pass/shared';
import apiClient from '@/lib/api-client';
import { extractErrorMessage, isNotFoundError } from '@/lib/error-utils';
import toast from 'react-hot-toast';

/**
 * 商品の個別取得・作成・更新・削除を行うフック
 * 一覧取得は useListPage を使用すること
 */
export function useProducts() {
  const fetchProduct = useCallback(async (id: string): Promise<Product | null> => {
    try {
      const res = await apiClient.get(`/products/${id}`);
      return res.data.data;
    } catch (err) {
      // 404 は「その id の商品が無い」という答え（削除済み・古いリンク）で、失敗ではない（d1374）。
      // null を返すと画面は「商品が見つかりませんでした」を出し、再試行の導線は出さない。
      if (isNotFoundError(err)) return null;
      // 404 以外の読み取りの失敗は呼び元（useFetchOne）へ投げ、画面に「取得できなかった」を出す。
      // ここで null に潰すと、useFetchOne は null を「見つからない」として扱うため、
      // 失敗が「商品が見つかりませんでした」と嘘の案内になり、再試行の導線も出ない
      // （d600 の残り・共通の useCrudApi と同じ契約）。
      toast.error('商品の取得に失敗しました');
      throw err;
    }
  }, []);

  const createProduct = useCallback(async (data: CreateProductDto): Promise<boolean> => {
    try {
      await apiClient.post('/products', data);
      toast.success('商品を登録しました');
      return true;
    } catch (err: unknown) {
      toast.error(extractErrorMessage(err, '商品の登録に失敗しました'));
      return false;
    }
  }, []);

  const updateProduct = useCallback(
    async (id: string, data: UpdateProductDto): Promise<boolean> => {
      try {
        await apiClient.put(`/products/${id}`, data);
        toast.success('更新が完了しました');
        return true;
      } catch (err: unknown) {
        toast.error(extractErrorMessage(err, '商品の更新に失敗しました'));
        return false;
      }
    },
    [],
  );

  const deleteProduct = useCallback(async (id: string): Promise<boolean> => {
    try {
      await apiClient.delete(`/products/${id}`);
      toast.success('商品を削除しました');
      return true;
    } catch {
      toast.error('商品の削除に失敗しました');
      return false;
    }
  }, []);

  return {
    fetchProduct,
    createProduct,
    updateProduct,
    deleteProduct,
  };
}
