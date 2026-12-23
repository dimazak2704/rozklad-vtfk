import { useCallback, useEffect, useRef, useState } from 'react';
import { useDeleteAbsence } from '@/api/me';
import type { AbsenceDto, Uuid } from '@/api/types';
import { trackSending } from '@/auth/pendingActions';
import { notify } from '@/components/ui';
import { formatDateRange } from '@/lib/date';
import { flushOnLeave } from './flushOnLeave';

/** Скільки часу є, щоб передумати: стільки ж, скільки живе сповіщення з «Скасувати». */
const UNDO_MS = 8_000;

/** Видалення, що чекає кінця вікна «Скасувати». */
interface PendingDelete {
  absence: AbsenceDto;
  timer: ReturnType<typeof setTimeout>;
  toast: string | number;
}

export interface DeferredDelete {
  /** Відсутності, які сторінка вже назвала видаленими: їх немає ні в списку, ні для форми нової. */
  hidden: ReadonlySet<Uuid>;
  /** `onUndone` — людина натиснула «Скасувати», рядок повертається. */
  start: (absence: AbsenceDto, onUndone: () => void) => void;
}

/**
 * Видалення з можливістю скасувати: рядок зникає одразу, а запит іде лише через 8 с, якщо людина не натиснула
 * «Скасувати». Так диспетчер не бачить «видалили — повернули», а випадковий клік нічого не ламає.
 * Піти зі сторінки — не передумати: відкладені видалення йдуть одразу й тоді, коли ховають чи закривають саму
 * вкладку (pagehide, visibilitychange → hidden), бо сповіщення вже сказало «видалено». Кожне йде рівно раз — так
 * само, як відповідь на заміну (`SubstitutionRequests`). Вихід з облікового запису й надсилання нової відсутності
 * спершу надсилають їх і чекають відповіді (auth/pendingActions.ts). Сервер відмовив — рядок повертається з поясненням.
 */
export function useDeferredDelete(): DeferredDelete {
  const [hidden, setHidden] = useState<ReadonlySet<Uuid>>(new Set());
  const pending = useRef(new Map<Uuid, PendingDelete>());
  const { mutateAsync } = useDeleteAbsence();

  const release = useCallback(
    (id: Uuid) =>
      setHidden((current) => {
        const next = new Set(current);
        next.delete(id);
        return next;
      }),
    [],
  );

  /** Забирає видалення з черги: після цього його вже не надішле ніхто інший і не скасує «Скасувати». */
  const take = useCallback((id: Uuid): PendingDelete | undefined => {
    const entry = pending.current.get(id);
    if (!entry) return undefined;
    pending.current.delete(id);
    clearTimeout(entry.timer);
    return entry;
  }, []);

  // сповіщення з «Скасувати» закриваємо, щойно запит пішов: Sonner тримає його, поки над ним курсор.
  // Чекаємо саме свій запит, а не колбек mutate: коли їх кілька поспіль, той спрацьовує лише для останнього
  const send = useCallback(
    (id: Uuid) => {
      const entry = take(id);
      if (!entry) return;
      notify.dismiss(entry.toast);
      const done = mutateAsync(entry.absence);
      trackSending(`Видалення відсутності ${formatDateRange(entry.absence.dateFrom, entry.absence.dateTo)}`, done);
      done.then(
        () => release(id),
        () => release(id), // про збій уже сказав useDeleteAbsence
      );
    },
    [mutateAsync, release, take],
  );

  useEffect(() => {
    const queue = pending.current;
    return flushOnLeave(() => {
      for (const id of [...queue.keys()]) send(id);
    });
  }, [send]);

  const start = (absence: AbsenceDto, onUndone: () => void) => {
    setHidden((current) => new Set(current).add(absence.id));
    const timer = setTimeout(() => send(absence.id), UNDO_MS);
    const toast = notify.undo(`Відсутність ${formatDateRange(absence.dateFrom, absence.dateTo)} видалено`, {
      duration: UNDO_MS,
      // опубліковане видалення не повертає: без цих слів людина чекала б своїх пар назад
      description: absence.hasPublishedChanges ? 'Заміни вже в розпорядженні. Пари повернуться, коли диспетчер його виправить.' : undefined,
      onUndo: () => {
        if (take(absence.id)) {
          release(absence.id);
          onUndone();
        }
        // запит уже пішов: не вдаємо, що скасували
        else notify.info('Відсутність уже видалено, скасувати не вийде');
      },
    });
    pending.current.set(absence.id, { absence, timer, toast });
  };

  return { hidden, start };
}
