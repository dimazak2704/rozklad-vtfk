import { zodResolver } from '@hookform/resolvers/zod';
import { useId } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { z } from 'zod';
import { useUpdateAccess, type AccessDto, type AccessRole } from '@/api/access';
import { isApiError } from '@/api/errors';
import { useFormError } from '@/components/catalog/useFormError';
import { Checkbox, Combobox, Field, Input, notify } from '@/components/ui';
import { noTeacherText, serverError, useTeacherChoices } from './access-form';
import { AccessDialog, AccessFormAlert } from './AccessFormParts';
import { ROLE_HINT, ROLE_LABEL } from './labels';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Адресу можна вказати чи змінити, але не стерти (core: 400 `errors[email]`). */
function schemaFor(hadEmail: boolean) {
  return z
    .object({
      admin: z.boolean(),
      dispatcher: z.boolean(),
      teacher: z.boolean(),
      teacherId: z.string().nullable(),
      displayName: z.string().trim().min(1, 'Вкажіть ім’я').max(200, 'Не довше за 200 символів'),
      email: z.string().trim().max(254, 'Не довше за 254 символи'),
    })
    .superRefine((values, ctx) => {
      if (!values.admin && !values.dispatcher && !values.teacher) ctx.addIssue({ code: 'custom', path: ['teacher'], message: 'Виберіть хоча б одну роль' });
      if (values.teacher && !values.teacherId) ctx.addIssue({ code: 'custom', path: ['teacherId'], message: 'Виберіть викладача' });
      if (!values.email && hadEmail) ctx.addIssue({ code: 'custom', path: ['email'], message: 'Адресу можна змінити, але не стерти' });
      else if (values.email && !EMAIL_RE.test(values.email)) ctx.addIssue({ code: 'custom', path: ['email'], message: 'Перевірте адресу e-mail' });
    });
}

type Values = z.infer<ReturnType<typeof schemaFor>>;
const FIELDS = ['roles', 'teacherId', 'displayName', 'email'] as const;
/** Відмови сервера про адресу — під полем, а не загальним текстом над кнопками. */
const EMAIL_CONFLICTS: ReadonlySet<string> = new Set(['EMAIL_TAKEN', 'EMAIL_FROM_GOOGLE']);

interface EditAccessDialogProps {
  access: AccessDto;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * «Змінити доступ»: ролі (кілька разом, як-от диспетчер, що ще й викладає), викладач з довідника (для ролі «Викладач»), ім'я, яке бачать у списку, і e-mail, на який
 * ідуть листи. Адресу, яку підтвердив Google, тут не змінити: спершу відвʼязати Google.
 */
export function EditAccessDialog({ access, open, onOpenChange }: EditAccessDialogProps) {
  const formId = useId();
  const update = useUpdateAccess();
  const teachers = useTeacherChoices(access.teacher);
  const emailFromGoogle = access.google.linked && Boolean(access.email);
  const form = useForm<Values>({
    resolver: zodResolver(schemaFor(Boolean(access.email))),
    defaultValues: {
      admin: access.roles.includes('ADMIN'),
      dispatcher: access.roles.includes('DISPATCHER'),
      teacher: access.roles.includes('TEACHER'),
      teacherId: access.teacher?.id ?? null,
      displayName: access.displayName,
      email: access.email ?? '',
    },
    mode: 'onTouched',
  });
  const [formError, setFormError] = useFormError(form);
  const { errors, isDirty, dirtyFields } = form.formState;
  const [adminRole, teacherRole] = useWatch({ control: form.control, name: ['admin', 'teacher'] });

  const submit = form.handleSubmit(async (values) => {
    setFormError(null);
    const roles: AccessRole[] = [
      ...(values.admin ? (['ADMIN'] as const) : []),
      ...(values.dispatcher ? (['DISPATCHER'] as const) : []),
      ...(values.teacher ? (['TEACHER'] as const) : []),
    ];
    // лише змінене: форма могла застаріти, і повний набір повернув би роль, яку тим часом забрав інший адміністратор
    const rolesChanged = dirtyFields.admin || dirtyFields.dispatcher || dirtyFields.teacher;
    // лише нову адресу: та сама нічого не змінює, а Google-адресу сервер і так не замінить
    const email = values.email && values.email.toLowerCase() !== access.email?.toLowerCase() ? values.email : undefined;
    try {
      await update.mutateAsync({
        id: access.id,
        body: {
          roles: rolesChanged ? roles : undefined,
          displayName: dirtyFields.displayName ? values.displayName : undefined,
          teacherId: values.teacher && values.teacherId && (rolesChanged || dirtyFields.teacherId) ? values.teacherId : undefined,
          email,
        },
      });
      notify.success(`Доступ змінено: ${values.displayName}`);
      onOpenChange(false);
    } catch (error) {
      if (isApiError(error) && error.code && EMAIL_CONFLICTS.has(error.code)) {
        form.setError('email', { message: error.message });
        return;
      }
      setFormError(
        serverError(error, FIELDS, (field, message) =>
          form.setError(field === 'roles' ? 'teacher' : (field as keyof Values), { message }),
        ),
      );
    }
  });

  return (
    <AccessDialog open={open} onOpenChange={onOpenChange} title="Змінити доступ" formId={formId} submitLabel="Зберегти" pending={update.isPending} dirty={isDirty}>
      <form id={formId} noValidate onSubmit={(event) => void submit(event)} className="flex flex-col gap-4">
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-caption font-[650] text-primary">Ролі</legend>
          <Controller
            control={form.control}
            name="admin"
            render={({ field }) => (
              <Checkbox
                label={ROLE_LABEL.ADMIN}
                description={field.value ? ROLE_HINT.ADMIN : undefined}
                checked={field.value}
                onCheckedChange={(checked) => field.onChange(checked === true)}
              />
            )}
          />
          <Controller
            control={form.control}
            name="dispatcher"
            render={({ field }) => (
              <Checkbox
                label={ROLE_LABEL.DISPATCHER}
                // разом з «Адміністратор» «лише переглядає» було б неправдою
                description={field.value && !adminRole ? ROLE_HINT.DISPATCHER : undefined}
                checked={field.value}
                onCheckedChange={(checked) => field.onChange(checked === true)}
              />
            )}
          />
          <Controller
            control={form.control}
            name="teacher"
            render={({ field }) => <Checkbox label={ROLE_LABEL.TEACHER} checked={field.value} onCheckedChange={(checked) => field.onChange(checked === true)} />}
          />
          {errors.teacher?.message ? (
            <p role="alert" className="text-caption text-danger">
              {errors.teacher.message}
            </p>
          ) : null}
        </fieldset>
        {teacherRole ? (
          <Field label="Викладач" required error={errors.teacherId?.message}>
            <Controller
              control={form.control}
              name="teacherId"
              render={({ field }) => (
                <Combobox
                  value={field.value}
                  onValueChange={field.onChange}
                  options={teachers.options}
                  loading={teachers.loading}
                  placeholder="Почніть вводити прізвище"
                  searchPlaceholder="Прізвище"
                  emptyText={noTeacherText(teachers.options)}
                />
              )}
            />
          </Field>
        ) : null}
        <Field label="Ім’я" required error={errors.displayName?.message}>
          <Input {...form.register('displayName')} autoComplete="off" />
        </Field>
        <Field
          label="E-mail"
          required={Boolean(access.email)}
          error={errors.email?.message}
          hint={
            emailFromGoogle
              ? 'Адресу підтвердив Google. Щоб змінити її, спершу відвʼяжіть Google.'
              : 'Сюди приходять листи про заміни. Адреса коледжу підходить одразу.'
          }
        >
          <Input {...form.register('email')} type="email" inputMode="email" autoComplete="off" spellCheck={false} readOnly={emailFromGoogle} />
        </Field>
        <AccessFormAlert message={formError} />
      </form>
    </AccessDialog>
  );
}
