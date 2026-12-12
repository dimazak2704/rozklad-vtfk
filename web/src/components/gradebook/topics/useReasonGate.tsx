import { useCallback, useRef, useState, type ReactNode } from 'react';
import { ReasonDialog } from '@/components/gradebook/GradebookDialogs';

export type WithReason = (run: (reason: string | null) => void) => void;

/**
 * Причина для запису адміністратора (`writeNeedsReason`), як `useGradebookWriter.withReason` у журналі: питаємо
 * один раз на сторінку, далі дія йде з тією самою причиною. Без потреби в причині дія йде одразу з null.
 * `dialog` — діалог причини, його треба покласти в розмітку сторінки.
 */
export function useReasonGate(needsReason: boolean): { withReason: WithReason; dialog: ReactNode } {
  const reasonRef = useRef<string | null>(null);
  const [pending, setPending] = useState<((reason: string | null) => void) | null>(null);

  const withReason = useCallback<WithReason>(
    (run) => {
      if (!needsReason) run(null);
      else if (reasonRef.current) run(reasonRef.current);
      else setPending(() => run);
    },
    [needsReason],
  );

  const dialog = (
    <ReasonDialog
      key={pending ? 'reason-open' : 'reason'}
      open={pending !== null}
      onSubmit={(text) => {
        const run = pending;
        setPending(null);
        const trimmed = text?.trim() || null;
        if (!trimmed || !run) return;
        reasonRef.current = trimmed;
        run(trimmed);
      }}
    />
  );

  return { withReason, dialog };
}
