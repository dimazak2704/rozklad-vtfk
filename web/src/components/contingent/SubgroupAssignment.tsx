import { Rows2, Save, Undo2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import type { CalendarSemester } from '@/api/calendar';
import type { CatalogGroup } from '@/api/catalog';
import { useAssignStudentSubgroups, useGroupStudents, useStudentSubgroups } from '@/api/contingent';
import { useLoadItems } from '@/api/load';
import type { DisciplineRef, IsoDate, Uuid } from '@/api/types';
import { DateInput } from '@/components/calendar/DateInput';
import { FormAlert } from '@/components/catalog/FormParts';
import { Button, buttonClass, EmptyState, ErrorState, notify, Panel, RadioGroup, SegmentedControl, Select, SkeletonText } from '@/components/ui';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { formatNumericDate, isIsoDate, todayInKyiv } from '@/lib/date';
import { countLabel } from '@/lib/labels';
import { trackFinal } from '@/lib/undo/actions';
import { confirm } from '@/stores/confirm';
import { STUDENT_FORMS, subgroupOn } from './labels';
import { assignmentErrors, clampDate, draftItems, halfSplit, withChoice, type SubgroupDraft } from './subgroup-plan';

const DEFAULT_SPLIT = 'default';
const NONE = 'none';
const LABEL = 'flex flex-col gap-1 text-caption font-[650] text-primary';
/** Вужче 640 px рядок студента складається: імʼя зверху, під ним перемикач на всю ширину. */
export const STACKED_QUERY = '(max-width: 639.98px)';

interface SubgroupAssignmentProps {
  group: CatalogGroup;
  semester: CalendarSemester;
}

/**
 * Розподіл групи на підгрупи в семестрі: таблиця з перемикачем у кожному рядку (стрілки — вибір, Tab — наступний
 * студент). Типовий поділ діє для всіх поділених дисциплін; для окремої дисципліни можна задати інший.
 * Зміна діє з дати: попередній рядок закривається напередодні, історія лишається. На телефоні — список: імʼя, під
 * ним перемикач підгрупи на всю ширину (широка таблиця з радіокнопками там не вміщалася).
 */
export function SubgroupAssignment({ group, semester }: SubgroupAssignmentProps) {
  const [from, setFrom] = useState<IsoDate>(() => clampDate(todayInKyiv(), semester.startsOn, semester.endsOn));
  const [disciplineId, setDisciplineId] = useState<Uuid | null>(null);
  const [draft, setDraft] = useState<SubgroupDraft>(new Map());
  const [errors, setErrors] = useState<string[]>([]);
  const validFrom = isIsoDate(from) ? from : null;
  const roster = useGroupStudents(group.id, validFrom ?? undefined);
  const assignments = useStudentSubgroups(group.id, semester.id);
  const load = useLoadItems(semester.id, group.id);
  const assign = useAssignStudentSubgroups(group.id, semester.id);
  const stacked = useMediaQuery(STACKED_QUERY);

  const numbers = group.subgroups.map((s) => s.number).sort((a, b) => a - b);
  const splitDisciplines = useMemo(() => {
    const seen = new Map<Uuid, DisciplineRef>();
    for (const item of load.data ?? []) if (item.splitSubgroups) seen.set(item.discipline.id, item.discipline);
    return [...seen.values()].sort((a, b) => a.shortName.localeCompare(b.shortName, 'uk'));
  }, [load.data]);

  const students = roster.data ?? [];
  const current = (studentId: Uuid) => (validFrom ? subgroupOn(assignments.data ?? [], studentId, disciplineId, validFrom) : null);
  const valueOf = (studentId: Uuid) => (draft.has(studentId) ? (draft.get(studentId) ?? null) : current(studentId));
  const nameOf = (id: Uuid) => students.find((r) => r.student.id === id)?.student.shortName ?? 'Студент';

  /** Незбережені зміни губляться лише після підтвердження. */
  const leaveDraft = async (): Promise<boolean> =>
    draft.size === 0 ||
    confirm({ title: 'Скинути незбережені зміни?', description: `Змінено ${countLabel(draft.size, STUDENT_FORMS)}.`, confirmLabel: 'Скинути', tone: 'danger' });

  const switchDiscipline = async (value: string) => {
    if (!(await leaveDraft())) return;
    setDraft(new Map());
    setErrors([]);
    setDisciplineId(value === DEFAULT_SPLIT ? null : value);
  };

  const save = async () => {
    if (!validFrom) {
      setErrors(['Вкажіть дату, з якої діє поділ.']);
      return;
    }
    const items = draftItems(
      draft,
      students.map((r) => r.student.id),
      disciplineId,
    );
    setErrors([]);
    try {
      await assign.mutateAsync({ from: validFrom, items });
      const target = disciplineId ? splitDisciplines.find((d) => d.id === disciplineId)?.shortName : null;
      trackFinal(
        `${group.code}: підгрупи${target ? ` з «${target}»` : ''} з ${formatNumericDate(validFrom)} (${countLabel(items.length, STUDENT_FORMS)})`,
        'Поділ має історію: щоб повернути, змініть підгрупи знову з тієї самої дати.',
      );
      notify.success(`Підгрупи збережено: ${countLabel(items.length, STUDENT_FORMS)}`);
      setDraft(new Map());
    } catch (error) {
      setErrors(assignmentErrors(error, items, nameOf));
    }
  };

  if (numbers.length === 0) {
    return (
      <EmptyState
        title={`У групи ${group.code} немає підгруп.`}
        description="Спершу додайте підгрупи в довіднику груп — потім тут можна буде розподілити студентів."
        action={
          <Link to="/admin/catalog/groups" className={buttonClass({ variant: 'ghost', size: 'sm' })}>
            Відкрити довідник груп
          </Link>
        }
      />
    );
  }

  const options = [
    ...(disciplineId === null ? [{ value: NONE, label: 'Без поділу' }] : []),
    ...numbers.map((n) => ({ value: String(n), label: `${n}` })),
  ];
  const counts = numbers.map((n) => ({ n, count: students.filter((r) => valueOf(r.student.id) === n).length }));
  const loading = roster.isPending || assignments.isPending;
  const error = roster.error ?? assignments.error;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className={LABEL}>
          Для чого
          <Select<string>
            className="w-full sm:w-72"
            value={disciplineId ?? DEFAULT_SPLIT}
            onValueChange={(value) => void switchDiscipline(value)}
            options={[
              { value: DEFAULT_SPLIT, label: 'Усі поділені дисципліни', description: 'Типовий поділ' },
              ...splitDisciplines.map((d) => ({ value: d.id, label: d.shortName, description: d.name })),
            ]}
          />
        </label>
        <label className={LABEL}>
          Діє з
          <DateInput value={from} onChange={setFrom} min={semester.startsOn} max={semester.endsOn} className="w-40" />
        </label>
        {numbers.length >= 2 && disciplineId === null ? (
          <Button
            variant="secondary"
            iconStart={<Rows2 aria-hidden="true" className="size-4" />}
            onClick={() =>
              setDraft(
                halfSplit(
                  students.map((r) => r.student.id),
                  current,
                ),
              )
            }
            disabled={loading || students.length === 0}
          >
            Поділити навпіл за списком
          </Button>
        ) : null}
      </div>
      <p className="-mt-1 text-caption text-muted">
        {disciplineId
          ? 'Для цієї дисципліни. Хто тут не змінений, лишається в типовій підгрупі.'
          : `З ${validFrom ? formatNumericDate(validFrom) : '…'}; попередній поділ лишається в історії до цієї дати.`}
      </p>

      {errors.length > 0 ? <FormAlert message={errors.join(' ')} /> : null}

      <Panel flush>
        {loading ? (
          <div className="p-5">
            <SkeletonText lines={8} />
          </div>
        ) : error ? (
          <ErrorState
            error={error}
            title="Список групи не завантажено"
            onRetry={() => {
              void roster.refetch();
              void assignments.refetch();
            }}
          />
        ) : students.length === 0 ? (
          <EmptyState
            size="sm"
            title={`На ${validFrom ? formatNumericDate(validFrom) : 'цю дату'} у ${group.code} нікого немає.`}
            description="Додайте студентів або вставте список групи з таблиці."
          />
        ) : stacked ? (
          <ul aria-label={`Підгрупи студентів ${group.code}`} className="flex flex-col divide-y divide-separator">
            {students.map(({ student }) => {
              const value = valueOf(student.id);
              const changed = draft.has(student.id);
              const was = current(student.id);
              const selected = value === null ? (disciplineId === null ? NONE : '') : String(value);
              return (
                <li key={student.id} className={changed ? 'flex flex-col gap-2 bg-change-subtle px-4 py-3' : 'flex flex-col gap-2 px-4 py-3'}>
                  <span className="flex flex-col">
                    <span className="text-ui text-primary">{student.fullName}</span>
                    {changed ? <span className="text-caption text-secondary">було: {was === null ? 'без поділу' : `${was} підгрупа`}</span> : null}
                  </span>
                  <SegmentedControl<string>
                    aria-label={`Підгрупа: ${student.shortName}`}
                    stretch
                    value={selected}
                    onValueChange={(next) => setDraft((d) => withChoice(d, student.id, next === NONE ? null : Number(next), was))}
                    options={options}
                  />
                </li>
              );
            })}
          </ul>
        ) : (
          <table className="w-full border-collapse text-ui">
            <caption className="sr-only">Підгрупи студентів {group.code}</caption>
            <thead>
              <tr className="border-b border-separator text-start text-caption text-muted">
                <th scope="col" className="w-10 py-2 ps-5 text-end font-[650]">
                  №
                </th>
                <th scope="col" className="py-2 ps-4 text-start font-[650]">
                  Студент
                </th>
                <th scope="col" className="py-2 pe-5 text-start font-[650]">
                  Підгрупа
                </th>
              </tr>
            </thead>
            <tbody>
              {students.map(({ student }, index) => {
                const value = valueOf(student.id);
                const changed = draft.has(student.id);
                const was = current(student.id);
                return (
                  <tr key={student.id} className={changed ? 'border-b border-separator bg-change-subtle' : 'border-b border-separator last:border-b-0'}>
                    <td className="py-1.5 ps-5 text-end text-muted figures">{index + 1}</td>
                    <th scope="row" className="py-1.5 ps-4 text-start font-normal">
                      <span className="flex flex-col">
                        <span>{student.fullName}</span>
                        {changed ? <span className="text-caption text-secondary">було: {was === null ? 'без поділу' : `${was} підгрупа`}</span> : null}
                      </span>
                    </th>
                    <td className="py-1 pe-5">
                      <RadioGroup<string>
                        aria-label={`Підгрупа: ${student.shortName}`}
                        orientation="horizontal"
                        value={value === null ? (disciplineId === null ? NONE : null) : String(value)}
                        onValueChange={(next) => setDraft((d) => withChoice(d, student.id, next === NONE ? null : Number(next), was))}
                        options={options}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Panel>

      <div className="sticky bottom-3 flex flex-wrap items-center justify-between gap-3" aria-live="polite">
        <p className="text-ui text-secondary">
          {counts.map(({ n, count }) => `${n} підгрупа: ${count}`).join(' · ')}
          {draft.size > 0 ? <span className="font-semibold text-primary"> · змінено {countLabel(draft.size, STUDENT_FORMS)}</span> : null}
        </p>
        <span className="flex w-full gap-2 sm:w-auto [&>*]:flex-1 sm:[&>*]:flex-none">
          <Button
            variant="ghost"
            iconStart={<Undo2 aria-hidden="true" className="size-4" />}
            disabled={draft.size === 0 || assign.isPending}
            onClick={() => {
              setDraft(new Map());
              setErrors([]);
            }}
          >
            Скинути
          </Button>
          <Button
            variant="primary"
            iconStart={<Save aria-hidden="true" className="size-4" />}
            disabled={draft.size === 0}
            loading={assign.isPending}
            loadingLabel="Зберігаємо"
            onClick={() => void save()}
          >
            Зберегти підгрупи
          </Button>
        </span>
      </div>
    </div>
  );
}
