import { useSyncExternalStore } from 'react';
import { notify } from '@/components/ui/toast';
import { UnsentActionsError } from './pendingActions';
import { useCurrentUser } from './useCurrentUser';

type SignOut = () => Promise<void>;

/** Один вихід на вкладку: подвійний клік, друге меню чи «Повторити» чекають той самий, і всі кнопки це показують. */
let leaving: Promise<void> | null = null;
let failureNotice: string | number | undefined;
const listeners = new Set<() => void>();

function setLeaving(next: Promise<void> | null): void {
  leaving = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const isLeaving = () => leaving !== null;

function leaveOnce(signOut: SignOut): Promise<void> {
  if (!leaving) setLeaving(attempt(signOut).finally(() => setLeaving(null)));
  return leaving ?? Promise.resolve();
}

async function attempt(signOut: SignOut): Promise<void> {
  try {
    await signOut();
  } catch (error) {
    // нове сповіщення замість попереднього: з тим самим id sonner не показує його знову після «Повторити»
    if (failureNotice !== undefined) notify.dismiss(failureNotice);
    const unsent = error instanceof UnsentActionsError;
    failureNotice = notify.undo(unsent ? 'Ви ще не вийшли: останню дію не збережено' : 'Не вдалося вийти, спробуйте ще раз', {
      description: unsent ? `${error.labels.join('; ')}.` : 'Сервер входу не відповідає. Ви досі увійшли.',
      duration: 15_000,
      undoLabel: unsent ? 'Вийти' : 'Повторити',
      onUndo: () => retry(signOut),
    });
  }
}

/** Повторний вихід закриває сповіщення, а меню вже закрите: доки сервіс входу не відповів, роботу показує нове. */
function retry(signOut: SignOut): void {
  const progress = notify.info('Виходимо…', { duration: Number.POSITIVE_INFINITY });
  void leaveOnce(signOut).finally(() => notify.dismiss(progress));
}

/**
 * Вихід для кнопки. `leaving` — сервіс входу ще не відповів, кнопка показує роботу. Не падає: не вдалося вийти чи
 * зберегти останню дію — людина лишається у вході, а сповіщення каже, що сталося, і пропонує вийти ще раз.
 */
export function useSignOut(): { leave: () => Promise<void>; leaving: boolean } {
  const { signOut } = useCurrentUser();
  return { leave: () => leaveOnce(signOut), leaving: useSyncExternalStore(subscribe, isLeaving) };
}
