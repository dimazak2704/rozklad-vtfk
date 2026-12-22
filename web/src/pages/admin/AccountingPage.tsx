import { ArrowRight } from 'lucide-react';
import { useMemo } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useAccountingRows, useGroupTheory, type AccountingRow } from '@/api/accounting';
import { activeSemesterOf, useSemesters } from '@/api/calendar';
import { useCatalogOptions } from '@/api/catalog';
import { GroupTheoryList, GroupTheoryNote, PlanExplanation } from '@/components/accounting/GroupTheoryNote';
import { HoursBar, HoursBarLegend } from '@/components/accounting/HoursBar';
import {
  accountingSummary,
  changesLink,
  matchesFilter,
  missingFromTimetable,
  needsAttention,
  STATUS_ORDER,
  statusTextClass,
  statusLabel,
  suggestionAction,
  timetableLink,
  type StatusFilter,
} from '@/components/accounting/model';
import { waitsForNetwork } from '@/components/admin-daily/network';
import { TeacherStats } from '@/components/accounting/TeacherStats';
import { DisciplineLabel } from '@/components/load/DisciplineLabel';
import { planHint } from '@/components/accounting/theory';
import {
  Combobox,
  DataTable,
  EmptyState,
  OfflineState,
  PageErrorBanner,
  PageHeader,
  Panel,
  Select,
  Skeleton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Tooltip,
  buttonClass,
  type DataTableColumn,
} from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatNumericDate, todayInKyiv } from '@/lib/date';

const FILTERS: ReadonlyArray<{ value: StatusFilter; label: string }> = [
  { value: 'attention', label: 'Потребують уваги' },
  { value: 'WILL_OVERRUN', label: 'Перевищать план' },
  { value: 'WILL_UNDERRUN', label: 'Не встигнуть' },
  { value: 'FINISHED', label: 'Вичитано' },
  { value: 'ON_TRACK', label: 'За планом' },
  { value: 'all', label: 'Усі дисципліни' },
];
const FILTER_VALUES = new Set(FILTERS.map((f) => f.value));
/** Сторінка «Усіх дисциплін» (понад 600 рядків) — як у навантаженні. */
const PAGE_SIZE = 50;

/** Облік годин: план, факт і прогноз за групами з «вичитано» й діями; статистика замін викладачів. */
export default function AccountingPage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'teachers' ? 'teachers' : 'groups';
  const currentMonth = todayInKyiv().slice(0, 7);
  const month = /^\d{4}-\d{2}$/.test(params.get('month') ?? '') ? (params.get('month') as string) : currentMonth;

  const set = (patch: Record<string, string | null>) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        for (const [key, value] of Object.entries(patch)) {
          if (value) next.set(key, value);
          else next.delete(key);
        }
        return next;
      },
      { replace: true },
    );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Облік годин" />
      <Tabs value={tab} onValueChange={(value) => set({ tab: value === 'groups' ? null : value })}>
        <TabsList aria-label="Розділи обліку">
          <TabsTrigger value="groups">За групами</TabsTrigger>
          <TabsTrigger value="teachers">Заміни викладачів</TabsTrigger>
        </TabsList>
        <TabsContent value="groups">
          <GroupsAccounting params={params} set={set} />
        </TabsContent>
        <TabsContent value="teachers">
          <TeacherStats month={month} currentMonth={currentMonth} onMonthChange={(value) => set({ month: value === currentMonth ? null : value })} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function GroupsAccounting({ params, set }: { params: URLSearchParams; set: (patch: Record<string, string | null>) => void }) {
  const semesters = useSemesters();
  const activeSemester = activeSemesterOf(semesters.data);
  const semester = semesters.data?.find((s) => s.id === params.get('semester')) ?? activeSemester;
  const active = semester?.id === activeSemester?.id;
  const groupId = params.get('group');
  const rawFilter = params.get('status') as StatusFilter | null;
  const filter: StatusFilter = rawFilter && FILTER_VALUES.has(rawFilter) ? rawFilter : groupId ? 'all' : 'attention';
  const rows = useAccountingRows(semester?.id, groupId);
  const theory = useGroupTheory(semester?.id, groupId);
  const groups = useCatalogOptions('groups');
  const theoryByGroup = useMemo(() => new Map((theory.data ?? []).map((t) => [t.group.id, t])), [theory.data]);

  const counts = useMemo(() => {
    const out = new Map<StatusFilter, number>();
    for (const f of FILTERS) out.set(f.value, (rows.data ?? []).filter((row) => matchesFilter(row, f.value)).length);
    return out;
  }, [rows.data]);

  const visible = useMemo(
    () =>
      (rows.data ?? [])
        .filter((row) => matchesFilter(row, filter))
        .sort(
          (a, b) =>
            (groupId
              ? 0
              : a.group.code.localeCompare(b.group.code, 'uk', {
                  numeric: true,
                })) ||
            STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
            a.discipline.shortName.localeCompare(b.discipline.shortName, 'uk'),
        ),
    [rows.data, filter, groupId],
  );
  // одна група — усі її дисципліни одразу; усі групи — сторінками (параметр `page` з одиниці, як у навантаженні)
  const paged = !groupId && visible.length > PAGE_SIZE;
  const pageCount = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const page = paged ? Math.min(pageCount - 1, Math.max(0, (Number(params.get('page')) || 1) - 1)) : 0;
  const pageRows = useMemo(() => (paged ? visible.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE) : visible), [paged, visible, page]);

  const columns = useMemo<Array<DataTableColumn<AccountingRow>>>(
    () => [
      ...(groupId
        ? []
        : [
            {
              id: 'group',
              header: 'Група',
              width: '5.5rem',
              cell: (row: AccountingRow) => <span className="figures font-semibold">{row.group.code}</span>,
            } satisfies DataTableColumn<AccountingRow>,
          ]),
      {
        id: 'discipline',
        header: 'Дисципліна',
        rowHeader: true,
        // частка, а не rem: на широкому екрані повна назва видна цілком, на планшеті колонка віддає місце «Стану»
        width: '40%',
        // на планшеті без миші підказки немає: повна назва переноситься, інакше «Теоретичні о…» не прочитати
        cell: (row) => <DisciplineLabel discipline={row.discipline} fullOnTouch />,
      },
      {
        id: 'fact',
        header: 'Вичитано',
        width: '7rem',
        className: 'whitespace-nowrap',
        cell: (row) => (
          <span className="text-ui text-secondary">
            <span className="figures font-semibold text-primary">{row.fact}</span> з{' '}
            {/* чому план саме такий: години на тиждень лише за тижні теорії групи або задане число */}
            <Tooltip content={planHint(row, theoryByGroup.get(row.group.id))}>
              <span
                tabIndex={0}
                className="figures rounded-tag underline decoration-dotted decoration-1 underline-offset-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
              >
                {row.plan}
              </span>
            </Tooltip>{' '}
            год
          </span>
        ),
      },
      {
        id: 'bar',
        header: 'Хід',
        hideBelow: 'md',
        // у стосі на телефоні смуга без місця — числа «30 з 54 год» уже сказали те саме
        className: 'max-md:hidden!',
        cell: (row) => <HoursBar row={row} />,
      },
      {
        id: 'status',
        header: 'Стан',
        width: '19rem',
        cell: (row) => <StatusCell row={row} active={active} />,
      },
    ],
    [groupId, theoryByGroup, active],
  );

  if (waitsForNetwork(semesters)) return <OfflineState description="Облік годин ще не завантажено. Він зʼявиться сам, щойно відновиться звʼязок." />;
  if (semesters.isPending) return <Skeleton className="h-64 w-full" />;
  if (semesters.isLoadingError) {
    return (
      <PageErrorBanner
        error={semesters.error}
        onRetry={() => void semesters.refetch()}
        retrying={semesters.isFetching}
        title="Семестри не завантажено"
      />
    );
  }
  if (!semester) {
    return (
      <EmptyState
        title="Семестрів ще немає."
        description="Облік рахується в межах семестру."
        action={
          <Link to="/admin/calendar" className={buttonClass({ variant: 'ghost', size: 'sm' })}>
            Створити семестр у календарі
          </Link>
        }
      />
    );
  }

  const group = groups.items?.find((g) => g.id === groupId);
  // показуємо лише стани, що є в даних (і поточний) — без «Перевищать 0»
  const filterOptions = FILTERS.filter((f) => f.value === filter || f.value === 'all' || (counts.get(f.value) ?? 0) > 0).map((f) => ({
    value: f.value,
    label: rows.data ? `${f.label} · ${counts.get(f.value) ?? 0}` : f.label,
  }));

  const groupTheory = groupId ? theoryByGroup.get(groupId) : undefined;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1 empty:hidden">
        {rows.data ? <p className="max-w-3xl text-body text-secondary">{accountingSummary(rows.data, counts.get('attention') ?? 0)}</p> : null}
        {groupTheory ? <GroupTheoryNote theory={groupTheory} /> : null}
        {!groupId && theory.data && theory.data.length > 0 ? <GroupTheoryList items={theory.data} /> : rows.data ? <PlanExplanation /> : null}
      </div>
      <div className="grid grid-cols-1 items-end gap-3 min-[23rem]:grid-cols-[1.65fr_minmax(0,1fr)] sm:flex sm:flex-wrap">
        {semesters.data.length > 1 ? (
          <label className="flex w-full flex-col gap-1 text-caption font-[650] text-primary sm:w-auto">
            Семестр
            <Select<string>
              className="w-full sm:w-60"
              value={semester.id}
              onValueChange={(value) =>
                set({
                  semester: value === activeSemester?.id ? null : value,
                  page: null,
                })
              }
              options={semesters.data.map((s) => ({
                value: s.id,
                label: s.name,
                description: s.active ? 'Активний' : undefined,
              }))}
            />
          </label>
        ) : null}
        <label className="flex w-full min-w-0 flex-col gap-1 text-caption font-[650] text-primary sm:w-auto">
          Група
          <Combobox
            className="w-full sm:w-44"
            value={groupId}
            onValueChange={(value) => set({ group: value, status: null, page: null })}
            options={(groups.items ?? []).map((g) => ({
              value: g.id,
              label: g.code,
              description: `${g.course} курс`,
            }))}
            placeholder="Усі групи"
            searchPlaceholder="Код групи"
            loading={groups.isPending}
            clearable
          />
        </label>
        <label className="col-span-full flex w-full flex-col gap-1 text-caption font-[650] text-primary sm:w-auto">
          Показати
          <Select<StatusFilter> className="w-full sm:w-64" value={filter} onValueChange={(value) => set({ status: value, page: null })} options={filterOptions} />
        </label>
      </div>
      {/* смуга «Хід» є лише від 768 px — там і пояснення до неї */}
      {visible.length > 0 ? <HoursBarLegend className="-mb-1 max-md:hidden" /> : null}
      <Panel flush>
        <DataTable
          caption={group ? `Облік годин групи ${group.code}` : `Облік годин: ${semester.name}`}
          columns={columns}
          rows={rows.data ? pageRows : undefined}
          getRowId={(row) => `${row.group.id}-${row.discipline.id}`}
          loading={rows.isPending}
          error={rows.error}
          onRetry={() => void rows.refetch()}
          rowClassName={(row) => (needsAttention(row) ? undefined : 'text-secondary')}
          mobileRow={(row) => mobileAccountingRow(row, groupId, active)}
          pagination={
            paged
              ? { page, size: PAGE_SIZE, total: visible.length, onPageChange: (next) => set({ page: next === 0 ? null : String(next + 1) }), noun: 'дисциплін' }
              : undefined
          }
          empty={
            rows.data && rows.data.length > 0 ? (
              <EmptyState
                size="sm"
                title={filter === 'attention' ? 'Усе за планом.' : 'Таких дисциплін немає.'}
                description={filter === 'attention' ? 'Прогноз оновлюється після кожного розпорядження.' : undefined}
                action={
                  <button type="button" className={buttonClass({ variant: 'ghost', size: 'sm' })} onClick={() => set({ status: 'all', page: null })}>
                    Показати всі дисципліни
                  </button>
                }
              />
            ) : (
              <EmptyState
                size="sm"
                title="Плану годин ще немає."
                description="Облік рахується від навантаження."
                action={
                  <Link to={active ? '/admin/load' : `/admin/load?semester=${semester.id}`} className={buttonClass({ variant: 'ghost', size: 'sm' })}>
                    Внести навантаження
                  </Link>
                }
              />
            )
          }
        />
      </Panel>
    </div>
  );
}

/** Стан словом і одна дія з пропозиції — без повтору того самого в бейджі, реченні й посиланні. */
function StatusCell({ row, active }: { row: AccountingRow; active: boolean }) {
  const finish = row.forecastFinishDate && row.status !== 'WILL_UNDERRUN' ? formatNumericDate(row.forecastFinishDate) : null;
  return (
    <span className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
      {/* колір — лише в крапці; «не вистачить» — сіра крапка (прогноз), бурштин лише в перевищення */}
      <span className="inline-flex items-center gap-2 text-ui font-[550] whitespace-nowrap text-primary">
        <span aria-hidden="true" className={cn('size-2 rounded-full bg-current', statusTextClass(row))} />
        {statusLabel(row)}
        {finish && row.status === 'ON_TRACK' ? <span className="font-normal text-muted figures">до {finish}</span> : null}
      </span>
      <SuggestionLink row={row} active={active} />
    </span>
  );
}

/**
 * «Додати 2 пари →» — у заміни з уже вибраною групою й дисципліною. Видно завжди: дія є лише в рядках, що потребують
 * уваги, і саме по неї диспетчер приходить на сторінку. Дисципліни, якої в розкладі групи немає, не бракує «N пар»: її
 * ставлять у розклад, тож посилання веде туди. Редактор розкладу й «Заміни» без дати працюють з активним семестром:
 * для іншого (`active: false`) такого посилання немає, лише слова.
 */
function SuggestionLink({ row, active }: { row: AccountingRow; active: boolean }) {
  const missing = missingFromTimetable(row);
  if (!active && missing) return row.suggestion ? <span className="text-caption text-secondary">Немає в розкладі</span> : null;
  if (!active && !row.suggestion?.fromDate) return null;
  const link = missing ? timetableLink(row) : changesLink(row);
  if (!row.suggestion || !link) return null;
  const text = missing ? 'Немає в розкладі' : suggestionAction(row.suggestion);
  // текст звучить як дія тут, а насправді веде в «Заміни» із заповненою формою чи в «Розклад» до групи
  return (
    <Tooltip content={missing ? `Відкрити розклад групи ${row.group.code}` : 'Відкрити заміни: група й дисципліна вже вибрані'} align="start">
      <Link
        to={link}
        aria-label={`${text}: ${row.group.code}, ${row.discipline.shortName} — ${missing ? 'відкрити розклад групи' : 'у замінах'}`}
        className={cn(
          'inline-flex min-h-6 w-fit items-center rounded-tag text-caption font-[650] text-accent underline-offset-2 hover-fine:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus pointer-coarse:min-h-11',
          // натискання — заливка під текстом без зсуву (як у рядків-посилань)
          'active:bg-active',
        )}
      >
        <ArrowLabel text={text} />
      </Link>
    </Tooltip>
  );
}

/**
 * Підпис дії зі стрілкою: стрілка тримається за останнє слово, тож коли підпис переноситься («Зняти 7 пар після /
 * 7 грудня →»), вона не відʼїжджає до правого краю клітинки й не лишається сама в рядку.
 */
function ArrowLabel({ text }: { text: string }) {
  const cut = text.lastIndexOf(' ');
  return (
    <span>
      {cut > 0 ? `${text.slice(0, cut)} ` : null}
      <span className="whitespace-nowrap">
        {text.slice(cut + 1)}
        {'\u00a0'}
        <ArrowRight aria-hidden="true" className="inline size-3.5 align-[-0.15em] rtl:rotate-180" />
      </span>
    </span>
  );
}

/** Рядок списку на телефоні: «1ВЕ · БіЕ», під ним «● 30 з 54 год · не вистачить 4 год», ще нижче — дія. */
function mobileAccountingRow(row: AccountingRow, groupId: string | null | undefined, active: boolean) {
  const label = statusLabel(row);
  return {
    title: groupId ? row.discipline.shortName : `${row.group.code} · ${row.discipline.shortName}`,
    caption: (
      <>
        <span aria-hidden="true" className={cn('me-1.5 inline-block size-2 rounded-full bg-current align-middle', statusTextClass(row))} />
        {row.fact} з {row.plan} год · {label.charAt(0).toLocaleLowerCase('uk') + label.slice(1)}
      </>
    ),
    // дія — окремим рядком під підписом: у вузькій правій колонці вона рвалася на два нерівні рядки
    action: <SuggestionLink row={row} active={active} />,
  };
}
