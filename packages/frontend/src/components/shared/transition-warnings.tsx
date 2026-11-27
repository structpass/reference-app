'use client';

import { useEffect, useRef, useState } from 'react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { clearTransitionWarnings, takeTransitionWarnings } from '@/lib/transition-warnings';

interface TransitionWarningsProps {
  /** 遷移した伝票を指す鍵（`/shipments/12` など）。画面側が遷移時に置いた警告を読む。 */
  storageKey: string;
}

/**
 * 状態遷移の応答に載っていた警告の表示（d1477）。
 *
 * 出荷の確定は、在庫が足りなくても確定できる（在庫がマイナスになる）。バックエンドは
 * その時に `warnings` を返すが、画面が読んでいなかったため、利用者は在庫不足に気づけなかった。
 * 仕様（B-2_shipment.md）は「在庫不足なら警告を表示（確定は可能）」を求めている。
 *
 * 遷移の直後は表示中の伝票を取り直すために再読み込みするため、警告は sessionStorage に
 * 置いてある（`transition-warnings`）。ここで取り出して 1 度だけ出す。
 * 読み上げのため role="alert"（Alert が持つ）に載せ、閉じる導線も置く。
 */
export function TransitionWarnings({ storageKey }: TransitionWarningsProps) {
  const [warnings, setWarnings] = useState<string[]>([]);

  // 読み出しはブラウザでのみ可能（SSR では sessionStorage が無い）。
  // 取り出すのは 1 度だけにする。React の開発モードは effect を 2 回走らせるため、
  // 素直に書くと 1 度目の取り出しで消えた後に 2 度目が空を読み、警告が出ない（実測 2026-11-22）。
  // 鍵ごとに「取り出し済み」を覚える（鍵が変わったら取り直す）。
  const takenKey = useRef<string | null>(null);
  useEffect(() => {
    if (takenKey.current === storageKey) return;
    takenKey.current = storageKey;
    setWarnings(takeTransitionWarnings(storageKey));
  }, [storageKey]);

  if (warnings.length === 0) return null;

  const dismiss = () => {
    clearTransitionWarnings(storageKey);
    setWarnings([]);
  };

  return (
    <Alert className="mb-3 border-amber-500/50 bg-amber-500/10 text-[var(--sp-text-warm)]">
      <AlertTitle className="text-sm">在庫が不足しています</AlertTitle>
      <AlertDescription>
        <ul className="mt-1 list-disc space-y-1 pl-5 text-sm">
          {warnings.map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
        <p className="mt-2 text-xs text-[var(--sp-text-warm-2)]">
          このまま確定しています。在庫がマイナスになっている可能性があります。
        </p>
        <div className="mt-3">
          <Button type="button" variant="sp-outline" size="sp-compact" onClick={dismiss}>
            閉じる
          </Button>
        </div>
      </AlertDescription>
    </Alert>
  );
}
