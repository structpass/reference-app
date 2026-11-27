import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { TransitionWarnings } from '@/components/shared/transition-warnings';
import { stashTransitionWarnings } from '@/lib/transition-warnings';

// d1477: 4 つの伝票 view が警告バナーを実際に置いているかを固定する（配線の回帰）。
// 画面の部品単体ではなく、view ページの中にいることを見る。

const { fetchOneMock, statusActionsMock } = vi.hoisted(() => ({
  fetchOneMock: vi.fn(),
  statusActionsMock: vi.fn(() => ({ statusActions: [], transitioning: false })),
}));

vi.mock('next/navigation', () => ({
  useParams: () => ({ id: '12' }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
}));

vi.mock('@/hooks/use-fetch-one', () => ({
  useFetchOne: () => ({
    item: {
      id: 12,
      shipmentNo: 'SHP-1',
      shipmentDate: '2026-11-22',
      warehouseId: 8,
      warehouse: { id: 8, name: '新潟倉庫', code: 'WH-NIIGATA' },
      destination: '検証',
      carrier: null,
      status: 'CONFIRMED',
      lines: [],
    },
    loading: false,
    loadError: false,
    reload: vi.fn(),
    retrying: false,
  }),
}));

vi.mock('@/hooks/use-crud-api', () => ({
  useCrudApi: () => ({ fetchOne: fetchOneMock, update: vi.fn() }),
}));

vi.mock('@/components/shared/feature-guard', () => ({
  FeatureGuard: ({ children }: { children: React.ReactNode }) => children,
}));

vi.mock('@/features/shipments', () => ({
  ShipmentForm: () => <div data-testid="shipment-form" />,
  useShipmentStatusActions: () => statusActionsMock(),
}));

import ViewShipmentPage from '@/app/dashboard/shipments/[id]/view/page';

describe('出荷の参照画面の警告バナー（d1477）', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  it('遷移の警告が置かれていれば、伝票の表の上に出す', async () => {
    stashTransitionWarnings('/shipments/12', ['在庫不足の警告']);
    render(<ViewShipmentPage />);

    expect(await screen.findByText('在庫が不足しています')).toBeInTheDocument();
    expect(screen.getByText('在庫不足の警告')).toBeInTheDocument();
    // 表（明細）より前に出る（在庫不足を見落としたまま明細を読ませない）。
    const alert = screen.getByRole('alert');
    const form = screen.getByTestId('shipment-form');
    expect(alert.compareDocumentPosition(form) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('警告が無ければ、参照画面はバナーを出さない', () => {
    render(<ViewShipmentPage />);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
