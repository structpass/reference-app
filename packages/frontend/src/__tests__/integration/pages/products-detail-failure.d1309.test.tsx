import { describe, it, expect, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { render, screen, waitFor } from '../_helpers/render-page';
import { apiPath } from '../_helpers/api-base';
import { server } from '../../mocks/server';
import { makeProduct } from '@/__tests__/factories';
import EditProductPage from '@/app/dashboard/products/[id]/page';
import ViewProductPage from '@/app/dashboard/products/[id]/view/page';

/**
 * d1309: 商品の編集・詳細で、取得の失敗（503・通信断）を「見つかりませんでした」に潰さず、
 * 共通の失敗表示（LoadFailed）と再試行を出す。再試行で 200 に戻れば中身を出す。
 *
 * d600 で一覧は直したが、専用フック（useProducts.fetchProduct）が失敗を null に潰していたため、
 * 詳細・編集だけ「商品が見つかりませんでした」と嘘の案内になり、再試行の導線も無かった。
 */

vi.mock('next/navigation', () => ({
  useParams: () => ({ id: 'prod-1' }),
  useRouter: () => ({ push: vi.fn(), back: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

const FAILURE_MESSAGE = '記載の情報を読み込めませんでした。';
const NOT_FOUND_MESSAGE = '商品が見つかりませんでした';

describe.each([
  ['詳細', ViewProductPage],
  ['編集', EditProductPage],
])('商品%s画面の取得失敗 (d1309)', (_label, Page) => {
  it('503 を「見つかりません」に潰さず、失敗の表示と再試行を出し、再試行で復帰する', async () => {
    const user = userEvent.setup();
    let failing = true;
    const product = makeProduct({ id: 'prod-1', name: '再試行で戻る商品' });
    server.use(
      http.get(apiPath('/products/:id'), () =>
        failing
          ? HttpResponse.json({ error: { message: 'unavailable' } }, { status: 503 })
          : HttpResponse.json({ data: product }),
      ),
    );

    render(<Page />);

    // 失敗の表示が出て、再試行できる。
    expect(await screen.findByText(FAILURE_MESSAGE)).toBeInTheDocument();
    const retry = screen.getByRole('button', { name: '再試行' });
    // 「存在しない」と断定しない（失敗と不存在を混ぜない）。
    expect(screen.queryByText(NOT_FOUND_MESSAGE)).not.toBeInTheDocument();

    // 再試行で 200 に戻ると中身が出る。
    failing = false;
    await user.click(retry);
    expect(await screen.findByDisplayValue('再試行で戻る商品')).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: '再試行' })).not.toBeInTheDocument(),
    );
  });

  it('200 で data が null の時だけ「見つかりません」を出す（正当な不存在との区別）', async () => {
    server.use(http.get(apiPath('/products/:id'), () => HttpResponse.json({ data: null })));

    render(<Page />);

    expect(await screen.findByText(NOT_FOUND_MESSAGE)).toBeInTheDocument();
    expect(screen.queryByText(FAILURE_MESSAGE)).not.toBeInTheDocument();
  });

  // d1374: 削除済みの商品を開くと API は 404 を返す（不在の返し方）。これを失敗として扱うと
  // 「読み込めませんでした＋再試行」が出て、押しても永久に戻らない（再試行しても 404 のため）。
  it('404 は「見つかりません」を出し、再試行を出さない（削除済みを開いた時）', async () => {
    server.use(
      http.get(apiPath('/products/:id'), () =>
        HttpResponse.json({ error: { message: 'Product not found' } }, { status: 404 }),
      ),
    );

    render(<Page />);

    expect(await screen.findByText(NOT_FOUND_MESSAGE)).toBeInTheDocument();
    expect(screen.queryByText(FAILURE_MESSAGE)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '再試行' })).not.toBeInTheDocument();
  });
});
