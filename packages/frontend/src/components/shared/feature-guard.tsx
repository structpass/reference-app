'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { isValidObjectTypeKey, type FeatureId, type PermissionAction } from '@struct-pass/shared';
import { LoadFailed } from '@/components/shared/load-failed';
import { fetchObjectTypesStrict } from '@/features/custom-ledger/lib/api';
import { usePermissions } from '@/hooks/use-permissions';
import { useObjectTypePermission } from '@/hooks/use-object-type-permission';

interface FeatureGuardProps {
  featureId: FeatureId;
  action: PermissionAction;
  /** 権限不足時の redirect 先。未指定時は `/dashboard/{featureId}` */
  fallbackPath?: string;
  children: ReactNode;
}

/**
 * 機能別ページに権限ガードを設置する component。
 *
 * `useFeatureGuard` hook 版が `useEffect` で redirect していたため、permission 確定後の
 * 最初の paint で children が描画されてしまう (React の render → paint → effect 順序) 問題を
 * 解消する。本 component は render 中に permission を判定し、不可なら children を mount せず
 * `null` を返す。判定確定後に useEffect で redirect。
 *
 * 設計方針:
 * - loaded=false: 何も描画しない (`null`)。permission fetch 確定まで children 不在
 * - loaded=true && (error || !permitted): `null` + useEffect で `router.replace(fallbackPath)`
 * - loaded=true && permitted: children を描画
 *
 * children が mount されないので、内部の useState / useEffect / API fetch も走らない。
 * 編集 form のちら見えだけでなく、permitted=false ユーザーの不要 API call も止まる
 * (backend `@Roles` ガード未同期 feature への二重防御)。
 *
 * @example
 * ```tsx
 * export default function NewProductPage() {
 *   return (
 *     <FeatureGuard featureId="products" action="create">
 *       <NewProductPageBody />
 *     </FeatureGuard>
 *   );
 * }
 * ```
 */
export function FeatureGuard({ featureId, action, fallbackPath, children }: FeatureGuardProps) {
  const router = useRouter();
  const { canView, canCreate, canUpdate, canDelete, loaded, error } = usePermissions();

  // useMemo で安定化させる。`fallbackPath` を動的 prop として受け取った将来形態でも、
  // 変化しない限り effect の deps が変わらず `router.replace` 多重発火を防ぐ。
  const resolvedFallback = useMemo(
    () => fallbackPath ?? `/dashboard/${featureId}`,
    [fallbackPath, featureId],
  );

  const checkFn =
    action === 'view'
      ? canView
      : action === 'create'
        ? canCreate
        : action === 'update'
          ? canUpdate
          : canDelete;
  const permitted = checkFn(featureId);
  const shouldRedirect = loaded && (error || !permitted);
  const ready = loaded && !error && permitted;

  useEffect(() => {
    if (shouldRedirect) {
      router.replace(resolvedFallback);
    }
  }, [shouldRedirect, router, resolvedFallback]);

  if (!ready) return null;
  return <>{children}</>;
}

interface ObjectTypeFeatureGuardProps {
  keyParam: string;
  action: PermissionAction;
  fallbackPath?: string;
  children: ReactNode;
}

interface ResolvedObjectType {
  key: string;
  isPreset: boolean;
}

/**
 * 自由定義台帳（ObjectType）の画面用のガード。
 *
 * ObjectTypeのcatalog解決とpermission判定を、ページ本体のmountより前に行うguard。
 * 非presetは動的ID、presetは従来の静的object-types権限を使う。
 *
 * d1472: catalog の取得に**失敗**した時は、黙って /dashboard へ戻さない。読み取りの失敗は
 * 「その台帳が無い（拒否）」とは別で、戻すと画面には何も出ず、再試行の導線も無くなる。
 * 失敗はその場に失敗表示（再試行つき）を出し、拒否（catalog に無い・権限なし）だけを戻す。
 */
export function ObjectTypeFeatureGuard({
  keyParam,
  action,
  fallbackPath = '/dashboard',
  children,
}: ObjectTypeFeatureGuardProps) {
  const router = useRouter();
  const { loaded, error } = usePermissions();
  const [catalogState, setCatalogState] = useState<'loading' | 'ready' | 'denied' | 'error'>(
    'loading',
  );
  const [resolvedType, setResolvedType] = useState<ResolvedObjectType | null>(null);
  // 再試行のたびに catalog を取り直す（d1472）。
  const [reloadVersion, setReloadVersion] = useState(0);
  const [retrying, setRetrying] = useState(false);
  // effect の中から「今は再試行」を読むための写し（state を依存に入れると effect が余計に走る）。
  const retryingRef = useRef(false);
  const currentType = resolvedType?.key === keyParam ? resolvedType : null;
  const objectTypePermission = useObjectTypePermission(keyParam, currentType?.isPreset ?? false);

  const permitted =
    action === 'view'
      ? objectTypePermission.canView()
      : action === 'create'
        ? objectTypePermission.canCreate()
        : action === 'update'
          ? objectTypePermission.canUpdate()
          : objectTypePermission.canDelete();
  const resolved = catalogState === 'ready' && currentType !== null;
  // 取得失敗（catalogState === 'error'）は戻さない。画面に失敗表示を出す（d1472）。
  const shouldRedirect = loaded && (error || catalogState === 'denied' || (resolved && !permitted));
  const ready = loaded && !error && resolved && permitted;

  useEffect(() => {
    let active = true;
    // 再試行の時は失敗表示を残す（loading へ倒すと、取得が返るまで画面が空になる・d1472）。
    if (!retryingRef.current) {
      setCatalogState('loading');
    }
    setResolvedType(null);
    if (!isValidObjectTypeKey(keyParam)) {
      setCatalogState('denied');
      return () => {
        active = false;
      };
    }

    // 再試行は共有に相乗りさせず取り直す（api.ts の規約・d1472）。
    void fetchObjectTypesStrict({ fresh: reloadVersion > 0 })
      .then((types) => {
        if (!active) return;
        const match = types.find(
          (type) =>
            type &&
            type.key === keyParam &&
            isValidObjectTypeKey(type.key) &&
            typeof type.isPreset === 'boolean',
        );
        if (!match) {
          setCatalogState('denied');
          return;
        }
        setResolvedType({ key: match.key, isPreset: match.isPreset });
        setCatalogState('ready');
      })
      .catch(() => {
        if (!active) return;
        setCatalogState('error');
      })
      .finally(() => {
        if (!active) return;
        retryingRef.current = false;
        setRetrying(false);
      });

    return () => {
      active = false;
    };
  }, [keyParam, reloadVersion]);

  useEffect(() => {
    if (shouldRedirect) router.replace(fallbackPath);
  }, [fallbackPath, router, shouldRedirect]);

  const retryCatalog = useCallback(() => {
    retryingRef.current = true;
    setRetrying(true);
    setReloadVersion((version) => version + 1);
  }, []);

  if (catalogState === 'error' && loaded && !error) {
    // 再試行中は失敗表示を残したまま「読み込み直しています…」を出す（押せたか・取り直して
    // いるかが分かるようにする・d1472）。catalogState は loading へ倒さず、要求中の印で表す。
    return (
      <LoadFailed message="台帳の読み込みに失敗しました。" onRetry={retryCatalog} busy={retrying} />
    );
  }
  if (!ready) return null;
  return <>{children}</>;
}
