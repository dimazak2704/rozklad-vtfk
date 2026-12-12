import { ChevronRight, NotebookPen, Search } from 'lucide-react';
import { useMemo } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { RISK_RULES, useCuratorRisks, type GroupRisksDto, type StudentRiskDto } from '@/api/curator';
import { usePublicMeta } from '@/api/meta';
import { CuratorTabs } from '@/components/curator/CuratorTabs';
import { filterStudents, parseFilter, RISK_RULE_LABEL, type StudentFilter } from '@/components/curator/insight';
import { curatorPages, hoursShort, levelWord } from '@/components/curator/labels';
import { LabelChips } from '@/components/curator/LabelChips';
import { EmptyState, Input, LoadingRegion, PageErrorScope, PageHeader, SegmentedControl, Skeleton } from '@/components/ui';
import { STUDENT_FORMS } from '@/components/contingent/labels';
import { cn } from '@/lib/cn';
import { countLabel } from '@/lib/labels';

/**
 * Студенти групи куратора: хто «у ризику» і чому — звичайним реченням з порогом (C-06). Фільтр «Ризик» і пошук
 * живуть в адресі, тож відфільтрований список можна відкрити знову. Рядок веде в картку студента.
 */
export default function CuratorStudentsPage() {
  const { groupId = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const meta = usePublicMeta();
  const semester = meta.data?.semester ?? undefined;
  const risks = useCuratorRisks(groupId, semester?.id);
  const filter = parseFilter(params.get('filter'));
  const query = params.get('q') ?? '';
  const data = risks.data;
  const rows = useMemo(() => (data ? filterStudents(data.rows, filter, query) : []), [data, filter, query]);

  const update = (key: 'filter' | 'q', value: string) => {
    const next = new URLSearchParams(params);
    if (!value || value === 'all') next.delete(key);
    else next.set(key, value);
    setParams(next, { replace: true });
  };

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader title={data ? `Студенти ${data.group.code}` : 'Студенти групи'} size="headline" />
      <CuratorTabs groupId={groupId} />
      <PageErrorScope queries={[meta, risks]}>
        {meta.isError || risks.isError ? null : meta.isPending || risks.isLoading ? (
          <LoadingRegion label="Завантажуємо студентів…" className="flex flex-col gap-3">
            <Skeleton className="h-11 w-64" />
            {[0, 1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-16 w-full" />
            ))}
          </LoadingRegion>
        ) : !semester ? (
          <EmptyState title="Зараз немає навчального семестру." description="Список зʼявиться, коли диспетчер почне семестр." />
        ) : data ? (
          <>
            <RiskSummary data={data} />
            <div className="flex flex-col gap-3 md:flex-row md:items-center">
              <SegmentedControl<'all' | 'risk'>
                value={filter === 'all' ? 'all' : 'risk'}
                onValueChange={(value) => update('filter', value)}
                options={[
                  { value: 'all', label: `Усі · ${data.students}` },
                  { value: 'risk', label: `Ризик · ${data.atRisk}` },
                ]}
                aria-label="Кого показати"
              />
              <label className="relative min-w-0 md:ml-auto md:w-72">
                <span className="sr-only">Пошук студента</span>
                <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
                <Input type="search" value={query} onChange={(event) => update('q', event.target.value)} placeholder="Прізвище" className="w-full pl-9" />
              </label>
            </div>
            {filter !== 'all' ? <RuleFilters data={data} filter={filter} onChange={(value) => update('filter', value)} /> : null}
            {rows.length === 0 ? (
              <p className="text-ui text-secondary text-pretty" role="status">
                {query ? `Нікого не знайдено за «${query}».` : filter === 'all' ? 'У групі цього семестру немає студентів.' : 'Нікого в ризику за цими правилами. Так тримати.'}
              </p>
            ) : (
              <ul className="flex flex-col" aria-label="Студенти групи">
                {rows.map((row) => (
                  <StudentRow key={row.student.id} row={row} data={data} groupId={groupId} />
                ))}
              </ul>
            )}
          </>
        ) : null}
      </PageErrorScope>
    </div>
  );
}

/** Одне речення замість рядка плиток: «У ризику 5 з 28 студентів: двійки — 3, пропуски — 2». */
function RiskSummary({ data }: { data: GroupRisksDto }) {
  if (data.students === 0) return null;
  if (data.atRisk === 0) return <p className="text-body text-secondary text-pretty">Ніхто з {countLabel(data.students, STUDENT_FORMS)} не в ризику.</p>;
  const parts = RISK_RULES.filter((rule) => (data.byRule[rule] ?? 0) > 0).map((rule) => `${RISK_RULE_LABEL[rule].toLocaleLowerCase('uk')} — ${data.byRule[rule]}`);
  return (
    <p className="text-body text-pretty text-primary">
      <span className="font-semibold">{`У ризику ${data.atRisk} з ${countLabel(data.students, STUDENT_FORMS)}`}</span>
      {parts.length ? <span className="text-secondary">{`: ${parts.join(', ')}.`}</span> : '.'}
      {data.rules.debtsKnown ? null : <span className="text-secondary"> Борги ще не рахуються.</span>}
    </p>
  );
}

/** Уточнення фільтра «Ризик» за правилом: лише правила, що когось зачепили. */
function RuleFilters({ data, filter, onChange }: { data: GroupRisksDto; filter: StudentFilter; onChange: (value: string) => void }) {
  const rules = RISK_RULES.filter((rule) => (data.byRule[rule] ?? 0) > 0);
  if (rules.length < 2) return null;
  return (
    <div role="group" aria-label="Причина ризику" className="flex flex-wrap gap-2">
      {(['risk', ...rules] as const).map((value) => {
        const active = filter === value;
        return (
          <button
            key={value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(value)}
            className={cn(
              'inline-flex min-h-11 items-center gap-1.5 rounded-control px-3 text-ui font-semibold outline-none focus-visible:outline-2 focus-visible:outline-focus',
              active ? 'bg-selected text-accent' : 'bg-active text-secondary hover-fine:text-primary',
            )}
          >
            {value === 'risk' ? 'Усі причини' : RISK_RULE_LABEL[value]}
            <span className="figures font-normal">{value === 'risk' ? data.atRisk : data.byRule[value]}</span>
          </button>
        );
      })}
    </div>
  );
}

function StudentRow({ row, data, groupId }: { row: StudentRiskDto; data: GroupRisksDto; groupId: string }) {
  const word = levelWord(row.level, data.rules.thresholds);
  const [first, ...rest] = row.reasons;
  return (
    <li className="border-b border-separator last:border-b-0">
      <Link
        to={curatorPages.student(groupId, row.student.id)}
        className="flex min-h-16 w-full min-w-0 items-center gap-3 rounded-control px-2 py-3 outline-none hover-fine:bg-hover focus-visible:outline-2 focus-visible:outline-focus"
      >
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <span className={cn('text-cell font-semibold text-pretty', row.active ? 'text-primary' : 'text-secondary')}>{row.student.fullName}</span>
            {row.active ? null : <span className="text-caption text-muted">вибув</span>}
            <LabelChips labels={row.labels} />
          </span>
          {first ? (
            <span className="text-caption text-pretty text-danger">
              {first.text}
              {rest.length ? <span className="text-secondary">{` · ще ${rest.length}`}</span> : null}
            </span>
          ) : null}
        </span>
        <span className="flex shrink-0 flex-col items-end gap-0.5">
          <span className="figures text-cell font-semibold text-primary" title="Без поважної причини">
            {hoursShort(row.measuredHours)}
          </span>
          {word ? <span className={cn('text-caption font-semibold', row.level === 'CRITICAL' ? 'text-danger' : 'text-secondary')}>{word}</span> : null}
          {row.noteCount > 0 ? (
            <span className="inline-flex items-center gap-1 text-caption text-muted" aria-label={`Нотаток: ${row.noteCount}`}>
              <NotebookPen aria-hidden="true" className="size-3.5" />
              <span className="figures">{row.noteCount}</span>
            </span>
          ) : null}
        </span>
        <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted" />
      </Link>
    </li>
  );
}
