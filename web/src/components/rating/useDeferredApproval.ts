import { useCallback, useEffect, useRef, useState } from 'react';
import type { ClaimDto } from '@/api/rating';
import type { Uuid } from '@/api/types';
import { notify } from '@/components/ui';

/** How long «Скасувати» stays on the toast before the approval goes to the server. */
export const APPROVE_UNDO_MS = 5000;

/**
 * Approval with undo instead of «Ви впевнені?». A decision cannot be taken back on the server (a second decision is
 * 409), so the request waits on the client: the card leaves the queue at once, a toast offers «Скасувати» for
 * five seconds, and only then is the approval sent. Leaving the page sends what is still waiting. A failed
 * request brings the card back with the reason.
 */
export function useDeferredApproval(send: (claim: ClaimDto) => Promise<unknown>, delayMs = APPROVE_UNDO_MS) {
  const [hidden, setHidden] = useState<ReadonlySet<Uuid>>(() => new Set());
  const waiting = useRef(new Map<Uuid, { timer: ReturnType<typeof setTimeout>; claim: ClaimDto }>());
  const sendRef = useRef(send);
  useEffect(() => {
    sendRef.current = send;
  });

  const show = useCallback((id: Uuid) => {
    setHidden((current) => {
      if (!current.has(id)) return current;
      const next = new Set(current);
      next.delete(id);
      return next;
    });
  }, []);

  const fire = useCallback(
    (claim: ClaimDto) => {
      waiting.current.delete(claim.id);
      sendRef.current(claim).then(
        // список уже перечитано (onSettled мутації): картка зникла сама, приховувати більше нічого
        () => show(claim.id),
        (error: unknown) => {
          show(claim.id);
          notify.error(error, 'Заявку не погоджено');
        },
      );
    },
    [show],
  );

  const approve = useCallback(
    (claim: ClaimDto, message: string) => {
      if (waiting.current.has(claim.id)) return;
      setHidden((current) => new Set(current).add(claim.id));
      const timer = setTimeout(() => fire(claim), delayMs);
      waiting.current.set(claim.id, { timer, claim });
      notify.undo(message, {
        duration: delayMs,
        onUndo: () => {
          const entry = waiting.current.get(claim.id);
          if (!entry) return;
          clearTimeout(entry.timer);
          waiting.current.delete(claim.id);
          show(claim.id);
        },
      });
    },
    [delayMs, fire, show],
  );

  useEffect(() => {
    const pending = waiting.current;
    return () => {
      for (const { timer, claim } of pending.values()) {
        clearTimeout(timer);
        void sendRef.current(claim).catch((error: unknown) => notify.error(error, 'Заявку не погоджено'));
      }
      pending.clear();
    };
  }, []);

  return { hidden, approve };
}
