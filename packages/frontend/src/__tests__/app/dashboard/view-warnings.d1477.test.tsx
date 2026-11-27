import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { stashTransitionWarnings } from '@/lib/transition-warnings';

// d1477・d1520: 警告バナーは 4 つの伝票 view に置かれている。前は出荷だけを試験しており、
// 発注・入荷・棚卸の配線が外れても緑のまま通った。ここで 3 画面の配線を固定する。

vi.mock('next/navigation', () => ({
  useParams: () => ({ id: '12' }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
}));

vi.mock('@/hooks/use-fetch-one', () => ({
  useFetchOne: () => ({
    item: { id: 12, status: 'CONFIRMED', lines: [], items: [] },
    loading: false,
    loadError: false,
    reload: vi.fn(),
    retrying: false,
  }),
}));

vi.mock('@/hooks/use-crud-api', () => ({
  useCrudApi: () => ({ fetchOne: vi.fn(), update: vi.fn() }),
}));

vi.mock('@/components/shared/feature-guard', () => ({
  FeatureGuard: ({ children }: { children: React.ReactNode }) => children,
}));

vi.mock('@/features/orders', () => ({
  OrderForm: () => <div data-testid="doc-form" />,
  useOrderStatusActions: () => ({ statusActions: [], transitioning: false }),
}));

vi.mock('@/features/receivings', () => ({
  ReceivingForm: () => <div data-testid="doc-form" />,
  useReceivingStatusActions: () => ({ statusActions: [], transitioning: false }),
}));

vi.mock('@/features/stocktakings', () => ({
  StocktakingForm: () => <div data-testid="doc-form" />,
  useStocktakingStatusActions: () => ({ statusActions: [], transitioning: false }),
}));

import ViewOrderPage from '@/app/dashboard/orders/[id]/view/page';
import ViewReceivingPage from '@/app/dashboard/receivings/[id]/view/page';
import ViewStocktakingPage from '@/app/dashboard/stocktakings/[id]/view/page';

const VIEW_PAGES = [
  { label: '発注', storageKey: '/orders/12', Page: ViewOrderPage },
  { label: '入荷', storageKey: '/receivings/12', Page: ViewReceivingPage },
  { label: '棚卸', storageKey: '/stocktakings/12', Page: ViewStocktakingPage },
];

describe('伝票の参照画面の警告バナー（d1477・d1520）', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  for (const { label, storageKey, Page } of VIEW_PAGES) {
    it(`${label}の参照画面は、遷移の警告を表の上に出す`, async () => {
      stashTransitionWarnings(storageKey, ['在庫不足の警告']);
      render(<Page />);

      expect(await screen.findByText('在庫が不足しています')).toBeInTheDocument();
      expect(screen.getByText('在庫不足の警告')).toBeInTheDocument();
      // 明細（フォーム）より前に出る（警告を見落としたまま明細を読ませない）。
      const alert = screen.getByRole('alert');
      const form = screen.getByTestId('doc-form');
      expect(alert.compareDocumentPosition(form) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it(`${label}の参照画面は、警告が無ければバナーを出さない`, () => {
      render(<Page />);
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });
  }
});
