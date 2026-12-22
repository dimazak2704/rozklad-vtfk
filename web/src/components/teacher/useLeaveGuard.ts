import { useEffect } from 'react';
import { useBlocker } from 'react-router';
import { confirm } from '@/stores/confirm';

interface LeaveGuardOptions {
  /** Є незбережене: сітка побажань змінена, у формі відсутності щось обрано чи написано. */
  when: boolean;
  title: string;
  description: string;
}

/**
 * Незбережене не зникає мовчки: перехід в іншу сторінку застосунку питає «Піти без збереження?», а
 * перезавантаження чи закриття вкладки — браузер (beforeunload), як у налаштуваннях адміністратора.
 * Зміна лише рядка запиту (`?new=1`) — не відхід зі сторінки.
 */
export function useLeaveGuard({ when, title, description }: LeaveGuardOptions): void {
  const blocker = useBlocker(({ currentLocation, nextLocation }) => when && currentLocation.pathname !== nextLocation.pathname);

  useEffect(() => {
    if (blocker.state !== 'blocked') return;
    void confirm({
      title,
      description,
      confirmLabel: 'Піти без збереження',
      cancelLabel: 'Лишитися',
      tone: 'danger',
    }).then((leave) => (leave ? blocker.proceed() : blocker.reset()));
  }, [blocker, title, description]);

  useEffect(() => {
    if (!when) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [when]);
}
