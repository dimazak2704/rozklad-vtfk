import { ChevronRight, Trash2 } from 'lucide-react';
import { useLayoutEffect, useRef } from 'react';
import { useMyAbsences } from '@/api/me';
import type { AbsenceDto, AbsenceSource, IsoDate, Uuid } from '@/api/types';
import { ErrorState, IconButton, LoadingRegion, Skeleton, StaleNote } from '@/components/ui';
import { cn } from '@/lib/cn';
import { compareIsoDates, formatDateRange, parseIsoDate } from '@/lib/date';
import { ABSENCE_REASON_LABEL, countLabel } from '@/lib/labels';
import { pairsText } from './absence-days';
import type { DeferredDelete } from './useDeferredDelete';

/** Хто повідомив — лише коли не я сам (з сайту й через бота — однаково «я»). */
const SOURCE_NOTE: Partial<Record<AbsenceSource, string>> = { ADMIN: 'вніс диспетчер' };

function AbsenceRow({ absence, today, onDelete }: { absence: AbsenceDto; today: IsoDate; onDelete?: () => void }) {
  const range = formatDateRange(absence.dateFrom, absence.dateTo);
  const ongoing = compareIsoDates(absence.dateFrom, today) <= 0 && compareIsoDates(absence.dateTo, today) >= 0;
  const year = parseIsoDate(absence.dateFrom).year;
  const details = [pairsText(absence.pairs), ABSENCE_REASON_LABEL[absence.reasonCategory], SOURCE_NOTE[absence.source]].filter(Boolean).join(' · ');

  return (
    <li
      data-absence-id={absence.id}
      // щойно повідомлена відсутність отримує фокус (AbsenceForm): рядок не ховається під шапкою чи нижнім меню телефона
      className="grid scroll-mt-(--sticky-top) scroll-mb-[calc(var(--tabbar-height)+env(safe-area-inset-bottom)+0.75rem)] grid-cols-[minmax(0,1fr)_auto] items-center gap-3 py-3.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus lg:scroll-mb-3"
    >
      <div className="flex min-w-0 flex-col gap-0.5">
        <p className="text-cell font-[650] text-primary">
          <span className="figures">{range}</span>
          {year !== parseIsoDate(today).year ? <span className="font-[500] text-muted figures"> {year}</span> : null}
        </p>
        <p className="text-caption text-secondary">{details}</p>
        {ongoing ? <p className="text-caption text-change">Триває — змінити її може лише диспетчер.</p> : null}
        {absence.comment ? <p className="text-caption text-muted">«{absence.comment}»</p> : null}
      </div>
      {onDelete ? (
        <IconButton
          label={`Видалити відсутність ${range}`}
          variant="danger-ghost"
          icon={<Trash2 aria-hidden="true" className="size-4" />}
          onClick={onDelete}
        />
      ) : null}
    </li>
  );
}

/** Мої відсутності: попереду (майбутні можна видалити з «Скасувати») і минулі — згорнуті. */
export function AbsenceList({ today, deletion: { hidden, start } }: { today: IsoDate; deletion: DeferredDelete }) {
  const absences = useMyAbsences();
  // куди поставити фокус після того, як рядок зник (видалення) чи повернувся («Скасувати»)
  const refocus = useRef<{ index: number } | { id: Uuid } | null>(null);
  const list = useRef<HTMLUListElement>(null);

  // Фокус не падає на <body>, коли кнопка видалення зникла разом із рядком: він переходить на видалення сусіднього
  // рядка (на тому ж місці чи попереднього), а без них — на заголовок «Попереду»; лише коли фокус справді загубився.
  // «Скасувати» повертає рядок — фокус знову на його кнопці, якщо людина саме не пише у формі поруч.
  useLayoutEffect(() => {
    const target = refocus.current;
    if (target === null) return;
    refocus.current = null;
    const active = document.activeElement;
    if ('id' in target) {
      const typing = active instanceof HTMLElement && (active.isContentEditable || active.matches('input, textarea, select'));
      const button = typing ? null : list.current?.querySelector<HTMLElement>(`[data-absence-id="${CSS.escape(target.id)}"] button`);
      if (!button) return;
      button.focus();
      // фокус ішов зі сповіщення: Sonner, втрачаючи його, повертає фокус туди, де той був до сповіщення, — уже після
      // нашого переходу. Другий раз сповіщення вже не втручається
      if (document.activeElement !== button) button.focus();
      return;
    }
    const lost = active === null || active === document.body || active.closest('[data-sonner-toaster]') !== null;
    if (!lost) return;
    const rows = [...(list.current?.children ?? [])].filter((row): row is HTMLElement => row instanceof HTMLElement);
    const near = [...rows.slice(target.index), ...rows.slice(0, target.index).reverse()];
    const button = near.map((row) => row.querySelector<HTMLElement>('button')).find((candidate) => candidate !== null);
    if (button) {
      button.focus();
      return;
    }
    const heading = document.getElementById('absences-upcoming');
    if (!heading) return;
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  });

  if (absences.isPending) {
    return (
      <LoadingRegion label="Завантажуємо відсутності…">
        <div className="flex flex-col gap-3">
          <Skeleton className="h-7 w-32" />
          <Skeleton className="h-5 w-48" />
          <Skeleton className="h-4 w-64" />
        </div>
      </LoadingRegion>
    );
  }
  if (absences.isLoadingError) {
    return <ErrorState error={absences.error} onRetry={() => void absences.refetch()} retrying={absences.isFetching} />;
  }

  const visible = absences.data.filter((a) => !hidden.has(a.id));
  const upcoming = visible.filter((a) => compareIsoDates(a.dateTo, today) >= 0).sort((a, b) => compareIsoDates(a.dateFrom, b.dateFrom));
  const past = visible.filter((a) => compareIsoDates(a.dateTo, today) < 0).sort((a, b) => compareIsoDates(b.dateFrom, a.dateFrom));

  return (
    <div className="flex flex-col gap-8">
      <StaleNote queries={[absences]} what="відсутності" />
      <section aria-labelledby="absences-upcoming" className="flex flex-col gap-2">
        <h2 id="absences-upcoming" className="text-heading font-[700] text-primary">
          Попереду
        </h2>
        {upcoming.length === 0 ? (
          <p className="py-2 text-ui text-secondary">Відсутностей попереду немає. Якщо захворієте чи поїдете у відрядження, повідомте у формі — диспетчер одразу підбере заміни.</p>
        ) : (
          <ul ref={list} className="flex flex-col divide-y divide-[var(--border-color-separator)] border-y border-separator">
            {upcoming.map((absence, index) => (
              <AbsenceRow
                key={absence.id}
                absence={absence}
                today={today}
                onDelete={
                  compareIsoDates(absence.dateFrom, today) > 0
                    ? () => {
                        refocus.current = { index };
                        start(absence, () => {
                          refocus.current = { id: absence.id };
                        });
                      }
                    : undefined
                }
              />
            ))}
          </ul>
        )}
      </section>

      {past.length > 0 ? (
        <details className="group/past flex flex-col">
          <summary
            className={cn(
              'flex min-h-11 w-fit cursor-pointer list-none items-center gap-1.5 rounded-control text-ui font-[650] text-secondary hover-fine:text-primary',
              'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus [&::-webkit-details-marker]:hidden',
            )}
          >
            <ChevronRight aria-hidden="true" className="size-4 transition-transform duration-150 group-open/past:rotate-90" />
            Минулі: {countLabel(past.length, ['відсутність', 'відсутності', 'відсутностей'])}
          </summary>
          <ul className="flex flex-col divide-y divide-[var(--border-color-separator)] border-y border-separator">
            {past.map((absence) => (
              <AbsenceRow key={absence.id} absence={absence} today={today} />
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
