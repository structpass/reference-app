'use client';

import { use, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import {
  EditPageLoader,
  EditPageNotFound,
  EditPageShell,
} from '@/components/shared/edit-page-shell';
import { EditPageActions } from '@/components/shared/detail-page-actions';
import { FormCard } from '@/components/shared/form-card';
import { ObjectTypeFeatureGuard } from '@/components/shared/feature-guard';
import { LoadFailed } from '@/components/shared/load-failed';
import { CustomRecordForm } from '@/features/custom-ledger/components/custom-record-form';
import {
  createCustomRecord,
  fetchObjectTypeByKeyStrict,
  type FieldDefResponse,
} from '@/features/custom-ledger/lib/api';
import { toCustomRecordFormValues } from '@/features/custom-ledger/lib/custom-record-schema';
import { extractErrorMessage } from '@/lib/error-utils';

const FORM_ID = 'custom-record-new-form';

export default function NewCustomRecordPage({ params }: { params: Promise<{ key: string }> }) {
  const { key } = use(params);
  return (
    <ObjectTypeFeatureGuard keyParam={key} action="create" fallbackPath="/dashboard">
      <NewCustomRecordPageBody keyParam={key} />
    </ObjectTypeFeatureGuard>
  );
}

function NewCustomRecordPageBody({ keyParam }: { keyParam: string }) {
  const router = useRouter();
  const [ledgerName, setLedgerName] = useState('');
  const [fieldDefs, setFieldDefs] = useState<FieldDefResponse[] | null>(null);
  const [isPreset, setIsPreset] = useState(false);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  // 取得の失敗（500・通信断・403）と不在（404）を分けて持つ（d1469）。
  const [loadError, setLoadError] = useState(false);
  const [reloadVersion, setReloadVersion] = useState(0);

  const listHref = `/dashboard/custom/${encodeURIComponent(keyParam)}`;

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError(false);
    setFieldDefs(null);
    // 不在（404）と取得の失敗を分ける（失敗を「見つかりません」に潰すと、実在する台帳を
    // 不在と断定して再試行の導線も出ない・d1469）。
    void fetchObjectTypeByKeyStrict(keyParam).then((lookup) => {
      if (!active) return;
      if (lookup.status === 'error') {
        setLoadError(true);
        setLoading(false);
        return;
      }
      if (lookup.status === 'not_found') {
        setLoading(false);
        return;
      }
      setLedgerName(lookup.type.name);
      setIsPreset(lookup.type.isPreset);
      setFieldDefs(lookup.type.fieldDefs ?? []);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [keyParam, reloadVersion]);

  const handleSubmit = async (data: Record<string, unknown>) => {
    setSubmitting(true);
    try {
      await createCustomRecord(keyParam, { data });
      toast.success('レコードを登録しました');
      router.push(listHref);
    } catch (error) {
      toast.error(extractErrorMessage(error, 'レコードの登録に失敗しました。'));
    } finally {
      setSubmitting(false);
    }
  };

  // 再試行は押した瞬間に処理中へ倒す（連打で重複取得しない）。
  const retryLoad = () => {
    setLoading(true);
    setReloadVersion((version) => version + 1);
  };

  if (loading) {
    return (
      <EditPageShell title="レコードを登録" compact actions={null}>
        <EditPageLoader />
      </EditPageShell>
    );
  }
  if (loadError) {
    return (
      <EditPageShell title="レコードを登録" compact actions={null}>
        <LoadFailed message="台帳の読み込みに失敗しました。" onRetry={retryLoad} />
      </EditPageShell>
    );
  }
  if (fieldDefs === null) {
    return (
      <EditPageShell title="レコードを登録" compact actions={null}>
        <EditPageNotFound message="指定された台帳が見つかりませんでした。" />
      </EditPageShell>
    );
  }
  if (isPreset) {
    return (
      <EditPageShell title="レコードを登録" compact actions={null}>
        <EditPageNotFound message="プリセット台帳にはレコードを登録できません。" />
      </EditPageShell>
    );
  }

  return (
    <EditPageShell
      title={`${ledgerName}のレコードを登録`}
      compact
      actions={
        <EditPageActions
          formId={FORM_ID}
          submitLabel="保存"
          submitting={submitting}
          listHref={listHref}
        />
      }
    >
      <div data-form-compact>
        <FormCard>
          <CustomRecordForm
            formId={FORM_ID}
            fieldDefs={fieldDefs}
            initialValues={toCustomRecordFormValues(fieldDefs, {})}
            submitting={submitting}
            onSubmit={handleSubmit}
          />
        </FormCard>
      </div>
    </EditPageShell>
  );
}
