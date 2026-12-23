import { Fragment, useRef } from 'react';
import type { GroupTheoryDto } from '@/api/types';
import { Disclosure } from '@/components/ui/Disclosure';
import { useScrollTabIndex } from '@/components/ui/useScrollTabIndex';
import { cn } from '@/lib/cn';
import { graphDiffers, graphMismatchCount, graphWarning, offPeriodLabel, offPeriodTitle, PLAN_RULE, theoryWeeksLabel } from './theory';

export function PlanExplanation() {
  return (
    <Disclosure summary="Як розраховано план">
      <p className="max-w-2xl text-ui text-secondary">{PLAN_RULE}</p>
    </Disclosure>
  );
}

/**
 * «4КІ2: 16 тижнів теорії з 18 — НС 30.11–11.12, К 28.12–30.12». Код виду — як у графіку освітнього процесу,
 * повна назва — у підказці.
 */
export function GroupTheoryLine({ theory, className }: { theory: GroupTheoryDto; className?: string }) {
  return (
    <span className={className}>
      <span className="figures font-[650] text-primary">{theory.group.code}</span>: <span className="figures">{theoryWeeksLabel(theory)}</span>
      {theory.offPeriods.length > 0 ? ' — ' : null}
      <OffPeriods theory={theory} />
    </span>
  );
}

/** «НС 30.11–11.12, К 28.12–30.12»: кожен період не розривається між рядками, повна назва — у підказці. */
function OffPeriods({ theory }: { theory: GroupTheoryDto }) {
  return theory.offPeriods.map((period, index) => (
    <Fragment key={period.id ?? `${period.kind.code}-${period.startsOn}`}>
      {index > 0 ? ', ' : null}
      <abbr title={offPeriodTitle(period)} className="figures whitespace-nowrap no-underline">
        {offPeriodLabel(period)}
      </abbr>
    </Fragment>
  ));
}

/** Рядок групи над таблицею: тижні теорії й, якщо графік каже інше, тиха примітка. */
export function GroupTheoryNote({ theory, className }: { theory: GroupTheoryDto; className?: string }) {
  const warning = graphWarning(theory);
  return (
    <div className={cn('flex max-w-3xl flex-col gap-0.5', className)}>
      <p className="text-body text-secondary">
        <GroupTheoryLine theory={theory} />.
      </p>
      {warning ? <p className="text-caption text-muted">{warning}</p> : null}
    </div>
  );
}

/** Усі групи згорнутим списком: що кожну знімає з пар і де число графіка інше. */
export function GroupTheoryList({ items, className }: { items: readonly GroupTheoryDto[]; className?: string }) {
  const area = useRef<HTMLDivElement>(null);
  const areaTabIndex = useScrollTabIndex(area);
  const differing = items.filter(graphDiffers).length;
  // рядок обіцяє групи, що розходяться з графіком, — вони й стоять першими; порядок усередині частин той самий
  const ordered = [...items].sort((a, b) => Number(graphDiffers(b)) - Number(graphDiffers(a)));
  return (
    <Disclosure
      className={className}
      summary={
        // один елемент, що переноситься цілими частинами: на телефоні примітка стає під назвою, а не двома вузькими стовпцями
        <span data-summary-text="" className="flex flex-wrap items-baseline gap-x-1.5">
          <span className="whitespace-nowrap">Тижні теорії груп</span>
          {differing > 0 ? (
            <span className="font-normal whitespace-nowrap text-muted">
              <span className="max-sm:sr-only">· </span>
              {graphMismatchCount(differing)}
            </span>
          ) : null}
        </span>
      }
    >
      <p className="mb-3 max-w-2xl text-ui text-secondary">{PLAN_RULE}</p>
      <div ref={area} role="region" aria-label="Календар груп" tabIndex={areaTabIndex} className="max-h-72 max-w-3xl overflow-auto overscroll-contain rounded-control border border-separator bg-surface px-3 focus-visible:outline-2 focus-visible:outline-focus">
        <table aria-label="Тижні теорії груп" className="w-full text-caption text-secondary">
          <thead className="sticky top-0 bg-surface">
            <tr className="text-start text-muted">
              <th scope="col" className="w-20 py-1 pe-4 text-start font-[650]">
                Група
              </th>
              <th scope="col" className="w-44 py-1 pe-4 text-start font-[650]">
                Тижнів теорії
              </th>
              <th scope="col" className="py-1 text-start font-[650]">
                Не на теорії
              </th>
            </tr>
          </thead>
          <tbody>
            {ordered.map((theory) => (
              <tr key={theory.group.id} className="border-t border-separator align-baseline">
                <th scope="row" className="py-1 pe-4 text-start font-[650] text-primary figures">
                  {theory.group.code}
                </th>
                <td className="py-1 pe-3 figures sm:whitespace-nowrap">
                  {theory.theoryWeeks} з {theory.semesterWeeks}
                  {graphDiffers(theory) ? <span className="text-muted"> · у графіку {theory.graphTheoryWeeks}</span> : null}
                </td>
                <td className="py-1">{theory.offPeriods.length > 0 ? <OffPeriods theory={theory} /> : <span className="text-muted">—</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {differing > 0 ? (
        <p className="mt-2 max-w-3xl text-caption text-muted">
          План рахується за календарем системи. Якщо кількість тижнів відрізняється від графіка, перевірте межі семестру й періоди в календарі.
        </p>
      ) : null}
    </Disclosure>
  );
}
