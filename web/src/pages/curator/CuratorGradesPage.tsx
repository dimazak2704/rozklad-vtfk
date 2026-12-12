import { ChevronDown } from 'lucide-react';
import { Link, useParams } from 'react-router';
import { useCuratorGrades, useCuratorRisks, type GradeCellDto, type GradeDisciplineDto, type GroupGradesDto } from '@/api/curator';
import { usePublicMeta } from '@/api/meta';
import { CuratorTabs } from '@/components/curator/CuratorTabs';
import { formatAverage, isLowAverage, SCALE_SHORT, SCALE_TITLE } from '@/components/curator/insight';
import { curatorPages } from '@/components/curator/labels';
import { EmptyState, LoadingRegion, PageErrorScope, PageHeader, Skeleton } from '@/components/ui';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { cn } from '@/lib/cn';
import { formatLongDate } from '@/lib/date';

/** Поріг середнього, коли правила ще не прочитано: як типові правила коледжу. */
const DEFAULT_AVERAGE_BELOW = 3;

/**
 * Зведення оцінок групи за всіма дисциплінами (C-04): кожна дисципліна у своїй шкалі, поруч середній у
 * п'ятибальній після переведення за таблицею коледжу. На широкому екрані — таблиця з закріпленим першим стовпцем,
 * на телефоні — акордеон «студент → дисципліни». Клітинка веде в журнал дисципліни з підсвіченим рядком студента.
 */
export default function CuratorGradesPage() {
  const { groupId = '' } = useParams();
  const meta = usePublicMeta();
  const semester = meta.data?.semester ?? undefined;
  const grades = useCuratorGrades(groupId, semester?.id);
  // поріг низького середнього з правил ризику; без них — типовий (зведення не чекає на ризики)
  const risks = useCuratorRisks(groupId, semester?.id);
  const averageBelow = risks.data?.rules.risk.averageBelow ?? DEFAULT_AVERAGE_BELOW;
  const wide = useMediaQuery('(min-width: 768px)');
  const data = grades.data;

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title={data ? `Оцінки ${data.group.code}` : 'Оцінки групи'}
        size="headline"
        meta={data ? <span>{`${data.semester.name} · на ${formatLongDate(data.asOf)}`}</span> : undefined}
      />
      <CuratorTabs groupId={groupId} />
      <PageErrorScope queries={[meta, grades]}>
        {meta.isError || grades.isError ? null : meta.isPending || grades.isLoading ? (
          <LoadingRegion label="Завантажуємо оцінки…" className="flex flex-col gap-3">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </LoadingRegion>
        ) : !semester ? (
          <EmptyState title="Зараз немає навчального семестру." description="Зведення зʼявиться, коли диспетчер почне семестр." />
        ) : data ? (
          data.disciplines.length === 0 || data.rows.length === 0 ? (
            <EmptyState
              title={data.rows.length === 0 ? 'У групі цього семестру немає студентів.' : 'У групи ще немає журналів цього семестру.'}
              description="Журнали зʼявляються разом з навантаженням викладачів."
            />
          ) : (
            <>
              <GradesSummary data={data} averageBelow={averageBelow} />
              {wide ? <GradesTable data={data} groupId={groupId} averageBelow={averageBelow} /> : <GradesAccordion data={data} groupId={groupId} averageBelow={averageBelow} />}
            </>
          )
        ) : null}
      </PageErrorScope>
    </div>
  );
}

function GradesSummary({ data, averageBelow }: { data: GroupGradesDto; averageBelow: number }) {
  const low = data.rows.filter((row) => isLowAverage(row.averageFive, averageBelow)).length;
  const withTwos = data.rows.filter((row) => row.twos > 0).length;
  return (
    <p className="text-body text-pretty text-primary">
      <span className="font-semibold">{`Середній бал групи ${formatAverage(data.averageFive)}`}</span>
      <span className="text-secondary">
        {` за пʼятибальною шкалою. Нижче ${formatAverage(averageBelow, 1)} — ${low}, з двійками — ${withTwos}.`}
      </span>
    </p>
  );
}

const cellTitle = (discipline: GradeDisciplineDto, cell: GradeCellDto) =>
  [
    `${discipline.name}, ${SCALE_TITLE[discipline.scale]}`,
    `Середній ${formatAverage(cell.average)}${discipline.scale === 'FIVE' ? '' : ` (${formatAverage(cell.averageFive)} за 5-бальною)`}`,
    `Оцінок: ${cell.gradedCount}`,
    cell.lastControlPeriod !== null ? `Останній КП: ${cell.lastControlPeriod}` : null,
    cell.twos ? `Двійок: ${cell.twos}` : null,
    cell.notCertified ? `«на»: ${cell.notCertified}` : null,
  ]
    .filter(Boolean)
    .join('. ');

/** Значення клітинки: середній у шкалі журналу; двійки — словом поруч, не лише кольором. */
function CellValue({ cell, scale }: { cell: GradeCellDto; scale: GradeDisciplineDto['scale'] }) {
  return (
    <span className="flex flex-col items-end leading-tight">
      <span className={cn('figures font-semibold', cell.twos > 0 || cell.notCertified > 0 ? 'text-danger' : 'text-primary')}>{formatAverage(cell.average)}</span>
      {scale !== 'FIVE' && cell.averageFive !== null ? <span className="figures text-meta text-muted">{`${formatAverage(cell.averageFive)} / 5`}</span> : null}
      {cell.twos > 0 ? <span className="text-meta text-danger">{`двійок ${cell.twos}`}</span> : cell.notCertified > 0 ? <span className="text-meta text-danger">«на»</span> : null}
    </span>
  );
}

function GradesTable({ data, groupId, averageBelow }: { data: GroupGradesDto; groupId: string; averageBelow: number }) {
  return (
    <div className="relative max-w-full min-w-0 overflow-x-auto rounded-panel border border-separator">
      <table className="w-full border-collapse text-cell">
        <caption className="sr-only">Середні бали студентів за дисциплінами</caption>
        <thead>
          <tr className="border-b border-separator bg-sunken">
            <th scope="col" className="sticky left-0 z-10 bg-sunken px-3 py-2 text-left text-caption font-semibold text-secondary">
              Студент
            </th>
            {data.disciplines.map((d) => (
              <th key={d.gradebookId} scope="col" className="px-2 py-2 text-right text-caption font-semibold text-secondary" title={d.name}>
                <span className="block whitespace-nowrap text-primary">{d.shortName}</span>
                <span className="block font-normal text-muted">{SCALE_SHORT[d.scale]}</span>
              </th>
            ))}
            <th scope="col" className="px-3 py-2 text-right text-caption font-semibold text-secondary">
              Середній
            </th>
          </tr>
        </thead>
        <tbody>
          {data.rows.map((row) => (
            <tr key={row.student.id} className="border-b border-separator last:border-b-0 hover-fine:bg-hover">
              <th scope="row" className="sticky left-0 z-10 bg-surface px-3 py-2 text-left font-semibold whitespace-nowrap">
                <Link to={curatorPages.student(groupId, row.student.id)} className={cn('rounded-control outline-none hover-fine:underline focus-visible:outline-2 focus-visible:outline-focus', row.active ? 'text-primary' : 'text-secondary')}>
                  {row.student.shortName}
                </Link>
              </th>
              {data.disciplines.map((d, index) => {
                const cell = row.cells[index];
                return (
                  <td key={d.gradebookId} className="px-2 py-1.5 text-right">
                    {cell ? (
                      <Link
                        to={curatorPages.journal(d.gradebookId, row.student.id)}
                        title={cellTitle(d, cell)}
                        className="inline-flex min-h-11 min-w-12 items-center justify-end rounded-control px-1.5 outline-none hover-fine:bg-active focus-visible:outline-2 focus-visible:outline-focus"
                      >
                        <span className="sr-only">{`${row.student.shortName}, ${d.shortName}, середній `}</span>
                        <CellValue cell={cell} scale={d.scale} />
                        <span className="sr-only">. Відкрити журнал</span>
                      </Link>
                    ) : (
                      <span className="text-muted" title="Не в цьому журналі (інша підгрупа)">
                        —
                      </span>
                    )}
                  </td>
                );
              })}
              <td className="px-3 py-2 text-right">
                <span className={cn('figures font-semibold', isLowAverage(row.averageFive, averageBelow) ? 'text-danger' : 'text-primary')}>{formatAverage(row.averageFive)}</span>
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t border-separator bg-sunken">
            <th scope="row" className="sticky left-0 z-10 bg-sunken px-3 py-2 text-left text-caption font-semibold text-secondary">
              Група, 5 б.
            </th>
            {data.disciplineAverages.map((value, index) => (
              <td key={data.disciplines[index]?.gradebookId ?? index} className="figures px-2 py-2 text-right text-caption font-semibold text-secondary">
                {formatAverage(value)}
              </td>
            ))}
            <td className="figures px-3 py-2 text-right text-caption font-semibold text-primary">{formatAverage(data.averageFive)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

/** Телефон: студент — рядок-кнопка з середнім; розгорнутий показує дисципліни з посиланнями в журнали. */
function GradesAccordion({ data, groupId, averageBelow }: { data: GroupGradesDto; groupId: string; averageBelow: number }) {
  return (
    <ul className="flex flex-col" aria-label="Оцінки студентів">
      {data.rows.map((row) => (
        <li key={row.student.id} className="border-b border-separator last:border-b-0">
          <details className="group">
            <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 rounded-control px-2 py-2 outline-none focus-visible:outline-2 focus-visible:outline-focus [&::-webkit-details-marker]:hidden">
              <span className="flex min-w-0 flex-1 flex-col">
                <span className={cn('text-cell font-semibold text-pretty', row.active ? 'text-primary' : 'text-secondary')}>{row.student.fullName}</span>
                {row.twos > 0 || row.notCertified > 0 ? (
                  <span className="text-caption text-danger">{[row.twos ? `двійок ${row.twos}` : null, row.notCertified ? `«на» ${row.notCertified}` : null].filter(Boolean).join(' · ')}</span>
                ) : null}
              </span>
              <span className={cn('figures text-heading font-semibold', isLowAverage(row.averageFive, averageBelow) ? 'text-danger' : 'text-primary')}>{formatAverage(row.averageFive)}</span>
              <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted transition-transform group-open:rotate-180 motion-reduce:transition-none" />
            </summary>
            <ul className="flex flex-col pb-2 pl-2">
              {data.disciplines.map((d, index) => {
                const cell = row.cells[index];
                return (
                  <li key={d.gradebookId}>
                    {cell ? (
                      <Link
                        to={curatorPages.journal(d.gradebookId, row.student.id)}
                        className="flex min-h-11 items-center gap-3 rounded-control px-2 outline-none hover-fine:bg-hover focus-visible:outline-2 focus-visible:outline-focus"
                      >
                        <span className="min-w-0 flex-1 text-ui text-secondary">
                          {d.shortName}
                          <span className="text-muted">{` · ${SCALE_SHORT[d.scale]}`}</span>
                        </span>
                        <CellValue cell={cell} scale={d.scale} />
                        <span className="sr-only">. Відкрити журнал</span>
                      </Link>
                    ) : (
                      <span className="flex min-h-11 items-center gap-3 px-2 text-ui text-muted">
                        <span className="flex-1">{d.shortName}</span>
                        <span>інша підгрупа</span>
                      </span>
                    )}
                  </li>
                );
              })}
              <li>
                <Link to={curatorPages.student(groupId, row.student.id)} className="flex min-h-11 items-center px-2 text-ui font-semibold text-accent outline-none focus-visible:outline-2 focus-visible:outline-focus">
                  Картка студента
                </Link>
              </li>
            </ul>
          </details>
        </li>
      ))}
    </ul>
  );
}
