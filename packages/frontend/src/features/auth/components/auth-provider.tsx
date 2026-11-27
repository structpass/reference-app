'use client';

import { useState, useEffect, useCallback, type ReactNode } from 'react';
import type { User } from '@struct-pass/shared';
import { AuthContext } from '@/features/auth/hooks/use-auth';
import apiClient from '@/lib/api-client';
import { resetColumnWidthsStore } from '@/features/user-table-column-widths';
import toast from 'react-hot-toast';
import { resolveHttpUrl } from '@/lib/url-guard';
import { cachedGet, invalidateReadCache } from '@/lib/read-cache';

// identity SoT は rete (OIDC IdP)。ログアウト後は reference 側の /login（自動SSO再開があるため
// rete のセッションが生きていると即再ログインされてしまう）を経由せず、rete 自身のログイン画面へ
// フルページ遷移する（ref-0031）。rete /login はセッション有無に関わらずフォームを表示するため、
// 開発統括の意思で再ログインするまで確実にログイン画面が保たれる。
const DEFAULT_RETE_URL = 'http://localhost:3010';
// v2-420: ビルド時環境の汚染で javascript: 等の危険スキームが href に焼き込まれるのを防ぐ。
// 検証は共通の url-guard に寄せる（global-nav.tsx と同型・同一の入口）。
const RETE_URL = resolveHttpUrl(process.env.NEXT_PUBLIC_RETE_URL, DEFAULT_RETE_URL);
const RETE_LOGIN_URL = `${RETE_URL}/login`;

/** `/auth/me` の控えの寿命（d1434）。画面を移るたびに取り直さないための短い寿命。 */
const ME_CACHE_TTL_MS = 30_000;
const ME_CACHE_KEY = 'auth:me';

/** `/auth/me` の応答（`{ success, data }`）。 */
interface MeResponse {
  data: User;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // Always try to fetch current user via cookie-based auth
    cachedGet<MeResponse>(ME_CACHE_KEY, '/auth/me', { ttlMs: ME_CACHE_TTL_MS })
      .then((res) => setUser(res.data))
      .catch(() => {
        // No valid cookie — user is not authenticated
      })
      .finally(() => setLoading(false));
  }, []);

  // rete の表示個人設定（縞模様 / ref-0037）の写しは d1264/d1265 で廃止した。
  // reference のブラウザには rete アプリのセッションが無く、呼んでも 401 がコンソールに残るだけで
  // 何も写せなかった。行の縞は reference の既定色（--sp-row-stripe）のまま使う。

  const refreshUser = useCallback(async () => {
    // 明示的な取り直しは控えを捨てて取り直す（権限変更などをすぐ反映する）。
    const res = await cachedGet<MeResponse>(ME_CACHE_KEY, '/auth/me', {
      ttlMs: ME_CACHE_TTL_MS,
      force: true,
    });
    setUser(res.data);
  }, []);

  const logout = useCallback(async () => {
    let logoutUrl: string | null = null;
    try {
      const res = await apiClient.post('/auth/logout');
      // d1282: サーバーが Rete の end_session URL を返したら、そこへ移って SSO セッションも終わらせる。
      // 返らない時（id_token 無し・IdP 不達）は従来どおり Rete のログイン画面へ移る。
      const candidate = (res.data?.data as { logoutUrl?: string | null } | undefined)?.logoutUrl;
      logoutUrl = typeof candidate === 'string' ? candidate : null;
    } catch {
      // Clear client state even if server call fails
    }
    resetColumnWidthsStore();
    // ログアウト時は控えを全部捨てる（次の利用者に前の人の権限・設定を見せない）。
    invalidateReadCache();
    setUser(null);
    toast.success('ログアウトしました');
    // d1369: サーバー応答の遷移先も http(s) に限る（壊れた・想定外の値で危険スキームへ飛ばさない）。
    window.location.href = resolveHttpUrl(logoutUrl, RETE_LOGIN_URL);
  }, []);

  return (
    <AuthContext.Provider value={{ user, loading, logout, refreshUser }}>
      {children}
    </AuthContext.Provider>
  );
}
