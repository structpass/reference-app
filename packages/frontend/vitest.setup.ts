import '@testing-library/jest-dom';
import { afterAll, afterEach, beforeAll, vi } from 'vitest';
import { resetReadCacheForTest } from './src/lib/read-cache';
import { server } from './src/__tests__/mocks/server';
import { configure } from '@testing-library/react';

// coverage 実行時は並列負荷で 1 秒以内に API レスポンスが返らないことがあるため、
// waitFor のデフォルトタイムアウトを 10 秒へ拡大（ref-0094・vitest 3 化後の安定化）
configure({ asyncUtilTimeout: 10000 });

// ref-0082: jsdom 未実装 API の polyfill（Radix / pointerEvents 前提の menu 部品テストを可能にする）。
// hasPointerCapture 系は Radix が呼ぶ。scrollIntoView は jsdom 未実装。
if (typeof Element.prototype.hasPointerCapture !== 'function') {
  Element.prototype.hasPointerCapture = () => false;
}
if (typeof Element.prototype.setPointerCapture !== 'function') {
  Element.prototype.setPointerCapture = () => {};
}
if (typeof Element.prototype.releasePointerCapture !== 'function') {
  Element.prototype.releasePointerCapture = () => {};
}
if (typeof Element.prototype.scrollIntoView !== 'function') {
  Element.prototype.scrollIntoView = () => {};
}

// Phase 2B-1 で MSW を導入。Phase 2B-3 (integration spec) で本格利用。
// 現状 handlers.ts は空なので既存 spec への影響はゼロ。
beforeAll(() => server.listen({ onUnhandledRequest: 'bypass' }));
afterEach(() => {
  server.resetHandlers();
  // d1434: 読み取りの控え（module と sessionStorage）を毎回空にする。控えは「同じ画面の間に
  // 使い回す」ためのものなので、試験の間で持ち越すと前の試験の応答が次の試験に混ざる。
  resetReadCacheForTest();
  vi.restoreAllMocks();
});
afterAll(() => server.close());
