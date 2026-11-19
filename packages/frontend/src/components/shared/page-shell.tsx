import type { ReactNode } from 'react';
import { PageHeader } from '@/components/shared/page-header';

interface PageShellProps {
  title: string;
  actions?: ReactNode;
  children: ReactNode;
}

/**
 * Struct Pass v2.1 標準ページシェル。
 * `sp-page`（青グレーペーパー背景）でラップし、PageHeader を上部に配置する。
 * 一覧 / 新規 / 詳細ページで使用。編集は EditPageShell を使う。
 */
export function PageShell({ title, actions, children }: PageShellProps) {
  return (
    <div className="sp-page">
      <PageHeader title={title} actions={actions} />
      {children}
    </div>
  );
}
