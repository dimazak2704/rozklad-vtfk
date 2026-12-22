import { zodResolver } from '@hookform/resolvers/zod';
import { useId, useRef } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { z } from 'zod';
import { useGrantAccess, type AccessDto, type AccessRole } from '@/api/access';
import { useFormError } from '@/components/catalog/useFormError';
import { Combobox, Field, Input, RadioGroup, notify } from '@/components/ui';
import { noTeacherText, serverError, useTeacherChoices } from './access-form';
import { AccessDialog, AccessFormAlert } from './AccessFormParts';
import { ROLE_HINT, ROLE_LABEL } from './labels';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const schema = z
  .object({
    role: z.enum(['TEACHER', 'DISPATCHER', 'ADMIN']),
    teacherId: z.string().nullable(),
    email: z.string().trim().min(1, 'Вкажіть e-mail').max(254, 'Не довше за 254 символи').regex(EMAIL_RE, 'Перевірте адресу e-mail'),
    displayName: z.string().trim().max(200, 'Не довше за 200 символів'),
  })
  .superRefine((values, ctx) => {
    if (values.role === 'TEACHER' && !values.teacherId) {
      ctx.addIssue({ code: 'custom', path: ['teacherId'], message: 'Виберіть викладача' });
    }
    if (values.role !== 'TEACHER' && !values.displayName) {
      ctx.addIssue({ code: 'custom', path: ['displayName'], message: 'Вкажіть ім’я' });
    }
  });

type Values = z.infer<typeof schema>;
const FIELDS = ['email', 'teacherId', 'displayName', 'roles'] as const;

const ROLE_OPTIONS: ReadonlyArray<{ value: AccessRole; label: string }> = [
  { value: 'TEACHER', label: ROLE_LABEL.TEACHER },
  { value: 'DISPATCHER', label: ROLE_LABEL.DISPATCHER },
  { value: 'ADMIN', label: ROLE_LABEL.ADMIN },
];

interface GrantAccessDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onGranted?: (access: AccessDto) => void;
}

/**
 * «Надати доступ»: адреса e-mail і роль. Викладачеві потрібен викладач з довідника (так його заміни й розклад
 * стануть «моїми»). Диспетчеру й адміністраторові — імʼя; диспетчер-викладач отримує обидві ролі в «Змінити доступ».
 * Пароля немає: людина входить через Google або за посиланням для пароля.
 */
export function GrantAccessDialog({ open, onOpenChange, onGranted }: GrantAccessDialogProps) {
  const formId = useId();
  const grant = useGrantAccess();
  const teachers = useTeacherChoices();
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { role: 'TEACHER', teacherId: null, email: '', displayName: '' },
    mode: 'onTouched',
  });
  const [formError, setFormError] = useFormError(form);
  const { errors, isDirty } = form.formState;
  // адреса, яку підставила сама форма: вона йде за вибраним викладачем, написану людиною не чіпаємо
  const filledEmail = useRef('');
  const role = useWatch({ control: form.control, name: 'role' });

  const submit = form.handleSubmit(async (values) => {
    setFormError(null);
    try {
      const granted = await grant.mutateAsync({
        email: values.email,
        roles: [values.role],
        displayName: values.displayName || undefined,
        teacherId: values.role === 'TEACHER' && values.teacherId ? values.teacherId : undefined,
      });
      // далі відкривається вікно «Доступ надано» з посиланням: сповіщення лише повторило б його заголовок
      // і на телефоні накрило б підказку під «Написати листа»
      if (onGranted) onGranted(granted);
      else notify.success(`Доступ надано: ${granted.displayName}`);
      onOpenChange(false);
    } catch (error) {
      setFormError(
        serverError(error, FIELDS, (field, message) =>
          form.setError(field === 'roles' ? 'role' : (field as keyof Values), { message }),
        ),
      );
    }
  });

  return (
    <AccessDialog open={open} onOpenChange={onOpenChange} title="Надати доступ" formId={formId} submitLabel="Надати доступ" pending={grant.isPending} dirty={isDirty}>
      <form id={formId} noValidate onSubmit={(event) => void submit(event)} className="flex flex-col gap-4">
        <Controller
          control={form.control}
          name="role"
          render={({ field }) => (
            <div className="flex flex-col gap-1.5">
              <RadioGroup<AccessRole> legend="Роль" orientation="horizontal" value={field.value} onValueChange={field.onChange} options={ROLE_OPTIONS} />
              <p aria-live="polite" className="text-caption text-muted empty:hidden">
                {ROLE_HINT[field.value]}
              </p>
            </div>
          )}
        />
        {role === 'TEACHER' ? (
          <Field label="Викладач" required error={errors.teacherId?.message}>
            <Controller
              control={form.control}
              name="teacherId"
              render={({ field }) => (
                // Combobox не приймає ref: react-hook-form отримує саму кнопку вибору, щоб «Надати доступ» з порожніми
                // полями ставив фокус на першу помилку («Виберіть викладача»), а не перескакував на e-mail
                <div className="contents" ref={(node) => field.ref(node?.querySelector('[role="combobox"]') ?? null)}>
                  <Combobox
                    value={field.value}
                    onValueChange={(value) => {
                      field.onChange(value);
                      const current = form.getValues('email');
                      if (current && current !== filledEmail.current) return;
                      const email = teachers.options.find((option) => option.value === value)?.email ?? '';
                      if (email !== current) form.setValue('email', email, { shouldValidate: email !== '' });
                      filledEmail.current = email;
                    }}
                    options={teachers.options}
                    loading={teachers.loading}
                    placeholder="Почніть вводити прізвище"
                    searchPlaceholder="Прізвище"
                    emptyText={noTeacherText(teachers.options)}
                  />
                </div>
              )}
            />
          </Field>
        ) : null}
        <Field label="E-mail" required error={errors.email?.message}>
          {/* Controller, а не register(): поле реєструється після «Викладача», і фокус помилки йде за порядком на екрані.
              register() у тілі форми спрацьовує раніше за Controller вище, і першою помилкою вважалась би адреса */}
          <Controller
            control={form.control}
            name="email"
            render={({ field }) => (
              <Input {...field} type="email" autoComplete="off" spellCheck={false} placeholder="name@vtc.vn.ua" />
            )}
          />
        </Field>
        {role !== 'TEACHER' ? (
          <Field label="Ім’я" required error={errors.displayName?.message}>
            <Input {...form.register('displayName')} autoComplete="off" />
          </Field>
        ) : null}
        <AccessFormAlert message={formError} />
      </form>
    </AccessDialog>
  );
}
