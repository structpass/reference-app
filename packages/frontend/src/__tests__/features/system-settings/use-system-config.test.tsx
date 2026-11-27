import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import type { ReactNode } from 'react';

const { cachedGetMock } = vi.hoisted(() => ({ cachedGetMock: vi.fn() }));

vi.mock('@/lib/read-cache', () => ({ cachedGet: cachedGetMock }));

import {
  SystemConfigProvider,
  useSystemConfig,
  useSystemConfigLoader,
} from '@/features/system-settings/hooks/use-system-config';

/**
 * 公開設定の取得（d1520）。前は試験が無く、取得・失敗時の倒し方・polling・focus 復帰・
 * 取り直しが壊れても緑のまま通った。ここで 1 経路ずつ固定する。
 */
describe('useSystemConfigLoader', () => {
  beforeEach(() => {
    cachedGetMock.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('mount で公開設定を 1 回取り、値と loaded を返す', async () => {
    cachedGetMock.mockResolvedValue({ data: { 'app.title': '構造管理' } });

    const { result } = renderHook(() => useSystemConfigLoader());

    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.config).toEqual({ 'app.title': '構造管理' });
    expect(cachedGetMock).toHaveBeenCalledTimes(1);
    const [key, url, options] = cachedGetMock.mock.calls[0];
    expect(key).toBe('settings:public-config');
    expect(url).toBe('/system-settings/public/config');
    // polling の間隔（60 秒）より短い寿命で控える（多セッション伝播を遅らせない）。
    expect(options.force).toBe(false);
    expect(options.ttlMs).toBeGreaterThan(0);
    expect(options.ttlMs).toBeLessThan(60_000);
  });

  it('応答に data が無ければ空の設定にする', async () => {
    cachedGetMock.mockResolvedValue({});

    const { result } = renderHook(() => useSystemConfigLoader());

    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.config).toEqual({});
  });

  it('取得に失敗しても loaded にし、空の設定のまま画面を止めない', async () => {
    cachedGetMock.mockRejectedValue(new Error('boom'));

    const { result } = renderHook(() => useSystemConfigLoader());

    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.config).toEqual({});
  });

  it('reload({ force: true }) は控えを捨てて取り直し、新しい値で置き換える', async () => {
    cachedGetMock.mockResolvedValueOnce({ data: { mode: 'old' } });
    const { result } = renderHook(() => useSystemConfigLoader());
    await waitFor(() => expect(result.current.loaded).toBe(true));

    cachedGetMock.mockResolvedValueOnce({ data: { mode: 'new' } });
    await act(async () => {
      await result.current.reload({ force: true });
    });

    expect(result.current.config).toEqual({ mode: 'new' });
    const last = cachedGetMock.mock.calls.at(-1);
    expect(last?.[2].force).toBe(true);
    expect(last?.[2].ttlMs).toBeLessThan(60_000);
  });

  it('60 秒ごと・画面の復帰時に取り直し、片付けた後は取りに行かない（多セッション伝播）', async () => {
    vi.useFakeTimers();
    cachedGetMock.mockResolvedValue({ data: {} });

    const { unmount } = renderHook(() => useSystemConfigLoader());
    // mount の取得を済ませる（時計を進めずにマイクロタスクだけ流す）。
    await act(async () => {});
    const afterMount = cachedGetMock.mock.calls.length;
    expect(afterMount).toBe(1);

    await act(async () => {
      vi.advanceTimersByTime(60_000);
    });
    expect(cachedGetMock.mock.calls.length).toBe(2);

    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(cachedGetMock.mock.calls.length).toBe(3);

    unmount();
    await act(async () => {
      vi.advanceTimersByTime(120_000);
      window.dispatchEvent(new Event('focus'));
    });
    // 片付けの後は、時計が進んでも復帰しても取りに行かない。
    expect(cachedGetMock.mock.calls.length).toBe(3);
  });
});

describe('useSystemConfig', () => {
  beforeEach(() => {
    cachedGetMock.mockReset();
  });

  it('get は未設定なら既定値、getNumber は数値にできなければ既定値を返す', async () => {
    cachedGetMock.mockResolvedValue({ data: { name: '構造管理', count: '3', broken: 'abc' } });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <SystemConfigProvider>{children}</SystemConfigProvider>
    );

    const { result } = renderHook(() => useSystemConfig(), { wrapper });

    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.get('name')).toBe('構造管理');
    expect(result.current.get('missing', '既定')).toBe('既定');
    expect(result.current.getNumber('count')).toBe(3);
    expect(result.current.getNumber('missing', 7)).toBe(7);
    // 数値にできない値は既定値へ倒す（画面に NaN を出さない）。
    expect(result.current.getNumber('broken', 5)).toBe(5);
  });
});
