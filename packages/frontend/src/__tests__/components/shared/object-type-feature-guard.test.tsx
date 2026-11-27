import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { PERMISSION_ACTIONS, type PermissionAction } from '@struct-pass/shared';
import { ObjectTypeFeatureGuard } from '@/components/shared/feature-guard';
import { PermissionsProvider } from '@/contexts/permissions-provider';
import apiClient from '@/lib/api-client';
import { fetchObjectTypesStrict } from '@/features/custom-ledger/lib/api';

const replaceMock = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: replaceMock }),
}));

vi.mock('@/lib/api-client', () => ({
  default: { get: vi.fn() },
}));

vi.mock('@/features/custom-ledger/lib/api', () => ({
  fetchObjectTypesStrict: vi.fn(),
}));

vi.mock('@/features/auth/hooks/use-auth', () => ({
  useAuth: () => ({
    user: { id: 'u1', name: 'tester', role: 'SYS_ADMIN' },
    loading: false,
    logout: vi.fn(),
    refreshUser: vi.fn(),
  }),
  AuthContext: { Provider: ({ children }: { children: React.ReactNode }) => children },
}));

const catalog = [
  {
    id: 10,
    key: 'supplier-score',
    name: '仕入先評価',
    icon: 'clipboard-check',
    sortOrder: 6,
    isPreset: false,
    createdAt: '2026-08-01T00:00:00.000Z',
    updatedAt: '2026-08-01T00:00:00.000Z',
  },
  {
    id: 1,
    key: 'product',
    name: '商品',
    icon: 'package',
    sortOrder: 1,
    isPreset: true,
    createdAt: '2026-08-01T00:00:00.000Z',
    updatedAt: '2026-08-01T00:00:00.000Z',
  },
];

function permission(featureId: string, overrides: Partial<Record<string, boolean>> = {}) {
  return {
    featureId,
    canView: true,
    canCreate: true,
    canUpdate: true,
    canDelete: true,
    ...overrides,
  };
}

function renderGuard(keyParam: string, action: PermissionAction) {
  return render(
    <PermissionsProvider>
      <ObjectTypeFeatureGuard keyParam={keyParam} action={action} fallbackPath="/dashboard">
        <div data-testid="guarded-child">protected content</div>
      </ObjectTypeFeatureGuard>
    </PermissionsProvider>,
  );
}

describe('<ObjectTypeFeatureGuard>', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(fetchObjectTypesStrict).mockResolvedValue(catalog);
  });

  it.each(PERMISSION_ACTIONS)(
    '非presetの動的権限で %s が許可された場合だけ children を mount する',
    async (action) => {
      vi.mocked(apiClient.get).mockResolvedValue({
        data: { data: { permissions: [permission('object-type:supplier-score')] } },
      });

      renderGuard('supplier-score', action);

      await waitFor(() => expect(screen.getByTestId('guarded-child')).toBeInTheDocument());
      expect(replaceMock).not.toHaveBeenCalled();
    },
  );

  it('非presetは閲覧権限なしで書込権限だけあっても拒否する', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({
      data: {
        data: {
          permissions: [
            permission('object-type:supplier-score', { canView: false, canCreate: true }),
          ],
        },
      },
    });

    renderGuard('supplier-score', 'create');

    await waitFor(() => expect(replaceMock).toHaveBeenCalledWith('/dashboard'));
    expect(screen.queryByTestId('guarded-child')).not.toBeInTheDocument();
  });

  it('catalogに存在しないキーは本体を mount せず拒否する', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({
      data: { data: { permissions: [permission('object-type:missing')] } },
    });

    renderGuard('missing', 'view');

    await waitFor(() => expect(replaceMock).toHaveBeenCalledWith('/dashboard'));
    expect(screen.queryByTestId('guarded-child')).not.toBeInTheDocument();
  });

  it('presetは静的 object-types 権限で判定する', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({
      data: { data: { permissions: [permission('object-types')] } },
    });

    renderGuard('product', 'view');

    await waitFor(() => expect(screen.getByTestId('guarded-child')).toBeInTheDocument());
    expect(replaceMock).not.toHaveBeenCalled();
  });
  // d1472: catalog の取得失敗は「拒否」ではない。黙って戻さず、失敗表示と再試行を出す。
  it('catalog の取得に失敗した時は戻さず、失敗表示と再試行を出す', async () => {
    vi.mocked(fetchObjectTypesStrict).mockRejectedValue(new Error('boom'));

    renderGuard('supplier-score', 'view');

    expect(await screen.findByText('台帳の読み込みに失敗しました。')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '再試行' })).toBeInTheDocument();
    expect(replaceMock).not.toHaveBeenCalled();
    expect(screen.queryByTestId('guarded-child')).not.toBeInTheDocument();
  });

  it('再試行で取り直し、成功すれば本体を mount する', async () => {
    vi.mocked(fetchObjectTypesStrict).mockRejectedValueOnce(new Error('boom'));
    vi.mocked(apiClient.get).mockResolvedValue({
      data: { data: { permissions: [permission('object-type:supplier-score')] } },
    });

    const { default: userEvent } = await import('@testing-library/user-event');
    const user = userEvent.setup();
    renderGuard('supplier-score', 'view');

    await user.click(await screen.findByRole('button', { name: '再試行' }));

    await waitFor(() => expect(screen.getByTestId('guarded-child')).toBeInTheDocument());
    expect(replaceMock).not.toHaveBeenCalled();
  });
  // d1472: 再試行中も失敗表示を残す（押せたか・取り直しているかが分かる）。
  it('再試行中は失敗表示のまま「読み込み直しています…」を出す', async () => {
    vi.mocked(fetchObjectTypesStrict).mockRejectedValueOnce(new Error('boom'));

    const { default: userEvent } = await import('@testing-library/user-event');
    const user = userEvent.setup();
    renderGuard('supplier-score', 'view');

    // 2 回目の取得は返さない（要求中の状態を観測する）。
    let resolveSecond!: (value: Awaited<ReturnType<typeof fetchObjectTypesStrict>>) => void;
    vi.mocked(fetchObjectTypesStrict).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSecond = resolve;
        }) as ReturnType<typeof fetchObjectTypesStrict>,
    );

    await user.click(await screen.findByRole('button', { name: '再試行' }));

    expect(await screen.findByText('読み込み直しています…')).toBeInTheDocument();
    // 失敗の文言と再試行のボタンは残る（画面が空にならない）。
    expect(screen.getByText('台帳の読み込みに失敗しました。')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '再試行' })).toBeDisabled();

    resolveSecond(catalog);
    await waitFor(() => expect(screen.getByTestId('guarded-child')).toBeInTheDocument());
  });
});
