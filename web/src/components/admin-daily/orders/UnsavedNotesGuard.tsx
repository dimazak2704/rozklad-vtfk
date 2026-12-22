import { useEffect, useRef } from 'react';
import { useBlocker } from 'react-router';
import type { IsoDate } from '@/api/types';
import { ConfirmDialog } from '@/components/ui';
import { isIsoDate, todayInKyiv } from '@/lib/date';
import { useWorkingDateStore } from '@/stores/date';
import { discardNotes } from './unsaved-notes';

interface UnsavedNotesGuardProps {
  date: IsoDate;
  /** Документ із незбереженими примітками, якого зараз немає на екрані («Виправлення №36»). */
  elsewhere: string | null;
}

/**
 * Питає перед тим, як піти з незбереженими примітками: в інший розділ, «Назад» у браузері, на іншу робочу дату
 * (перемикач у верхній панелі), і перед закриттям вкладки. Сусідній документ тієї ж дати не питає: текст чекає у своєму
 * документі. Монтується, лише поки є незбережене; потребує data router.
 */
export function UnsavedNotesGuard({ date, elsewhere }: UnsavedNotesGuardProps) {
  // дата, яку сторінка показує зараз: перемикач у панелі пише нову в памʼять вкладки ще до переходу
  const shown = useRef(date);
  useEffect(() => {
    shown.current = date;
  }, [date]);
  // нова дата в памʼяті вкладки, яку відкладено до відповіді (undefined — перехід не між датами)
  const deferred = useRef<IsoDate | null | undefined>(undefined);

  const blocker = useBlocker(({ currentLocation, nextLocation }) => {
    deferred.current = undefined;
    if (currentLocation.pathname !== nextLocation.pathname) return true;
    const store = useWorkingDateStore.getState();
    const param = new URLSearchParams(nextLocation.search).get('date');
    const nextDate = isIsoDate(param) ? param : (store.date ?? todayInKyiv());
    if (nextDate === shown.current) return false;
    // useWorkingDate уже записав нову дату в памʼять вкладки: без адреси з датою сторінка перемкнулася б і так,
    // і редактор з примітками зник би. Повертаємо, доки людина не відповість
    deferred.current = store.date;
    store.setDate(shown.current === todayInKyiv() ? null : shown.current);
    return true;
  });

  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  return (
    <ConfirmDialog
      open={blocker.state === 'blocked'}
      onOpenChange={(open) => {
        if (!open && blocker.state === 'blocked') blocker.reset();
      }}
      title="Піти без збереження?"
      description={elsewhere ? `У документі «${elsewhere}» є незбережені примітки. Їх буде втрачено.` : 'Незбережені зміни в примітках буде втрачено.'}
      confirmLabel="Піти без збереження"
      cancelLabel="Залишитися"
      tone="danger"
      onConfirm={() => {
        if (deferred.current !== undefined) useWorkingDateStore.getState().setDate(deferred.current);
        discardNotes();
        blocker.proceed?.();
      }}
    />
  );
}
