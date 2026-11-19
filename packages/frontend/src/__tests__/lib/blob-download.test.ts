import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { saveBlob } from '@/lib/blob-download';

/**
 * d1311: Blob 保存の共通処理。固定するのは ①クリックの例外時も URL を解放する（finally）
 * ②解放は次フレーム以降（即時解放で保存が失敗しない）③rAF の無い環境では setTimeout(0)
 * ④渡した Blob をそのまま使う（MIME を変えない）。
 */
describe('saveBlob (d1311)', () => {
  const click = vi.fn();
  const remove = vi.fn();
  const setAttribute = vi.fn();
  let revoke: ReturnType<typeof vi.fn>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let createElementSpy: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let appendChildSpy: any;

  beforeEach(() => {
    vi.clearAllMocks();
    // 例外を仕込む試験があるため、呼び出しの記録だけでなく実装も戻す。
    click.mockReset();
    remove.mockReset();
    setAttribute.mockReset();
    revoke = vi.fn();
    vi.stubGlobal('URL', {
      ...URL,
      createObjectURL: vi.fn(() => 'blob:x'),
      revokeObjectURL: revoke,
    });
    vi.stubGlobal('requestAnimationFrame', (cb: () => void) => {
      cb();
      return 0;
    });

    const anchor = {
      href: '',
      setAttribute,
      click,
      remove,
    } as unknown as HTMLAnchorElement;
    const realCreateElement = document.createElement.bind(document);
    createElementSpy = vi.spyOn(document, 'createElement');
    createElementSpy.mockImplementation((tag: string, options?: ElementCreationOptions) =>
      tag === 'a' ? (anchor as unknown as HTMLElement) : realCreateElement(tag, options),
    );
    appendChildSpy = vi.spyOn(document.body, 'appendChild');
    appendChildSpy.mockImplementation((node: Node) => node);
  });

  afterEach(() => {
    createElementSpy.mockRestore();
    appendChildSpy.mockRestore();
    vi.unstubAllGlobals();
  });

  it('ファイル名を download に設定して click し、URL を解放する', () => {
    saveBlob(new Blob(['x']), 'a.csv');

    expect(setAttribute).toHaveBeenCalledWith('download', 'a.csv');
    expect(click).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledTimes(1);
    expect(revoke).toHaveBeenCalledWith('blob:x');
  });

  it('click が例外でも URL を解放する（finally）', () => {
    click.mockImplementation(() => {
      throw new Error('boom');
    });

    expect(() => saveBlob(new Blob(['x']), 'a.csv')).toThrow('boom');
    expect(revoke).toHaveBeenCalledWith('blob:x');
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it('a の生成が例外でも URL を解放する（生成も try の中）', () => {
    createElementSpy.mockImplementation(() => {
      throw new Error('dom');
    });

    expect(() => saveBlob(new Blob(['x']), 'a.csv')).toThrow('dom');
    expect(revoke).toHaveBeenCalledWith('blob:x');
  });

  it('解放は次フレーム以降（click の直後には解放しない）', () => {
    let deferred: (() => void) | undefined;
    vi.stubGlobal('requestAnimationFrame', (cb: () => void) => {
      deferred = cb;
      return 0;
    });

    saveBlob(new Blob(['x']), 'a.csv');

    expect(revoke).not.toHaveBeenCalled();
    deferred?.();
    expect(revoke).toHaveBeenCalledWith('blob:x');
  });

  it('rAF の無い環境では setTimeout(0) で解放する', () => {
    vi.useFakeTimers();
    try {
      vi.stubGlobal('requestAnimationFrame', undefined);
      saveBlob(new Blob(['x']), 'a.csv');
      expect(revoke).not.toHaveBeenCalled();
      vi.runAllTimers();
      expect(revoke).toHaveBeenCalledWith('blob:x');
    } finally {
      vi.useRealTimers();
    }
  });

  it('渡した Blob をそのまま使う（MIME を変えない）', () => {
    const createObjectURL = vi.fn(() => 'blob:x');
    vi.stubGlobal('URL', { ...URL, createObjectURL, revokeObjectURL: revoke });
    const blob = new Blob(['x'], { type: 'application/pdf' });

    saveBlob(blob, 'a.pdf');

    expect(createObjectURL).toHaveBeenCalledWith(blob);
  });
});
