import { zodResolver } from '@hookform/resolvers/zod';
import { useId, useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { Link } from 'react-router';
import { z } from 'zod';
import { useCatalogOptions, useSaveCatalogItem, type CatalogTeacher, type TeacherRequest } from '@/api/catalog';
import { Checkbox, Field, Input, RadioGroup, Select } from '@/components/ui';
import { AliasEditor } from './AliasEditor';
import { CompetenceEditor } from './CompetenceEditor';
import { applyServerErrors, blankToNull } from './forms';
import { FormAlert, FormDialog } from './FormParts';
import { EMPLOYMENT_OPTIONS } from './labels';
import { useCurrentUser } from '@/auth/useCurrentUser';
import { formatTeacherName } from '@/lib/teacher-name';
import { sameFullName, shortNameOf } from './names';
import { displayNameFollow, followName, shortNameFollow, surnameMismatch, type NameFollow, type TeacherNameParts } from './TeacherForm.names';
import { useAddDraft } from './useAddDraft';
import { useCatalogJournal } from './useCatalogJournal';
import { useFormError } from './useFormError';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const optionalName = z.string().trim().max(100, 'Не довше за 100 символів');

const teacherSchema = z.object({
  lastName: z.string().trim().min(1, 'Вкажіть прізвище').max(100, 'Не довше за 100 символів'),
  firstName: optionalName,
  middleName: optionalName,
  shortName: optionalName,
  displayName: optionalName,
  cycleCommissionId: z.string().nullable(),
  employment: z.enum(['STAFF', 'PART_TIME']),
  email: z
    .string()
    .trim()
    .max(254, 'Не довше за 254 символи')
    .refine((value) => value === '' || EMAIL_RE.test(value), 'Некоректна адреса електронної пошти'),
  needsReview: z.boolean(),
  active: z.boolean(),
});

type TeacherValues = z.infer<typeof teacherSchema>;

const FIELDS = [
  'lastName',
  'firstName',
  'middleName',
  'shortName',
  'displayName',
  'cycleCommissionId',
  'employment',
  'email',
  'needsReview',
  'active',
] as const;

const NONE = 'none';

/** Поля, що йдуть за ПІБ, поки їх не змінили вручну. */
const FOLLOWED = ['shortName', 'displayName'] as const;
type FollowedField = (typeof FOLLOWED)[number];

interface NameSync {
  /** Як поле йде за ПІБ (`null` — змінене вручну чи написане інакше). */
  follow: Record<FollowedField, NameFollow>;
  /** ПІБ, з якого складено поточні значення полів. */
  parts: TeacherNameParts;
  /** Поле вже оновлено за ПІБ — підказка про це. */
  followed: Record<FollowedField, boolean>;
}

interface TeacherFormDialogProps {
  teacher: CatalogTeacher | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * Викладач: імʼя повністю (для документів), коротке «Кренцін М.Д.» (як у розкладі), публічне
 * «Кренцін» (на сайті), циклова комісія, псевдоніми з таблиць і дисципліни для ранжування замін.
 */
export function TeacherFormDialog({ teacher, open, onOpenChange }: TeacherFormDialogProps) {
  const formId = useId();
  const save = useSaveCatalogItem('teachers');
  const journal = useCatalogJournal('teachers');
  const commissions = useCatalogOptions('cycle-commissions');
  const teachers = useCatalogOptions('teachers');
  // «Доступи» змінює лише адміністратор: диспетчерові радимо звернутися до нього
  const { canManageSystem } = useCurrentUser();
  const [defaults] = useState<TeacherValues>(() => ({
    lastName: teacher?.lastName ?? '',
    firstName: teacher?.firstName ?? '',
    middleName: teacher?.middleName ?? '',
    shortName: teacher?.shortName ?? '',
    displayName: teacher?.displayName ?? '',
    cycleCommissionId: teacher?.cycleCommission?.id ?? null,
    employment: teacher?.employment ?? 'STAFF',
    email: teacher?.email ?? '',
    needsReview: teacher?.needsReview ?? false,
    active: teacher?.active ?? true,
  }));
  const form = useForm<TeacherValues>({ resolver: zodResolver(teacherSchema), defaultValues: defaults });
  const [formError, setFormError] = useFormError(form);
  const { errors, isDirty, isSubmitting } = form.formState;
  const draft = useAddDraft();
  const [lastName, firstName, middleName] = useWatch({ control: form.control, name: ['lastName', 'firstName', 'middleName'] });
  const suggestedShort = shortNameOf(lastName.trim(), blankToNull(firstName), blankToNull(middleName));
  const shortName = useWatch({ control: form.control, name: 'shortName' });
  // той самий викладач двічі розділив би свої пари й години; тезки бувають, тож лише підказуємо
  const twin = teachers.items?.find((t) => t.id !== teacher?.id && sameFullName(t, { lastName, firstName, middleName }));

  // «Як у розкладі» і «Публічне імʼя» йдуть за ПІБ, поки адмін не змінив їх сам: інакше нове прізвище
  // збереглося б, а розклад і розпорядження показували б старе.
  const [names, setNames] = useState<NameSync>(() => ({
    follow: {
      shortName: teacher ? shortNameFollow(defaults.shortName, defaults) : null,
      displayName: teacher ? displayNameFollow(defaults.displayName, defaults.lastName) : null,
    },
    parts: defaults,
    followed: { shortName: false, displayName: false },
  }));
  const { followed } = names;
  const syncNames = () => {
    const [nextLast, nextFirst, nextMiddle] = form.getValues(['lastName', 'firstName', 'middleName']);
    const next: TeacherNameParts = { lastName: nextLast, firstName: nextFirst, middleName: nextMiddle };
    if (!next.lastName.trim()) return; // прізвище саме стерли — чекаємо нового, щоб замінити старе
    const nowFollowed = { ...names.followed };
    for (const name of FOLLOWED) {
      const current = form.getValues(name);
      const updated = followName(current, names.follow[name], names.parts, next);
      if (updated !== current) {
        form.setValue(name, updated, { shouldDirty: true });
        nowFollowed[name] = true;
      }
    }
    setNames({ ...names, parts: next, followed: nowFollowed });
  };
  const stopFollowing = (name: FollowedField) => () =>
    setNames((was) => ({ ...was, follow: { ...was.follow, [name]: null }, followed: { ...was.followed, [name]: false } }));
  const shortHint = followed.shortName
    ? 'Оновлено разом з ПІБ — можна виправити'
    : surnameMismatch(shortName, lastName)
      ? 'Прізвище тут інше, ніж вище. Так буде в розкладі.'
      : !shortName.trim()
        ? suggestedShort
          ? `Порожньо — буде «${suggestedShort}»`
          : 'Прізвище та ініціали: «Кренцін М.Д.»'
        : // поле заповнене: «Порожньо — буде …» під «Кренцін» читалося як помилка; кажемо, що з ПІБ вийшло б інакше
          suggestedShort && suggestedShort.replace(/\s/g, '') !== shortName.replace(/\s/g, '')
          ? `Так у таблицях розкладу. З ПІБ вийшло б «${suggestedShort}»`
          : 'Так у таблицях розкладу';

  const toBody = (values: TeacherValues): TeacherRequest => ({
      lastName: values.lastName.trim(),
      firstName: blankToNull(values.firstName),
      middleName: blankToNull(values.middleName),
      shortName: blankToNull(values.shortName),
      displayName: blankToNull(values.displayName),
      cycleCommissionId: values.cycleCommissionId,
      employment: values.employment,
      email: blankToNull(values.email),
      needsReview: values.needsReview,
      active: values.active,
      version: teacher?.version,
    });

  const submit = form.handleSubmit(async (values) => {
    setFormError(null);
    const added = await draft.commit();
    if (added === 'invalid') return;
    // решта форми без змін: додане вже збережено, «Змін немає» було б неправдою
    if (added === 'saved' && !isDirty) {
      onOpenChange(false);
      return;
    }
    try {
      const body = toBody(values);
      const before = teacher ? toBody(defaults) : null;
      if (journal.skipUnchanged(before, body, () => onOpenChange(false))) return;
      const saved = await save.mutateAsync({ id: teacher?.id, body });
      journal.saved({
        before,
        after: body,
        saved,
        label: teacher ? `Змінено дані викладача ${saved.shortName}` : `Додано викладача ${saved.shortName}`,
      });
      onOpenChange(false);
    } catch (error) {
      setFormError(applyServerErrors(error, form.setError, FIELDS));
    }
  });

  const commissionOptions = [
    { value: NONE, label: 'Не вказано' },
    ...(commissions.items ?? []).map((c) => ({ value: c.id, label: c.name })),
  ];

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={teacher ? formatTeacherName(teacher, 'full') : 'Новий викладач'}
      description={
        teacher
          ? teacher.linked
            ? 'Має обліковий запис: бачить свій розклад і підтверджує заміни.'
            : !canManageSystem
              ? 'Облікового запису ще немає: попросіть адміністратора надати доступ.'
              : 'Облікового запису ще немає: надайте доступ у «Доступах», і там зʼявиться посилання, за яким викладач задасть пароль.'
          : 'Достатньо прізвища: коротке ім’я складемо з ініціалів.'
      }
      formId={formId}
      submitLabel={teacher ? 'Зберегти' : 'Додати викладача'}
      pending={isSubmitting}
      dirty={isDirty || draft.hasDraft}
      size="lg"
    >
      <form id={formId} noValidate onSubmit={(event) => void submit(event)} className="flex flex-col gap-4">
        <FormAlert message={formError} />
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Прізвище" required error={errors.lastName?.message}>
            <Input {...form.register('lastName', { onChange: syncNames })} autoComplete="off" autoFocus={!teacher} />
          </Field>
          <Field label="Імʼя" error={errors.firstName?.message}>
            <Input {...form.register('firstName', { onChange: syncNames })} autoComplete="off" />
          </Field>
          <Field label="По батькові" error={errors.middleName?.message}>
            <Input {...form.register('middleName', { onChange: syncNames })} autoComplete="off" />
          </Field>
        </div>
        <p aria-live="polite" className="-mt-2 text-caption font-medium text-change empty:hidden">
          {twin
            ? `Такий викладач уже є: у розкладі «${twin.shortName}». Якщо це та сама людина, ${teacher ? 'лишіть один запис' : 'додайте псевдонім у його картці'}.`
            : null}
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Як у розкладі"
            error={errors.shortName?.message}
            hint={shortHint}
          >
            <Input {...form.register('shortName', { onChange: stopFollowing('shortName') })} placeholder={suggestedShort || 'Кренцін М.Д.'} autoComplete="off" />
          </Field>
          <Field
            label="Публічне імʼя"
            error={errors.displayName?.message}
            hint={followed.displayName ? 'Оновлено разом з прізвищем — можна виправити' : 'Його бачать студенти на сайті й друкують у розпорядженнях; порожньо — прізвище'}
          >
            <Input {...form.register('displayName', { onChange: stopFollowing('displayName') })} placeholder={lastName.trim() || 'Кренцін'} autoComplete="off" />
          </Field>
          <Field
            label="Циклова комісія"
            error={errors.cycleCommissionId?.message}
            hint={
              commissions.items && commissions.items.length === 0 ? (
                <>
                  Комісій ще немає — додайте їх у{' '}
                  <Link to="/admin/catalog/structure?tab=commissions" className="font-semibold text-accent underline-offset-2 hover-fine:underline">
                    «Структурі коледжу»
                  </Link>
                  .
                </>
              ) : undefined
            }
          >
            <Controller
              control={form.control}
              name="cycleCommissionId"
              render={({ field }) => (
                <Select
                  value={field.value ?? NONE}
                  onValueChange={(value) => field.onChange(value === NONE ? null : value)}
                  options={commissionOptions}
                  disabled={commissionOptions.length === 1}
                />
              )}
            />
          </Field>
          <Field label="Електронна пошта" error={errors.email?.message} hint={canManageSystem ? 'Підставиться, коли надаватимете доступ у «Доступах»' : 'Підставиться, коли адміністратор надаватиме доступ'}>
            <Input {...form.register('email')} type="email" inputMode="email" autoComplete="off" spellCheck={false} />
          </Field>
        </div>
        <Controller
          control={form.control}
          name="employment"
          render={({ field }) => (
            <RadioGroup legend="Зайнятість" orientation="horizontal" value={field.value} onValueChange={field.onChange} options={EMPLOYMENT_OPTIONS} />
          )}
        />
        <div className="flex flex-col gap-3 sm:flex-row sm:gap-8">
          <Controller
            control={form.control}
            name="needsReview"
            render={({ field }) => (
              <Checkbox
                checked={field.value}
                onCheckedChange={(checked) => field.onChange(checked === true)}
                label="Дані треба перевірити"
                description="Ставить імпорт, коли імені чи ініціалів немає в документах."
              />
            )}
          />
          <Controller
            control={form.control}
            name="active"
            render={({ field }) => (
              <Checkbox
                checked={field.value}
                onCheckedChange={(checked) => field.onChange(checked === true)}
                label="Працює в коледжі"
                description="Неактивного не пропонують у замінах і навантаженні."
              />
            )}
          />
        </div>
      </form>
      {teacher ? (
        <div className="mt-4 flex flex-col gap-4">
          <AliasEditor {...draft.editorProps} owner="teachers" ownerId={teacher.id} ownerLabel={teacher.shortName} example="Хорченко О." />
          <CompetenceEditor teacherId={teacher.id} teacherLabel={teacher.shortName} />
        </div>
      ) : null}
    </FormDialog>
  );
}
