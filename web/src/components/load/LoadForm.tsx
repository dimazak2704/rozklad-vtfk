import { zodResolver } from '@hookform/resolvers/zod';
import { useId, useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { Link } from 'react-router';
import { z } from 'zod';
import type { CalendarSemester } from '@/api/calendar';
import { useGroupTheory } from '@/api/accounting';
import { useCatalogOptions } from '@/api/catalog';
import { useDeleteLoadItem, useSaveLoadItem, type LoadItem, type LoadItemRequest } from '@/api/load';
import { qk } from '@/api/queryKeys';
import type { ControlForm, LessonKind, RoomType } from '@/api/types';
import { theoryWeeksLabel } from '@/components/accounting/theory';
import { applyServerErrors, blankToNull } from '@/components/catalog/forms';
import { FormAlert, FormDialog } from '@/components/catalog/FormParts';
import { ROOM_TYPE_OPTIONS } from '@/components/catalog/labels';
import { Checkbox, Combobox, Field, NumberInput, Select, Textarea } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatTeacherName } from '@/lib/teacher-name';
import { skipUnchanged, trackSavedRecord } from '@/lib/undo/records';
import { hiddenErrorMessage, TEACHER_ERROR_ALIASES } from './form-errors';
import { loadRequest } from './request';
import { CONTROL_FORM_LABEL, LESSON_KIND_OPTIONS } from './labels';
import { DEFAULT_HOURS_PER_PAIR, formatHours, loadPattern, patternDescription } from './pattern';

const loadSchema = z
  .object({
    groupId: z.string({ error: 'Оберіть групу' }).min(1, 'Оберіть групу'),
    disciplineId: z.string({ error: 'Оберіть дисципліну' }).min(1, 'Оберіть дисципліну'),
    lessonKind: z.enum(['LECTURE', 'PRACTICE', 'LAB', 'SEMINAR', 'MIXED']),
    hoursPerWeek: z
      .number({ error: 'Вкажіть години на тиждень' })
      .gt(0, 'Більше 0')
      .max(40, 'Не більше 40 годин на тиждень')
      .refine((value) => Math.round(value * 10) === value * 10, 'Один знак після коми, наприклад 1,5'),
    plannedHours: z.number().int('Ціле число').min(0, 'Не менше 0').max(2000, 'Не більше 2000').nullable(),
    splitSubgroups: z.boolean(),
    /** підгрупа → викладач (0 — уся група); незаповнене поле — undefined, очищене — null */
    teachers: z.record(z.string(), z.string().nullish()),
    requiredRoomType: z.string().nullable(),
    preferredRoomId: z.string().nullable(),
    controlForm: z.enum(['EXAM', 'CREDIT', 'NONE']),
    note: z.string().trim().max(1000, 'Не довше за 1000 символів'),
  })
  .superRefine((value, ctx) => {
    if (value.splitSubgroups && Object.values(value.teachers).every((teacher) => !teacher)) {
      ctx.addIssue({ code: 'custom', path: ['teachers'], message: 'Вкажіть викладача хоча б для однієї підгрупи' });
    }
  });

type LoadValues = z.infer<typeof loadSchema>;
const FIELDS = [
  'groupId',
  'disciplineId',
  'lessonKind',
  'hoursPerWeek',
  'plannedHours',
  'splitSubgroups',
  'teachers',
  'requiredRoomType',
  'preferredRoomId',
  'controlForm',
  'note',
] as const;
const ANY = 'any';
interface LoadFormDialogProps {
  semester: CalendarSemester;
  item: LoadItem | null;
  /** Група, вибрана у фільтрі сторінки, — для нового запису. */
  defaultGroupId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Запис навантаження: група × дисципліна, години на тиждень з наочним шаблоном «1 + ½», викладачі за підгрупами. */
export function LoadFormDialog({ semester, item, defaultGroupId, open, onOpenChange }: LoadFormDialogProps) {
  const formId = useId();
  const save = useSaveLoadItem();
  const remove = useDeleteLoadItem();
  const groups = useCatalogOptions('groups', { active: true });
  const disciplines = useCatalogOptions('disciplines', { active: true });
  const teachers = useCatalogOptions('teachers', { active: true });
  const rooms = useCatalogOptions('rooms', { active: true });
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<LoadValues>({
    resolver: zodResolver(loadSchema),
    defaultValues: {
      groupId: item?.group.id ?? defaultGroupId ?? '',
      disciplineId: item?.discipline.id ?? '',
      lessonKind: item?.lessonKind ?? 'MIXED',
      hoursPerWeek: item?.hoursPerWeek ?? 2,
      // автоматичний план — порожнє поле: система рахує його сама й перераховує, коли змінюється календар
      plannedHours: item && item.planSource !== 'AUTO' ? item.plannedHours : null,
      splitSubgroups: item?.splitSubgroups ?? false,
      teachers: Object.fromEntries((item?.teachers ?? []).map((t) => [String(t.subgroup), t.teacher.id])),
      requiredRoomType: item?.requiredRoomType ?? null,
      preferredRoomId: item?.preferredRoom?.id ?? null,
      controlForm: item?.controlForm ?? 'NONE',
      note: item?.note ?? '',
    },
  });
  const { errors, isDirty } = form.formState;
  const [groupId, hoursPerWeek, split, plannedHours] = useWatch({
    control: form.control,
    name: ['groupId', 'hoursPerWeek', 'splitSubgroups', 'plannedHours'],
  });
  const group = groups.items?.find((g) => g.id === groupId);
  const catalogSubgroups = (group?.subgroups ?? []).map((s) => s.number);
  // запис уже поділено (імпорт розкладу), а в довіднику група без підгруп: підгрупи — з самого запису, щоб його
  // викладачі були видні й не зникли при збереженні
  const itemSubgroups = [...new Set((item?.teachers ?? []).map((t) => t.subgroup).filter((n) => n > 0))].sort((a, b) => a - b);
  const subgroupNumbers = catalogSubgroups.length > 0 ? catalogSubgroups : split && item?.group.id === groupId ? itemSubgroups : [];
  // підгруп, на які поділено запис, у довіднику немає — сервер такий запис не прийме
  const missingSubgroups = split && group ? subgroupNumbers.filter((n) => !catalogSubgroups.includes(n)) : [];
  const missingMessage =
    missingSubgroups.length > 0 && group
      ? `У довіднику група ${group.code} не поділена на ${catalogSubgroups.length === 0 ? 'підгрупи' : `підгрупу ${missingSubgroups.join(', ')}`}, тому запис за підгрупами не збережеться.`
      : null;
  const pattern = loadPattern(hoursPerWeek ?? 0);
  // помилка всього словника «підгрупа → викладач» (не окремої підгрупи)
  const teachersError = typeof errors.teachers?.message === 'string' ? errors.teachers.message : undefined;
  // помилка поділу (з довідника чи від сервера) — під прапорцем, разом із виходом: додати підгрупи або зняти поділ
  const splitProblem = errors.splitSubgroups?.message ?? missingMessage;
  const theory = useGroupTheory(groupId ? semester.id : null, groupId || null).data?.find((t) => t.group.id === groupId);
  const plannedHint = autoPlanHint({
    empty: plannedHours == null,
    hasGroup: Boolean(groupId),
    hoursPerWeek,
    theory,
    current: item?.planSource === 'AUTO' && item.hoursPerWeek === hoursPerWeek ? item.plannedHours : null,
  });

  /**
   * Навантаження — у журнал дій: додане скасовує видалення (повтор додає знову), змінене — попередні
   * значення з версією після правки (якщо хтось змінив запис після вас, сервер відповість 409).
   */
  const journalLoad = (before: LoadItem | null, after: LoadItemRequest, saved: LoadItem) => {
    const what = `${saved.group.code} · ${saved.discipline.shortName}`;
    trackSavedRecord<LoadItemRequest>({
      kind: 'load',
      label: before ? `Змінено навантаження ${what}` : `Додано навантаження ${what}`,
      invalidate: [qk.admin.load()],
      before: before ? loadRequest(before) : null,
      after,
      saved,
      create: (body) => save.mutateAsync({ body }),
      update: (id, body) => save.mutateAsync({ id, body }),
      remove: (id) => remove.mutateAsync(id),
    });
  };

  const submit = form.handleSubmit(async (values) => {
    setFormError(null);
    if (values.splitSubgroups && missingMessage) {
      form.setError('splitSubgroups', { type: 'catalog', message: missingMessage }, { shouldFocus: true });
      return;
    }
    const assigned = Object.entries(values.teachers)
      .filter(([subgroup, teacher]) => teacher && (values.splitSubgroups ? subgroup !== '0' && subgroupNumbers.includes(Number(subgroup)) : subgroup === '0'))
      .map(([subgroup, teacher]) => ({ subgroup: Number(subgroup), teacherId: teacher as string }));
    try {
      const body: LoadItemRequest = {
        semesterId: semester.id,
        groupId: values.groupId,
        disciplineId: values.disciplineId,
        lessonKind: values.lessonKind,
        hoursPerWeek: values.hoursPerWeek,
        plannedHours: values.plannedHours,
        splitSubgroups: values.splitSubgroups,
        teachers: assigned,
        requiredRoomType: values.requiredRoomType as RoomType | null,
        preferredRoomId: values.preferredRoomId,
        controlForm: values.controlForm,
        // потік форма не редагує, але й не губить: без поля сервер відвʼязав би запис від потоку
        streamId: item?.streamId ?? null,
        note: blankToNull(values.note),
        version: item?.version,
      };
      if (skipUnchanged(item ? loadRequest(item) : null, body, () => onOpenChange(false))) return;
      const saved = await save.mutateAsync({ id: item?.id, body });
      journalLoad(item, body, saved);
      onOpenChange(false);
    } catch (error) {
      setFormError(applyServerErrors(error, form.setError, FIELDS, TEACHER_ERROR_ALIASES));
    }
  }, (invalid) => setFormError(hiddenErrorMessage(invalid)));

  // «Стахова О. А.», як у таблиці навантаження; шукати можна й за короткою формою коледжу
  const teacherOptions = (teachers.items ?? []).map((t) => ({ value: t.id, label: formatTeacherName(t, 'grid'), keywords: [t.displayName, t.shortName] }));
  const teacherField = (subgroup: number, label: string) => (
    <Controller
      key={subgroup}
      control={form.control}
      name={`teachers.${subgroup}`}
      render={({ field }) => (
        <Field label={label}>
          <Combobox
            value={field.value ?? null}
            onValueChange={field.onChange}
            options={teacherOptions}
            placeholder="Оберіть викладача"
            searchPlaceholder="Прізвище"
            loading={teachers.isPending}
            clearable
          />
        </Field>
      )}
    />
  );

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={item ? `${item.group.code} · ${item.discipline.shortName}` : 'Нове навантаження'}
      description={semester.name}
      formId={formId}
      submitLabel={item ? 'Зберегти' : 'Додати навантаження'}
      pending={save.isPending}
      dirty={isDirty}
      // форма — 640 px і одна-дві колонки (DESIGN §11.5): поля читаються згори вниз, без дірок праворуч
      size="md"
    >
      <form id={formId} noValidate onSubmit={(event) => void submit(event)} className="flex flex-col gap-4">
        <FormAlert message={formError} />
        <div className="grid gap-4 sm:grid-cols-[10rem_minmax(0,1fr)]">
          <Field label="Група" required error={errors.groupId?.message} hint={item ? 'Не змінюється' : undefined}>
            <Controller
              control={form.control}
              name="groupId"
              render={({ field }) => (
                <Combobox
                  value={field.value || null}
                  onValueChange={(value) => field.onChange(value ?? '')}
                  options={(groups.items ?? []).map((g) => ({ value: g.id, label: g.code, description: `${g.course} курс` }))}
                  placeholder="Оберіть групу"
                  searchPlaceholder="Код групи"
                  loading={groups.isPending}
                  disabled={Boolean(item)}
                />
              )}
            />
          </Field>
          <Field label="Дисципліна" required error={errors.disciplineId?.message}>
            <Controller
              control={form.control}
              name="disciplineId"
              render={({ field }) => (
                <Combobox
                  value={field.value || null}
                  onValueChange={(value) => field.onChange(value ?? '')}
                  options={(disciplines.items ?? []).map((d) => ({ value: d.id, label: d.shortName, description: d.name, keywords: [d.name] }))}
                  placeholder="Оберіть дисципліну"
                  searchPlaceholder="Скорочення або назва"
                  loading={disciplines.isPending}
                />
              )}
            />
          </Field>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Годин на тиждень" required error={errors.hoursPerWeek?.message}>
            <Controller
              control={form.control}
              name="hoursPerWeek"
              render={({ field }) => (
                // порожнє поле — null: «Вкажіть години на тиждень», а не «Більше 0»
                <NumberInput value={field.value} onValueChange={(value) => field.onChange(value ?? null)} min={0} max={40} step={0.5} precision={1} />
              )}
            />
          </Field>
          <Field
            label="За семестр, год"
            error={errors.plannedHours?.message}
            hint={plannedHint}
          >
            <Controller
              control={form.control}
              name="plannedHours"
              render={({ field }) => <NumberInput value={field.value} onValueChange={field.onChange} min={0} max={2000} />}
            />
          </Field>
          {/* як години лягають у тиждень — одним реченням під полями, без схеми з квадратиків */}
          {/* до вибору групи казати, скільки пар буде в її розкладі, ще рано */}
          {groupId ? (
            <p className="text-caption text-secondary sm:col-span-2" aria-live="polite" title={`Розраховано для ${DEFAULT_HOURS_PER_PAIR} академічних годин на пару`}>
              {pattern.whole + pattern.half > 0 ? `У розкладі: ${patternDescription(pattern).toLocaleLowerCase('uk')}` : 'Пар у розкладі не буде.'}
            </p>
          ) : null}
        </div>

        <div className="flex flex-col gap-3">
          <Controller
            control={form.control}
            name="splitSubgroups"
            render={({ field }) => (
              <Checkbox
                id={`${formId}-split`}
                ref={field.ref}
                checked={field.value}
                onCheckedChange={(checked) => {
                  field.onChange(checked === true);
                  form.clearErrors('splitSubgroups');
                }}
                // поділ, якого довідник не знає, можна зняти; поставити — лише коли підгрупи є
                disabled={catalogSubgroups.length === 0 && !field.value}
                label="Ділити групу на підгрупи"
                description={
                  catalogSubgroups.length === 0 && !field.value
                    ? group
                      ? `Група ${group.code} не поділена — підгрупи додають у довіднику груп.`
                      : 'Спершу оберіть групу.'
                    : 'Кожна підгрупа має своїх викладачів і свої пари.'
                }
                aria-describedby={
                  [`${formId}-split-description`, splitProblem ? `${formId}-split-problem` : null].filter(Boolean).join(' ') || undefined
                }
                aria-invalid={errors.splitSubgroups ? true : undefined}
              />
            )}
          />
          {splitProblem && group ? (
            <p id={`${formId}-split-problem`} className={cn('-mt-2 ps-[1.875rem] text-caption', errors.splitSubgroups ? 'font-medium text-danger' : 'text-secondary')}>
              {splitProblem}{' '}
              {missingSubgroups.length > 0 ? (
                <>
                  <Link
                    to={`/admin/catalog/groups?q=${encodeURIComponent(group.code)}`}
                    target="_blank"
                    className="rounded-tag font-[650] text-accent underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                  >
                    Додайте {missingSubgroups.length === 1 ? 'підгрупу' : 'підгрупи'} {missingSubgroups.join(' і ')} в довіднику груп
                    <span className="sr-only"> (відкриється в новій вкладці)</span>
                  </Link>{' '}
                  або зніміть поділ.
                </>
              ) : null}
            </p>
          ) : null}
          <div className={split && subgroupNumbers.length > 0 ? 'grid gap-4 sm:grid-cols-2' : 'grid gap-4'}>
            {split && subgroupNumbers.length > 0
              ? subgroupNumbers.map((number) => teacherField(number, `Викладач ${number} підгрупи`))
              : teacherField(0, 'Викладач')}
          </div>
          {teachersError ? <p className="text-caption font-medium text-danger">{teachersError}</p> : null}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Вид занять" error={errors.lessonKind?.message}>
            <Controller
              control={form.control}
              name="lessonKind"
              render={({ field }) => <Select<LessonKind> value={field.value} onValueChange={field.onChange} options={LESSON_KIND_OPTIONS} />}
            />
          </Field>
          <Field label="Форма контролю">
            <Controller
              control={form.control}
              name="controlForm"
              render={({ field }) => (
                <Select<ControlForm>
                  value={field.value}
                  onValueChange={field.onChange}
                  options={(['EXAM', 'CREDIT', 'NONE'] as const).map((value) => ({ value, label: CONTROL_FORM_LABEL[value] }))}
                />
              )}
            />
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Потрібен тип аудиторії" hint="Генератор не поставить пару в інший тип">
            <Controller
              control={form.control}
              name="requiredRoomType"
              render={({ field }) => (
                <Select<string>
                  value={field.value ?? ANY}
                  onValueChange={(value) => field.onChange(value === ANY ? null : value)}
                  options={[{ value: ANY, label: 'Будь-який' }, ...ROOM_TYPE_OPTIONS]}
                />
              )}
            />
          </Field>
          <Field label="Бажана аудиторія">
            <Controller
              control={form.control}
              name="preferredRoomId"
              render={({ field }) => (
                <Combobox
                  value={field.value}
                  onValueChange={field.onChange}
                  options={(rooms.items ?? []).map((r) => ({ value: r.id, label: r.name }))}
                  placeholder="Не важливо"
                  searchPlaceholder="Номер"
                  loading={rooms.isPending}
                  clearable
                />
              )}
            />
          </Field>
        </div>
        <Field label="Примітка" error={errors.note?.message}>
          <Textarea {...form.register('note')} rows={2} placeholder="Звідки години: програма, план, домовленість" />
        </Field>
      </form>
    </FormDialog>
  );
}

/**
 * Підказка до «За семестр»: порожнє поле — план рахує система (години на тиждень лише за тижні теорії групи) і
 * перераховує його, коли змінюється календар; число — план задано, система його не чіпає.
 */
function autoPlanHint({
  empty,
  hasGroup,
  hoursPerWeek,
  theory,
  current,
}: {
  empty: boolean;
  hasGroup: boolean;
  hoursPerWeek: number | null | undefined;
  theory: Parameters<typeof theoryWeeksLabel>[0] | undefined;
  current: number | null;
}): string {
  if (!empty) return 'Задане число система не змінює. Очистіть поле, щоб план рахувався за тижнями теорії групи.';
  // тижні теорії — у кожної групи свої: без групи рахувати нема з чого
  if (!hasGroup) return 'Оберіть групу, щоб порахувати години за семестр.';
  const weeks = theory ? ` за ${theoryWeeksLabel(theory)}` : ' за тижні теорії групи';
  const now = current !== null ? `: зараз ${current} год` : '';
  // без годин на тиждень рахувати нічого: «0 год на тиждень» лише плутає
  if (!hoursPerWeek) return `Порожньо — рахує система з годин на тиждень${weeks}.`;
  return `Порожньо — рахує система: ${formatHours(hoursPerWeek)} год на тиждень${weeks}${now}.`;
}
