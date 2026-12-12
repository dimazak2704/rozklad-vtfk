import { ClipboardPaste, FileUp, KeyRound, Plus, Search } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { activeSemesterOf, useSemesters } from '@/api/calendar';
import { useCatalogOptions } from '@/api/catalog';
import { useGroupAccountStates, useGroupStudents, useStudents, useStudentSubgroups, type StudentAccountState } from '@/api/contingent';
import type { GroupStudentDto, StudentDto } from '@/api/types';
import { useTableUrlState } from '@/components/catalog/useTableUrlState';
import { EmptyValue } from '@/components/catalog/FormParts';
import { ACCOUNT_STATE, accessSummary } from '@/components/contingent/account-labels';
import { GroupAccessDialog } from '@/components/contingent/GroupAccessDialog';
import { FUNDING_LABEL, membershipStart, STUDENT_FORMS, subgroupOn } from '@/components/contingent/labels';
import { StudentCard, StudentStatusText } from '@/components/contingent/StudentCard';
import { StudentFormDialog } from '@/components/contingent/StudentForm';
import { SubgroupAssignment } from '@/components/contingent/SubgroupAssignment';
import {
  Button,
  buttonClass,
  Combobox,
  DataTable,
  EmptyState,
  Input,
  PageHeader,
  Panel,
  SegmentedControl,
  Skeleton,
  StatusText,
  Tooltip,
  type DataTableColumn,
} from '@/components/ui';
import { handleSearchEscape, useHotkeys } from '@/hooks/useHotkeys';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { todayInKyiv } from '@/lib/date';
import { countLabel } from '@/lib/labels';
import { matchScore } from '@/lib/search';
import { useRegisterCommands } from '@/stores/commands';

const PAGE_SIZE = 50;
const FILTER_LABEL = 'flex w-full flex-col gap-1 text-caption font-[650] text-primary sm:w-auto';
type View = 'list' | 'subgroups';

/**
 * Студенти: список групи на сьогодні з пошуком, підгрупою й фінансуванням; без групи — пошук серед усіх
 * (там видно й тих, хто в академвідпустці чи відрахований). Картка студента — у шторці праворуч;
 * «Підгрупи» — розподіл групи в активному семестрі. У списку групи — стан доступу до кабінету студента й
 * «Надати доступ групі» з планом перед запуском (S-01).
 */
export default function StudentsPage() {
  const navigate = useNavigate();
  const table = useTableUrlState(null, ['group', 'view']);
  const groupId = table.get('group') ?? null;
  const view: View = groupId && table.get('view') === 'subgroups' ? 'subgroups' : 'list';
  const studentId = table.get('student') ?? null;
  const groups = useCatalogOptions('groups');
  const group = groups.items?.find((g) => g.id === groupId);
  const semesters = useSemesters();
  const semester = activeSemesterOf(semesters.data);
  const [creating, setCreating] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  const openNew = () => setCreating(true);
  const openPaste = () => void navigate(groupId ? `/admin/students/paste?group=${groupId}` : '/admin/students/paste');
  // файл .xlsx/.xls/.csv з будь-якою шапкою (1-6b): та сама сторінка імпорту, вкладка «Файл»
  const openImport = () => void navigate(groupId ? `/admin/students/import?group=${groupId}` : '/admin/students/import');
  useHotkeys([
    { keys: 'n', handler: openNew, description: 'Новий студент', group: 'Студенти', enabled: !creating && studentId === null },
    { keys: '/', handler: () => searchRef.current?.focus(), description: 'Пошук студента', group: 'Студенти' },
  ]);
  useRegisterCommands([
    { id: 'new-student', label: 'Додати студента', group: 'Студенти', icon: Plus, shortcut: 'n', perform: openNew },
    { id: 'paste-students', label: 'Вставити список групи з таблиці', group: 'Студенти', icon: ClipboardPaste, perform: openPaste },
    { id: 'import-students', label: 'Завантажити список групи файлом', group: 'Студенти', icon: FileUp, perform: openImport },
  ]);

  const openStudent = (id: string | null) => table.set({ student: id, page: table.page > 0 ? table.page : null });

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Студенти"
        meta={group ? `${group.code}, ${group.course} курс` : undefined}
        primaryAction={
          <Tooltip content={null} shortcut="n">
            <Button variant="primary" iconStart={<Plus aria-hidden="true" className="size-4" />} onClick={openNew}>
              Додати студента
            </Button>
          </Tooltip>
        }
        more={[
          { label: 'Завантажити файл', icon: <FileUp aria-hidden="true" className="size-4" />, onSelect: openImport },
          { label: 'Вставити список з таблиці', icon: <ClipboardPaste aria-hidden="true" className="size-4" />, onSelect: openPaste },
        ]}
      />

      <div className="flex flex-wrap items-end gap-3">
        <label className={FILTER_LABEL}>
          Група
          <Combobox
            className="w-full sm:w-44"
            value={groupId}
            onValueChange={(value) => table.set({ group: value, view: null })}
            options={(groups.items ?? []).map((g) => ({ value: g.id, label: g.code, description: `${g.course} курс` }))}
            placeholder="Усі групи"
            searchPlaceholder="Код: 4КІ1 або 4ki1"
            loading={groups.isPending}
            clearable
          />
        </label>
        {view === 'list' ? (
          <Input
            ref={searchRef}
            type="search"
            value={table.q}
            onChange={(event) => table.set({ q: event.target.value })}
            onKeyDown={(event) => handleSearchEscape(event, table.q, () => table.set({ q: null }))}
            placeholder="Прізвище, залікова або e-mail"
            iconStart={<Search aria-hidden="true" className="size-4" />}
            aria-label="Пошук студента"
            wrapperClassName="w-full sm:w-72"
          />
        ) : null}
        {groupId ? (
          <SegmentedControl<View>
            aria-label="Що показати"
            value={view}
            onValueChange={(next) => table.set({ view: next === 'list' ? null : next })}
            options={[
              { value: 'list', label: 'Список' },
              { value: 'subgroups', label: 'Підгрупи' },
            ]}
          />
        ) : null}
      </div>

      {view === 'subgroups' && group ? (
        semesters.isPending ? (
          <Skeleton className="h-64 w-full" />
        ) : semester ? (
          <SubgroupAssignment key={`${group.id}-${semester.id}`} group={group} semester={semester} />
        ) : (
          <EmptyState
            title="Семестрів ще немає."
            description="Підгрупи студентів розподіляють у межах семестру."
            action={
              <Link to="/admin/calendar" className={buttonClass({ variant: 'ghost', size: 'sm' })}>
                Створити семестр у календарі
              </Link>
            }
          />
        )
      ) : groupId ? (
        <GroupRoster groupId={groupId} groupCode={group?.code ?? ''} semesterId={semester?.id ?? null} query={table.q} onOpen={openStudent} onAdd={openNew} onPaste={openPaste} />
      ) : (
        <AllStudents query={table.q} page={table.page} onPageChange={table.setPage} onOpen={openStudent} onPaste={openPaste} />
      )}

      <StudentCard studentId={studentId} onClose={() => openStudent(null)} />
      {creating ? (
        <StudentFormDialog
          student={null}
          defaultGroupId={groupId}
          open
          onOpenChange={(open) => setCreating(open)}
          onCreated={(detail) => openStudent(detail.student.id)}
        />
      ) : null}
    </div>
  );
}

interface RosterProps {
  groupId: string;
  groupCode: string;
  semesterId: string | null;
  query: string;
  onOpen: (id: string) => void;
  onAdd: () => void;
  onPaste: () => void;
}

/** «Користується» — словом і знаком; поки стан не прийшов, клітинка порожня, без мерехтіння «—». */
function AccountStateText({ state }: { state: StudentAccountState | undefined }) {
  if (!state) return null;
  const { label, kind } = ACCOUNT_STATE[state];
  return <StatusText kind={kind}>{label}</StatusText>;
}

/** Список групи на сьогодні за абеткою; пошук — на місці, без запиту. */
function GroupRoster({ groupId, groupCode, semesterId, query, onOpen, onAdd, onPaste }: RosterProps) {
  const roster = useGroupStudents(groupId);
  const accounts = useGroupAccountStates(groupId);
  const [granting, setGranting] = useState(false);
  const accountOf = useMemo(() => new Map((accounts.data?.students ?? []).map((row) => [row.studentId, row.accountState])), [accounts.data]);
  const summary = accounts.data ? accessSummary(accounts.data.students) : null;
  const subgroups = useStudentSubgroups(groupId, semesterId);
  const today = todayInKyiv();
  const numbered = useMemo(() => (roster.data ?? []).map((row, index) => ({ ...row, index: index + 1 })), [roster.data]);
  const rows = useMemo(() => {
    const q = query.trim();
    return q ? numbered.filter((r) => matchScore(q, r.student.fullName, r.student.recordBookNo, r.student.email) > 0) : numbered;
  }, [numbered, query]);
  const anySplit = (subgroups.data?.length ?? 0) > 0;

  type Row = GroupStudentDto & { index: number };
  const columns = useMemo<Array<DataTableColumn<Row>>>(
    () => [
      { id: 'index', header: '№', numeric: true, width: '3.5rem', cell: (r) => <span className="text-muted">{r.index}</span> },
      {
        id: 'name',
        header: 'Студент',
        rowHeader: true,
        cell: (r) => (
          <span className="flex flex-col gap-0.5">
            <span className="font-[650]">{r.student.fullName}</span>
            {/* хто прийшов посеред року — видно одразу, без картки */}
            {r.membership.reason !== 'ENROLL' ? <span className="text-caption text-secondary">{membershipStart(r.membership)}</span> : null}
            {r.student.needsReview ? <span className="text-caption text-change">дані треба перевірити</span> : null}
          </span>
        ),
      },
      { id: 'record', header: '№ залікової', hideBelow: 'lg', width: '9rem', cell: (r) => r.student.recordBookNo ?? <EmptyValue /> },
      {
        id: 'funding',
        header: 'Фінансування',
        hideBelow: 'sm',
        width: '9rem',
        cell: (r) => (r.student.funding ? FUNDING_LABEL[r.student.funding] : <EmptyValue />),
      },
      {
        id: 'account',
        header: 'Доступ',
        width: '11rem',
        cell: (r) => (accounts.isError ? <EmptyValue /> : <AccountStateText state={accountOf.get(r.student.id)} />),
      },
      ...(anySplit
        ? [
            {
              id: 'subgroup',
              header: 'Підгрупа',
              numeric: true,
              width: '6rem',
              cell: (r: Row) => subgroupOn(subgroups.data ?? [], r.student.id, null, today) ?? <EmptyValue label="без поділу" />,
            } satisfies DataTableColumn<Row>,
          ]
        : []),
    ],
    [anySplit, subgroups.data, today, accountOf, accounts.isError],
  );

  return (
    <>
      {roster.data ? (
        <div className="-mt-2 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex min-w-0 flex-col gap-1 text-ui text-secondary">
            <p>
              Сьогодні в {groupCode} {countLabel(roster.data.length, STUDENT_FORMS)}. Хто у відпустці чи відрахований — знайдіть без вибору групи.
            </p>
            {summary ? <p>{summary}</p> : null}
            {accounts.isError ? (
              <p className="flex flex-wrap items-center gap-x-2">
                Стан доступу зараз не дізнатися: сервіс входу не відповідає.
                <Button size="sm" variant="ghost" className="-ms-2" onClick={() => void accounts.refetch()} loading={accounts.isFetching}>
                  Спробувати ще раз
                </Button>
              </p>
            ) : null}
          </div>
          {roster.data.length > 0 ? (
            <Button
              variant="secondary"
              className="w-full shrink-0 sm:w-auto"
              iconStart={<KeyRound aria-hidden="true" className="size-4" />}
              onClick={() => setGranting(true)}
            >
              Надати доступ групі
            </Button>
          ) : null}
        </div>
      ) : null}
      <GroupAccessDialog
        groupId={groupId}
        groupCode={groupCode}
        open={granting}
        onOpenChange={setGranting}
        onOpenStudent={(id) => {
          setGranting(false);
          onOpen(id);
        }}
      />
      <Panel flush>
        <DataTable
          caption={`Студенти ${groupCode}`}
          columns={columns}
          rows={roster.data ? rows : undefined}
          getRowId={(r) => r.student.id}
          loading={roster.isPending}
          error={roster.error}
          onRetry={() => void roster.refetch()}
          onRowClick={(r) => onOpen(r.student.id)}
          mobileRow={(r) => ({
            title: `${r.index}. ${r.student.fullName}`,
            caption: [r.student.funding ? FUNDING_LABEL[r.student.funding] : null, r.student.recordBookNo].filter(Boolean).join(' · '),
            status: <AccountStateText state={accountOf.get(r.student.id)} />,
          })}
          empty={
            query.trim() ? (
              <EmptyState size="sm" title={`У ${groupCode} нікого за запитом «${query.trim()}».`} />
            ) : (
              <EmptyState
                size="sm"
                title={`У ${groupCode} поки нікого немає.`}
                description="Найшвидше — скопіювати список з Google Таблиць."
                action={
                  <Button size="sm" variant="ghost" onClick={onPaste}>
                    Вставити список
                  </Button>
                }
                secondaryAction={
                  <Button size="sm" variant="ghost" onClick={onAdd}>
                    Додати одного
                  </Button>
                }
              />
            )
          }
        />
      </Panel>
    </>
  );
}

interface AllStudentsProps {
  query: string;
  page: number;
  onPageChange: (page: number) => void;
  onOpen: (id: string) => void;
  onPaste: () => void;
}

/** Усі студенти з пошуком на сервері: стан і група — на сьогодні. */
function AllStudents({ query, page, onPageChange, onOpen, onPaste }: AllStudentsProps) {
  const q = useDebouncedValue(query.trim(), 250);
  const students = useStudents({ q: q || undefined, page, size: PAGE_SIZE });
  const columns = useMemo<Array<DataTableColumn<StudentDto>>>(
    () => [
      { id: 'name', header: 'Студент', rowHeader: true, cell: (s) => <span className="font-[650]">{s.fullName}</span> },
      { id: 'group', header: 'Група', width: '6rem', cell: (s) => (s.group ? <span className="figures">{s.group.code}</span> : <EmptyValue label="не в групі" />) },
      { id: 'status', header: 'Стан', width: '11rem', cell: (s) => <StudentStatusText status={s.status} /> },
      { id: 'funding', header: 'Фінансування', hideBelow: 'md', width: '9rem', cell: (s) => (s.funding ? FUNDING_LABEL[s.funding] : <EmptyValue />) },
      { id: 'record', header: '№ залікової', hideBelow: 'lg', width: '9rem', cell: (s) => s.recordBookNo ?? <EmptyValue /> },
    ],
    [],
  );
  const data = students.data;
  return (
    <Panel flush>
      <DataTable
        caption="Усі студенти"
        columns={columns}
        rows={data?.items}
        getRowId={(s) => s.id}
        loading={students.isPending}
        error={students.error}
        onRetry={() => void students.refetch()}
        onRowClick={(s) => onOpen(s.id)}
        mobileRow={(s) => ({ title: s.fullName, caption: s.group?.code ?? 'не в групі', status: <StudentStatusText status={s.status} /> })}
        pagination={data && data.total > data.size ? { page: data.page, size: data.size, total: data.total, onPageChange, noun: 'студентів' } : undefined}
        empty={
          q ? (
            <EmptyState size="sm" title={`Нікого за запитом «${q}».`} description="Шукайте за прізвищем, номером залікової або e-mail." />
          ) : (
            <EmptyState
              size="sm"
              title="Студентів ще немає."
              description="Оберіть групу й вставте її список з Google Таблиць."
              action={
                <Button size="sm" variant="ghost" onClick={onPaste}>
                  Вставити список
                </Button>
              }
            />
          )
        }
      />
    </Panel>
  );
}
