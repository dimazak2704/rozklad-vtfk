import { SearchX } from 'lucide-react';
import { forwardRef } from 'react';
import type { IsoDate } from '@/api/types';
import { Button } from '@/components/ui';
import { changeSummary } from '../format';
import { useTeacherLabel } from '../useTeacherLabel';
import { missingHint, missingTitle, type MissingTarget } from './changes-target';
import { standaloneHeading } from './new-change';
import type { Period } from './useChangesWorkspace';

interface TargetNoticeProps {
  target: MissingTarget;
  date: IsoDate;
  period: Period;
  /** Прибрати адресну ціль і показати день як звичайно (з вибором першої проблеми). */
  onShowDay: () => void;
}

/**
 * Посилання вело на пару, відсутність чи зміну, якої вже немає. Чужої пари замість неї не відкриваємо:
 * кажемо, що сталося, показуємо саму зміну, якщо вона відома, і даємо дорогу до дня.
 */
export const TargetNotice = forwardRef<HTMLDivElement, TargetNoticeProps>(function TargetNotice({ target, date, period, onShowDay }, ref) {
  const name = useTeacherLabel();
  const { change } = target;
  return (
    <div
      ref={ref}
      role="status"
      tabIndex={-1}
      aria-labelledby="changes-target-title"
      className="flex flex-col items-start gap-3 rounded-panel border border-default bg-surface px-4 py-3.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus sm:px-5"
    >
      <div className="flex min-w-0 max-w-prose gap-2.5">
        <SearchX aria-hidden="true" className="mt-[0.1875rem] size-[1.125rem] shrink-0 text-muted" />
        <div className="flex min-w-0 flex-col gap-1">
          <p id="changes-target-title" className="text-body font-[650] text-primary">
            {missingTitle(target)}
          </p>
          {change ? (
            // сама зміна, на яку вело посилання: що й коли, без переходу до чужої пари
            <p className="text-ui text-primary">
              <span className="font-semibold">{standaloneHeading(change, change.date !== date || period === 'week')}</span>
              <span className="text-secondary"> · {changeSummary(change, name)}</span>
            </p>
          ) : null}
          <p className="text-ui text-secondary">{missingHint(target)}</p>
        </div>
      </div>
      <Button variant="secondary" size="sm" onClick={onShowDay}>
        {period === 'week' ? 'Показати тиждень' : 'Показати цей день'}
      </Button>
    </div>
  );
});
