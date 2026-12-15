import { zodResolver } from '@hookform/resolvers/zod';
import { CircleExclamationPoint, Eye, EyeOff } from 'lucide-react';
import { useId, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { isApiError } from '@/api/errors';
import { useAcceptInvite } from '@/api/public';
import { Button, Field, IconButton, Input } from '@/components/ui';
import { inviteSchema, passwordOnlySchema, type InviteFormValues } from './invite-schema';
import { PasswordChecklist } from './PasswordChecklist';

const FIELDS: ReadonlyArray<keyof InviteFormValues> = ['username', 'password', 'confirm'];

/** Рядок замість поля «Логін»: людина з e-mail входить за адресою, логін їй не потрібен. */
export function SignInByEmail({ email }: { email: string }) {
  return (
    <p className="text-ui text-secondary">
      Входите за e-mail <span className="font-semibold break-all text-primary">{email}</span> і цим паролем.
    </p>
  );
}

interface InviteFormProps {
  token: string;
  /** E-mail облікового запису: тоді логін не питаємо, людина входить за адресою. */
  email?: string | null;
  /** Обліковий запис створено. */
  onAccepted: (username: string) => void;
  /** Сервер каже, що запрошення вже недійсне (410). */
  onGone: (message: string) => void;
}

/**
 * Реєстрація за запрошенням: логін, пароль і повтор (з e-mail — лише пароль). Перевірка — zod на клієнті,
 * остаточна — на сервері: зайнятий логін (409) і помилки полів (400) показуються під полями, введене не губиться.
 */
export function InviteForm({ token, email = null, onAccepted, onGone }: InviteFormProps) {
  const rulesId = useId();
  const accept = useAcceptInvite(token);
  const [showPassword, setShowPassword] = useState(false);
  const fields = email ? FIELDS.filter((field) => field !== 'username') : FIELDS;
  const form = useForm<InviteFormValues>({
    resolver: email ? zodResolver(passwordOnlySchema) : zodResolver(inviteSchema),
    defaultValues: { username: '', password: '', confirm: '' },
    mode: 'onTouched',
  });
  const { errors, isSubmitting } = form.formState;
  const password = useWatch({ control: form.control, name: 'password' });

  const submit = form.handleSubmit(async (values) => {
    try {
      const result = await accept.mutateAsync(
        email ? { password: values.password } : { username: values.username, password: values.password },
      );
      onAccepted(result.username);
    } catch (error) {
      if (!isApiError(error)) {
        form.setError('root.server', { message: 'Щось пішло не так. Спробуйте ще раз.' });
        return;
      }
      if (error.status === 410) {
        onGone(error.message);
        return;
      }
      const fieldErrors = error.fieldErrors();
      let mapped = false;
      for (const field of fields) {
        const message = fieldErrors[field];
        if (message) {
          form.setError(field, { message }, { shouldFocus: !mapped });
          mapped = true;
        }
      }
      if (error.status === 409 && !mapped && !email) {
        form.setError('username', { message: 'Цей логін уже зайнятий — оберіть інший' }, { shouldFocus: true });
        mapped = true;
      }
      if (!mapped) form.setError('root.server', { message: error.message });
    }
  });

  return (
    <form noValidate onSubmit={(event) => void submit(event)} className="flex flex-col gap-4">
      {email ? (
        <SignInByEmail email={email} />
      ) : (
        <Field label="Логін" required error={errors.username?.message} hint="Латиницею, наприклад kolesnyk.a">
          <Input {...form.register('username')} autoComplete="username" autoCapitalize="none" spellCheck={false} inputMode="email" />
        </Field>
      )}
      <Field label="Пароль" required error={errors.password?.message}>
        <Input
          {...form.register('password')}
          aria-describedby={rulesId}
          type={showPassword ? 'text' : 'password'}
          autoComplete="new-password"
          endSlot={
            <IconButton
              label={showPassword ? 'Сховати пароль' : 'Показати пароль'}
              size="sm"
              pressed={showPassword}
              icon={showPassword ? <EyeOff aria-hidden="true" className="size-4" /> : <Eye aria-hidden="true" className="size-4" />}
              onClick={() => setShowPassword((value) => !value)}
            />
          }
        />
      </Field>
      <PasswordChecklist id={rulesId} value={password} />
      <Field label="Повторіть пароль" required error={errors.confirm?.message}>
        <Input {...form.register('confirm')} type={showPassword ? 'text' : 'password'} autoComplete="new-password" />
      </Field>

      {errors.root?.server?.message ? (
        <p role="alert" className="flex items-start gap-2 rounded-control border border-cancel bg-danger-subtle px-3 py-2 text-ui text-danger">
          <CircleExclamationPoint aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {errors.root.server.message}
        </p>
      ) : null}

      <Button type="submit" variant="primary" size="lg" loading={isSubmitting} loadingLabel="Створюємо обліковий запис" className="mt-1">
        Створити обліковий запис
      </Button>
    </form>
  );
}
