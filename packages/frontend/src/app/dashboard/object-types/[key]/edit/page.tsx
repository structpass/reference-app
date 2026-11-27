'use client';

import { use, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { List, Save } from 'lucide-react';
import toast from 'react-hot-toast';
import {
  EditPageLoader,
  EditPageNotFound,
  EditPageShell,
} from '@/components/shared/edit-page-shell';
import { FormCard } from '@/components/shared/form-card';
import { FeatureGuard } from '@/components/shared/feature-guard';
import { Button } from '@/components/ui/button';
import {
  getObjectTypeRequestError,
  ObjectTypeForm,
  type ObjectTypeFormValues,
} from '@/features/object-types/components/object-type-form';
import { LoadFailed } from '@/components/shared/load-failed';
import {
  fetchObjectTypeByKeyStrict,
  updateObjectType,
  type ObjectTypeResponse,
} from '@/features/custom-ledger/lib/api';
import { invalidateObjectTypeCatalog } from '@/features/custom-ledger/lib/catalog-events';

const FORM_ID = 'object-type-edit-form';

export default function EditObjectTypePage({ params }: { params: Promise<{ key: string }> }) {
  const { key } = use(params);
  return (
    <FeatureGuard featureId="object-types" action="update" fallbackPath="/dashboard/object-types">
      <EditObjectTypePageBody keyParam={key} />
    </FeatureGuard>
  );
}

function EditObjectTypePageBody({ keyParam }: { keyParam: string }) {
  const router = useRouter();
  const [objectType, setObjectType] = useState<ObjectTypeResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 取得の失敗（500・通信断・403）と不在（404）を分けて持つ（d1469）。
  const [loadError, setLoadError] = useState(false);
  const [reloadVersion, setReloadVersion] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError(false);
    // 不在（404）と取得の失敗を分ける（失敗を「見つかりません」に潰すと、実在する台帳を
    // 不在と断定して再試行の導線も出ない・d1469）。
    void fetchObjectTypeByKeyStrict(keyParam).then((lookup) => {
      if (!active) return;
      if (lookup.status === 'error') {
        setLoadError(true);
        setObjectType(null);
        setLoading(false);
        return;
      }
      setObjectType(lookup.status === 'ok' ? lookup.type : null);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [keyParam, reloadVersion]);

  // 再試行は押した瞬間に処理中へ倒す（連打で重複取得しない）。
  const retryLoad = () => {
    setLoading(true);
    setReloadVersion((version) => version + 1);
  };

  const handleSubmit = async (values: ObjectTypeFormValues) => {
    setSubmitting(true);
    setError(null);
    try {
      await updateObjectType(keyParam, {
        name: values.name,
        icon: values.icon || null,
        sortOrder: values.sortOrder,
        fieldDefs: values.fieldDefs.map(({ id: _id, ...field }) => field),
      });
      toast.success('台帳を更新しました');
      // 名称・アイコン・表示順の変更を同じ dashboard セッションの左メニューへ出す。key は不変で
      // 動的権限（object-type:<key>）の集合は変わらないため、取り直すのは catalog だけでよい。
      invalidateObjectTypeCatalog();
      router.push('/dashboard/object-types');
    } catch (requestError) {
      setError(getObjectTypeRequestError(requestError, '台帳の更新に失敗しました。'));
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <EditPageShell title="台帳を編集" compact actions={null}>
        <EditPageLoader />
      </EditPageShell>
    );
  }
  if (loadError) {
    return (
      <EditPageShell title="台帳を編集" compact actions={null}>
        <LoadFailed message="台帳の読み込みに失敗しました。" onRetry={retryLoad} />
      </EditPageShell>
    );
  }
  if (!objectType) {
    return (
      <EditPageShell title="台帳を編集" compact actions={null}>
        <EditPageNotFound message="指定された台帳が見つかりませんでした。" />
      </EditPageShell>
    );
  }
  if (objectType.isPreset) {
    return (
      <EditPageShell title="台帳を編集" compact actions={null}>
        <EditPageNotFound message="プリセットの構造は変更できません。" />
      </EditPageShell>
    );
  }

  const initialValues: ObjectTypeFormValues = {
    key: objectType.key,
    name: objectType.name,
    icon: objectType.icon ?? '',
    sortOrder: objectType.sortOrder,
    fieldDefs: (objectType.fieldDefs ?? []).map((field) => ({
      id: String(field.id),
      key: field.key,
      label: field.label,
      type: field.type,
      required: field.required,
    })),
  };

  return (
    <EditPageShell
      title="台帳を編集"
      compact
      actions={
        <>
          <Button
            type="submit"
            form={FORM_ID}
            variant="sp-action"
            size="sp-compact"
            loading={submitting}
          >
            <Save className="mr-1 h-3.5 w-3.5" />
            保存
          </Button>
          <Button
            type="button"
            variant="sp-action"
            size="sp-compact"
            onClick={() => router.push('/dashboard/object-types')}
          >
            <List className="mr-1 h-3.5 w-3.5" />
            一覧へ戻る
          </Button>
        </>
      }
    >
      <div data-form-compact>
        <FormCard>
          <ObjectTypeForm
            key={objectType.key}
            formId={FORM_ID}
            mode="edit"
            initialValues={initialValues}
            submitting={submitting}
            error={error}
            onSubmit={handleSubmit}
          />
        </FormCard>
      </div>
    </EditPageShell>
  );
}
