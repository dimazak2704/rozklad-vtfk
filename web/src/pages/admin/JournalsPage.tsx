import { ChevronRight, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useAdminGradebooks } from '@/api/gradebook';
import { usePublicMeta } from '@/api/meta';
import type { GradebookSummaryDto } from '@/api/types';
import { STUDENT_FORMS } from '@/components/contingent/labels';
import { groupGradebooks } from '@/components/gradebook/grid-model';
import { EmptyState, Field, FilterSheet, Input, LoadingRegion, PageErrorScope, PageHeader, Select, Skeleton } from '@/components/ui';
import { lineAttr } from '@/lib/discipline-color';
import { countLabel } from '@/lib/labels';
import { formatTeacherName } from '@/lib/teacher-name';

const JOURNAL_FORMS = ['журнал', 'журнали', 'журналів'] as const;
const ORPHAN_FORMS = ['стовпець без пари', 'стовпці без пари', 'стовпців без пари'] as const;
const ALL = 'all';

/** Пошук без регістру й апострофів: «обʼєкт» і «об'єкт» — те саме. */
function normalize(value: string): string {
  return value.toLocaleLowerCase('uk').replace(/[’'ʼ`]/g, '');
}

/** Чи підходить журнал під пошук за дисципліною або викладачем. */
export function matchesQuery(gradebook: GradebookSummaryDto, query: string): boolean {
  const needle = normalize(query.trim());
  if (!needle) return true;
  const haystack = [gradebook.discipline.name, ...gradebook.teachers.map((teacher) => formatTeacherName(teacher, 'grid'))];
  return haystack.some((text) => normalize(text).includes(needle));
}

/**
 * «Журнали» диспетчера: усі журнали поточного семестру за групами (DEC-17, третя вкладка адмінки на телефоні).
 * Фільтр групи й пошук за дисципліною чи викладачем — рядком над списком, а на телефоні в шторці «Фільтри».
 * Журнал відкривається тією ж сторінкою, що й у викладача (`/me/journal/:id`), з роллю «Адміністратор».
 */
export default function JournalsPage() {
  const meta = usePublicMeta();
  const semester = meta.data?.semester ?? null;
  const list = useAdminGradebooks(semester?.id);
  const [groupId, setGroupId] = useState<string>(ALL);
  const [query, setQuery] = useState('');

  const groupOptions = useMemo(() => {
    const groups = new Map<string, { code: string; course: number }>();
    for (const gradebook of list.data ?? []) groups.set(gradebook.group.id, { code: gradebook.group.code, course: gradebook.group.course });
    const sorted = [...groups.entries()].sort(([, a], [, b]) => a.course - b.course || a.code.localeCompare(b.code, 'uk'));
    return [{ value: ALL, label: 'Усі групи' }, ...sorted.map(([id, group]) => ({ value: id, label: group.code }))];
  }, [list.data]);

  const filtered = useMemo(
    () => (list.data ?? []).filter((gradebook) => (groupId === ALL || gradebook.group.id === groupId) && matchesQuery(gradebook, query)),
    [list.data, groupId, query],
  );
  const sections = useMemo(() => groupGradebooks(filtered), [filtered]);
  const activeCount = (groupId === ALL ? 0 : 1) + (query.trim() ? 1 : 0);
  const reset = () => {
    setGroupId(ALL);
    setQuery('');
  };

  const loading = meta.isPending || list.isLoading;
  const failed = meta.isError || list.isError;
  const total = list.data?.length ?? 0;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Журнали"
        meta={semester ? <span>{total > 0 ? `${semester.name} · ${countLabel(total, JOURNAL_FORMS)}` : semester.name}</span> : undefined}
      />
      <PageErrorScope queries={[meta, list]}>
        {failed ? null : loading ? (
          <LoadingRegion label="Завантажуємо журнали…">
            <div className="flex flex-col gap-3">
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-16 w-full rounded-popover" />
              ))}
            </div>
          </LoadingRegion>
        ) : !semester ? (
          <EmptyState title="Зараз немає навчального семестру." description="Журнали зʼявляться, коли почнеться семестр." />
        ) : total === 0 ? (
          <EmptyState
            title="У цьому семестрі ще немає журналів."
            description="Журнал групи зʼявляється з навантаження чи розкладу, коли в групи є пари дисципліни."
          />
        ) : (
          <>
            <FilterSheet
              activeCount={activeCount}
              onReset={reset}
              resultLabel={filtered.length === 0 ? 'Нічого не знайдено' : `Показати ${countLabel(filtered.length, JOURNAL_FORMS)}`}
            >
              <Field label="Група" className="md:w-44">
                <Select value={groupId} onValueChange={setGroupId} options={groupOptions} />
              </Field>
              <Field label="Дисципліна або викладач" className="md:w-72">
                <Input
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Наприклад, математика"
                  iconStart={<Search className="size-4" />}
                  autoComplete="off"
                />
              </Field>
            </FilterSheet>
            {sections.length === 0 ? (
              <EmptyState title="Таких журналів немає." description="Змініть групу чи пошук або скиньте фільтри." />
            ) : (
              <div className="flex flex-col gap-8">
                {sections.map((section) => (
                  <section key={section.code} aria-labelledby={`journals-${section.code}`} className="flex flex-col gap-2">
                    <h2 id={`journals-${section.code}`} className="font-display text-title font-semibold text-primary">
                      {section.code}
                    </h2>
                    <ul className="flex flex-col">
                      {section.gradebooks.map((gradebook) => (
                        <JournalRow key={gradebook.id} gradebook={gradebook} />
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
            )}
          </>
        )}
      </PageErrorScope>
    </div>
  );
}

function JournalRow({ gradebook }: { gradebook: GradebookSummaryDto }) {
  const teachers = gradebook.teachers.map((teacher) => formatTeacherName(teacher, 'grid')).join(', ');
  const facts = [countLabel(gradebook.studentCount, STUDENT_FORMS)];
  if (gradebook.split) facts.push(`підгрупи ${gradebook.subgroups.join(', ')}`);
  return (
    <li className="border-b border-separator">
      <Link
        to={`/me/journal/${gradebook.id}`}
        className="group/row flex min-h-14 items-center gap-3 rounded-control px-2 py-3 outline-none hover-fine:bg-hover focus-visible:outline-2 focus-visible:outline-focus"
      >
        <span {...lineAttr(gradebook.discipline)} aria-hidden="true" className="size-2 shrink-0 rounded-full bg-[var(--line-dot)]" />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-cell text-primary">{gradebook.discipline.name}</span>
          <span className="text-caption text-secondary">
            {teachers ? `${teachers} · ` : 'Без викладача · '}
            {facts.join(' · ')}
          </span>
          {gradebook.orphanedCount > 0 ? (
            <span className="text-caption font-[650] text-change">
              {countLabel(gradebook.orphanedCount, ORPHAN_FORMS)}: пари скасовано, а оцінки лишилися
            </span>
          ) : null}
        </span>
        <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted transition-transform duration-150 group-hover/row:translate-x-0.5 rtl:rotate-180" />
      </Link>
    </li>
  );
}
