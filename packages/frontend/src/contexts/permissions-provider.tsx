'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useAuth } from '@/features/auth/hooks/use-auth';
import { cachedGet } from '@/lib/read-cache';

/**
 * 権限の控えの寿命（d1434）。画面を移るたびに 1 本ずつ積み上がるため短く控える。
 * 権限を変えた後は `refresh()` が控えを捨てて取り直すので、古い権限のまま操作はできない。
 */
const PERMISSIONS_CACHE_TTL_MS = 30_000;
const PERMISSIONS_CACHE_KEY = 'auth:my-permissions';

export interface PermissionEntry {
  featureId: string;
  canView: boolean;
  canCreate: boolean;
  canUpdate: boolean;
  canDelete: boolean;
}

/** `/permissions/my-permissions` の応答。 */
interface MyPermissionsResponse {
  data?: { permissions?: PermissionEntry[] };
}

interface PermissionsContextValue {
  permissions: PermissionEntry[];
  loaded: boolean;
  error: boolean;
  refresh: () => Promise<void>;
}

const PermissionsContext = createContext<PermissionsContextValue | null>(null);

/**
 * ユーザー権限を 1 度だけ fetch し、Provider 配下の hook で共有するための Context。
 *
 * 設計方針:
 * - `AuthProvider` 配下に置き、auth 解決 (loading=false && user) を待ってから fetch
 * - mount 時に `/permissions/my-permissions` を 1 回 fetch
 * - 配下の `usePermissions` / `<FeatureGuard>` はキャッシュを参照（多重 fetch しない）
 * - 権限変更後（matrix の保存等）は `refresh()` で再 fetch
 * - fetch 失敗時は fail-closed（loaded=true / error=true）
 * - unmount 時の dangling promise 対応として mountedRef gate を持つ
 */
export function PermissionsProvider({ children }: { children: React.ReactNode }) {
  const { user, loading: authLoading } = useAuth();
  const [permissions, setPermissions] = useState<PermissionEntry[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState(false);
  const inflightRef = useRef<Promise<void> | null>(null);
  /** 進行中の取得が「明示的な取り直し」で始まったものか（d1518）。 */
  const inflightForcedRef = useRef(false);
  /**
   * 何回目の取得か（d1518）。取り直しと初回の取得が同時に走れるようになったため、
   * 後から解決した古い応答で新しい権限を上書きしないよう、最新の取得だけを画面へ反映する。
   */
  const loadGenerationRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  /**
   * 権限を読み込む。初回だけ控えを使い、明示的な `refresh()` は常に取り直す
   * （呼び元は権限を変えた直後に呼ぶため、控えを返すと変更が反映されない）。
   */
  const load = useCallback(async (force: boolean): Promise<void> => {
    // 二重 fetch 抑止（matrix 保存後の refresh が連打されても 1 リクエストにまとめる）。
    // ただし明示的な取り直し（force）は、変更前から走っている取得には相乗らない（d1518）。
    // 相乗ると、権限を変えた直後でも変更前の応答を新しい値として受けてしまう。
    // 同時に走った取り直しどうしは、1 本にまとめる。
    const current = inflightRef.current;
    if (current && (inflightForcedRef.current || !force)) return current;
    // 自分の取得を後から比べられるよう、作った約束を控える（後発の取り直しが
    // 控えを置き換えた時に、そちらを消さないため）。
    let self: Promise<void> | null = null;
    const generation = loadGenerationRef.current + 1;
    loadGenerationRef.current = generation;
    const latest = () => mountedRef.current && loadGenerationRef.current === generation;
    const promise = (async () => {
      try {
        const res = await cachedGet<MyPermissionsResponse>(
          PERMISSIONS_CACHE_KEY,
          '/permissions/my-permissions',
          { ttlMs: PERMISSIONS_CACHE_TTL_MS, force },
        );
        // 後から始めた取得が既に画面を更新している時は、古い応答を反映しない。
        if (!latest()) return;
        setPermissions(res.data?.permissions ?? []);
        setError(false);
        setLoaded(true);
      } catch {
        if (!latest()) return;
        setError(true);
        setLoaded(true);
      } finally {
        // 後から始めた取り直しが控えを置き換えている時は、そちらを消さない。
        if (self && inflightRef.current === self) {
          inflightRef.current = null;
          inflightForcedRef.current = false;
        }
      }
    })();
    self = promise;
    inflightRef.current = promise;
    inflightForcedRef.current = force;
    return promise;
  }, []);

  useEffect(() => {
    // auth が解決するまで permission fetch を遅延させる:
    // - authLoading=true: /auth/me 進行中。permission API は 401 になる可能性 → 待つ
    // - user=null && authLoading=false: 未ログイン。middleware が /login へ redirect する。
    //   ここで fetch しても無意味なので skip。
    if (authLoading) return;
    if (!user) return;
    void load(false);
  }, [authLoading, user, load]);

  /** 明示的な取り直し（控えを捨てて取り直す）。 */
  const refresh = useCallback(async (): Promise<void> => {
    await load(true);
  }, [load]);

  const value = useMemo<PermissionsContextValue>(
    () => ({ permissions, loaded, error, refresh }),
    [permissions, loaded, error, refresh],
  );

  return <PermissionsContext.Provider value={value}>{children}</PermissionsContext.Provider>;
}

export function usePermissionsContext(): PermissionsContextValue {
  const ctx = useContext(PermissionsContext);
  if (!ctx) {
    throw new Error('usePermissionsContext must be used within <PermissionsProvider>');
  }
  return ctx;
}
