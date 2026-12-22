import { zodResolver } from '@hookform/resolvers/zod';
import { useQueryClient } from '@tanstack/react-query';
import { CircleExclamationPoint, Save } from 'lucide-react';
import { useEffect, useMemo, useRef, type FormEvent, type ReactNode } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { useBlocker } from 'react-router';
import { isApiError } from '@/api/errors';
import { useTelegramEnabled } from '@/api/meta';
import { useBellProfiles } from '@/api/public';
import { fetchSettings, useUpdateSettings } from '@/api/settings';
import type { ApprovalMode, SettingsDto } from '@/api/types';
import { Button, ConfirmDialog, Field, Input, notify, NumberInput, RadioGroup, Select, Switch, toastClearanceRef } from '@/components/ui';
import { APPROVAL_OPTIONS, profileSummary } from './labels';
import { liftAboveBar } from './liftAboveBar';
import { LIMITS, settingsSchema, type SettingsFormValues } from './schema';
import { SettingsSection, SignaturePreview } from './SettingsSection';
import { qk } from '@/api/queryKeys';
import { cn } from '@/lib/cn';
import { track } from '@/lib/undo/actions';
import { JournalBlockedError } from '@/lib/undo/errors';

/** «Від 1 до 8»: межі поля на початку підказки, щоб їх було видно до помилки. */
const range = ({ min, max }: { min: number; max: number }) => `Від ${min} до ${max}`;

/** Питає перед переходом зі сторінки, якщо є незбережені зміни (і перед закриттям вкладки). */
function UnsavedChangesGuard({ when }: { when: boolean }) {
  const blocker = useBlocker(({ currentLocation, nextLocation }) => when && currentLocation.pathname !== nextLocation.pathname);
  useEffect(() => {
    if (!when) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [when]);
  return (
    <ConfirmDialog
      open={blocker.state === 'blocked'}
      onOpenChange={(open) => {
        if (!open && blocker.state === 'blocked') blocker.reset();
      }}
      title="Піти без збереження?"
      description="Зміни в налаштуваннях ще не збережено. Якщо піти зараз, вони пропадуть."
      confirmLabel="Піти без збереження"
      cancelLabel="Залишитися"
      tone="danger"
      onConfirm={() => blocker.proceed?.()}
    />
  );
}

interface SettingsFormProps {
  settings: SettingsDto;
  /** Питати перед переходом із незбереженими змінами (потребує data router; у тестах вимикається). */
  guardNavigation?: boolean;
  /** Довідка про нумерацію (лише читання) — у розділі «Розпорядження». */
  numbering: ReactNode;
  /** Моделі й витрати ШІ (лише читання) — у розділі «ШІ». */
  ai: ReactNode;
}

/**
 * Налаштування системи (CONTRACTS §2): погодження замін, підписант і нумерація розпоряджень, профіль
 * дзвінків і години на пару, видимість на сайті. Зберігаються однією дією; панель збереження видно,
 * лише коли є зміни.
 */
export function SettingsForm({ settings, guardNavigation = true, numbering, ai }: SettingsFormProps) {
  const telegram = useTelegramEnabled();
  const profiles = useBellProfiles();
  const queryClient = useQueryClient();
  const update = useUpdateSettings();
  const editedVersion = useRef(settings.version);
  const form = useForm<SettingsFormValues>({ resolver: zodResolver(settingsSchema), defaultValues: settings, mode: 'onBlur' });
  const { control, handleSubmit, reset, setError, formState } = form;
  const [position, name, mode] = useWatch({ control, name: ['signatoryPosition', 'signatoryName', 'approvalMode'] });
  // поле, яке змінювали останнім: «Зберегти» і «Скасувати» живуть на панелі, що зникає разом зі змінами, —
  // фокус повертається сюди, а не падає на body (і Tab не починає знову з верху сторінки)
  const lastField = useRef<HTMLElement | null>(null);
  const dirty = formState.isDirty;
  useEffect(() => {
    if (dirty) return undefined;
    // змін не лишилось (збережено, скасовано) — панель зникла; фокус, що був на ній, повертаємо до поля
    const frame = requestAnimationFrame(() => {
      const field = lastField.current;
      if (!field?.isConnected) return;
      // загублений фокус — body або предок форми (WebKit ставить його на <main>, коли зникає натиснута кнопка)
      const active = document.activeElement;
      const lost = !active || active === document.body || (active !== field && active.contains(field));
      if (lost) field.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [dirty]);

  // у формі нічого не змінили, а налаштування тим часом зберіг хтось інший: показуємо свіжі. Старіша версія з кешу — не новина
  useEffect(() => {
    if (dirty || settings.version <= editedVersion.current) return;
    reset(settings);
    editedVersion.current = settings.version;
  }, [dirty, settings, reset]);

  /** Після 409: у полях, яких людина не чіпала, — свіжі значення, її власні правки лишаються. Далі зберігаємо з новою версією. */
  const reloadSettings = async () => {
    try {
      const fresh = await fetchSettings(queryClient);
      const typed = Object.entries(form.getValues()).filter(([key, value]) => value !== formState.defaultValues?.[key as keyof SettingsFormValues]);
      reset(fresh);
      for (const [key, value] of typed) form.setValue(key as keyof SettingsFormValues, value, { shouldDirty: true });
      editedVersion.current = fresh.version;
      // колега міг зберегти те саме, що й людина ввела: тоді панелі «Зберегти» вже немає
      const unsaved = typed.some(([key, value]) => value !== fresh[key as keyof SettingsFormValues]);
      notify.warning('Налаштування щойно змінив хтось інший', {
        description: unsaved ? 'Ваші правки на місці, решту оновлено. Перевірте й збережіть ще раз.' : 'Ваші правки там уже є, решту оновлено.',
      });
    } catch {
      notify.error('Налаштування щойно змінив хтось інший, а свіжі не завантажилися. Збережіть ще раз трохи згодом.');
    }
  };

  const profileOptions = useMemo(
    () => (profiles.data?.profiles ?? []).map((p) => ({ value: p.id, label: p.name, description: profileSummary(p) })),
    [profiles.data],
  );

  const submit = (event: FormEvent) => handleSubmit(async (values) => {
    try {
      // версія — та, з якої почали редагувати (а не свіжіша з фонового оновлення): якщо хтось зберіг
      // налаштування раніше, сервер відповість 409 і чужі зміни не перезапишуться мовчки
      const before = { ...settings, ...(formState.defaultValues as SettingsDto) };
      const body: SettingsDto = { ...values, activeBellProfileId: values.activeBellProfileId ?? null, version: editedVersion.current };
      const saved = await update.mutateAsync(body);
      editedVersion.current = saved.version;
      reset(saved);
      // у журнал дій: Ctrl+Z повертає попередні налаштування з версією після збереження
      let version = saved.version;
      const put = async (next: SettingsDto) => {
        // скасування перезаписує всю форму — незбережене в інших полях не викидаємо мовчки
        if (form.formState.isDirty) throw new JournalBlockedError('Спершу збережіть або скасуйте зміни у формі', 'failed');
        const result = await update.mutateAsync({ ...next, version });
        version = result.version;
        editedVersion.current = result.version;
        reset(result);
      };
      track({ label: 'Змінено налаштування', invalidate: [qk.admin.settings()], undo: () => put(before), redo: () => put(body) });
    } catch (error) {
      if (isApiError(error) && error.isStaleData) {
        await reloadSettings();
        return;
      }
      if (isApiError(error) && error.errors.length > 0) {
        for (const [field, message] of Object.entries(error.fieldErrors())) {
          if (field in values) setError(field as keyof SettingsFormValues, { message });
        }
      }
      notify.error(error, 'Не вдалося зберегти налаштування');
    }
  })(event);

  return (
    <form
      noValidate
      onSubmit={(event) => void submit(event)}
      // Safari не враховує scroll-margin нижче, тож поле у фокусі піднімаємо над панеллю вручну
      onFocus={(event) => {
        if (!event.target.closest('[data-unsaved-bar]')) lastField.current = event.target;
        if (formState.isDirty) liftAboveBar(event.target, event.currentTarget.querySelector('[data-unsaved-bar]'));
      }}
      className={cn(
        'flex min-w-0 flex-col gap-5 [&_[role=radio][data-state=unchecked]~span>span:nth-child(2)]:hidden',
        // липка панель «Є незбережені зміни» стоїть поверх низу вікна: браузер прокручує поле у фокусі (Tab, пошук,
        // автозаповнення) так, щоб воно лягало над панеллю, а не під неї. Висоту панелі тримає --toast-clearance
        formState.isDirty && '[&_*]:scroll-mb-[calc(var(--toast-clearance,0px)+0.5rem)]',
      )}
    >
      {guardNavigation ? <UnsavedChangesGuard when={formState.isDirty && !formState.isSubmitting} /> : null}

      <SettingsSection id="changes" title="Заміни">
        <Controller
          control={control}
          name="approvalMode"
          render={({ field }) => (
            <RadioGroup<ApprovalMode>
              legend="Як призначати заміну"
              value={field.value}
              onValueChange={field.onChange}
              options={APPROVAL_OPTIONS}
            />
          )}
        />
        <Field
          label="Скільки чекати відповіді, хв"
          hint={
            mode !== 'CONFIRM'
              ? 'Лише для режиму «Чекати згоди викладача».'
              : `${LIMITS.confirmTimeoutMinutes.min}–${LIMITS.confirmTimeoutMinutes.max} хв. Далі нагадаємо викладачу й повідомимо диспетчера.`
          }
          error={formState.errors.confirmTimeoutMinutes?.message}
          required
        >
          <Controller
            control={control}
            name="confirmTimeoutMinutes"
            render={({ field }) => (
              <NumberInput
                value={Number.isNaN(field.value) ? null : field.value}
                onValueChange={(value) => field.onChange(value ?? Number.NaN)}
                onBlur={field.onBlur}
                min={LIMITS.confirmTimeoutMinutes.min}
                max={LIMITS.confirmTimeoutMinutes.max}
                step={5}
                className="w-36"
                disabled={mode !== 'CONFIRM'}
              />
            )}
          />
        </Field>
      </SettingsSection>

      <SettingsSection
        id="orders"
        title="Розпорядження"
        description="Нумерація починається щосеместру. Новий номер надається під час публікації."
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Посада підписанта" required error={formState.errors.signatoryPosition?.message}>
            <Controller control={control} name="signatoryPosition" render={({ field }) => <Input {...field} maxLength={LIMITS.signatoryPosition} />} />
          </Field>
          <Field label="Імʼя підписанта" hint="Формат «Імʼя ПРІЗВИЩЕ»" required error={formState.errors.signatoryName?.message}>
            <Controller control={control} name="signatoryName" render={({ field }) => <Input {...field} maxLength={LIMITS.signatoryName} />} />
          </Field>
        </div>
        <SignaturePreview position={position} name={name} />
        {numbering}
      </SettingsSection>

      <SettingsSection id="schedule" title="Розклад" description="Дзвінки, облік годин і ліміти генератора.">
        <Field
          label="Профіль дзвінків"
          hint="Визначає час пар на сайті й у розпорядженнях."
          error={formState.errors.activeBellProfileId?.message}
        >
          <Controller
            control={control}
            name="activeBellProfileId"
            render={({ field }) => (
              <Select
                value={field.value}
                onValueChange={field.onChange}
                options={profileOptions}
                placeholder={profiles.isPending ? 'Завантажуємо профілі…' : profiles.isError ? 'Профілі не завантажилися' : 'Оберіть профіль'}
                disabled={profiles.isPending || profiles.isError}
                className="max-w-sm"
              />
            )}
          />
        </Field>
        <Field
          label="Годин за пару"
          hint={`${range(LIMITS.hoursPerPair)}. Скільки академічних годин зарахувати за одну пару.`}
          error={formState.errors.hoursPerPair?.message}
          required
        >
          <Controller
            control={control}
            name="hoursPerPair"
            render={({ field }) => (
              <NumberInput
                value={Number.isNaN(field.value) ? null : field.value}
                onValueChange={(value) => field.onChange(value ?? Number.NaN)}
                onBlur={field.onBlur}
                min={LIMITS.hoursPerPair.min}
                max={LIMITS.hoursPerPair.max}
                className="w-36"
              />
            )}
          />
        </Field>
        {settings.teacherMaxPairsPerDay !== undefined ? (
          <Field
            label="Найбільше пар на день у викладача"
            hint={`${range(LIMITS.teacherMaxPairsPerDay)}. Генератор може перевищити цю межу. Вона впливає на оцінку «Рівномірні дні».`}
            error={formState.errors.teacherMaxPairsPerDay?.message}
            required
          >
            <Controller
              control={control}
              name="teacherMaxPairsPerDay"
              render={({ field }) => (
                <NumberInput
                  value={field.value === undefined || Number.isNaN(field.value) ? null : field.value}
                  onValueChange={(value) => field.onChange(value ?? Number.NaN)}
                  onBlur={field.onBlur}
                  min={LIMITS.teacherMaxPairsPerDay.min}
                  max={LIMITS.teacherMaxPairsPerDay.max}
                  className="w-36"
                />
              )}
            />
          </Field>
        ) : null}
        {settings.fridayMaxPairs !== undefined ? (
          <Field
            label="Максимум пар у пʼятницю"
            hint={`${range(LIMITS.fridayMaxPairs)}. Обовʼязкова межа для вибраних груп. Закріплені пари інших груп залишаться без змін.`}
            error={formState.errors.fridayMaxPairs?.message}
            required
          >
            <Controller
              control={control}
              name="fridayMaxPairs"
              render={({ field }) => (
                <NumberInput
                  value={field.value === undefined || Number.isNaN(field.value) ? null : field.value}
                  onValueChange={(value) => field.onChange(value ?? Number.NaN)}
                  onBlur={field.onBlur}
                  min={LIMITS.fridayMaxPairs.min}
                  max={LIMITS.fridayMaxPairs.max}
                  className="w-36"
                />
              )}
            />
          </Field>
        ) : null}
      </SettingsSection>

      <SettingsSection id="public" title="Публічний сайт" description="Видимість даних без входу.">
        <Field label="Назва коледжу" hint="У шапці сайту й на сторінці «Про систему»." required error={formState.errors.collegeName?.message}>
          <Controller control={control} name="collegeName" render={({ field }) => <Input {...field} maxLength={LIMITS.collegeName.max} />} />
        </Field>
        <Controller
          control={control}
          name="showTeacherFullNames"
          render={({ field }) => (
            <Switch
              checked={field.value}
              onCheckedChange={field.onChange}
              label="Показувати повні імена викладачів"
              // підказка пояснює, що означає поточний стан; сам стан («увімкнено») читач екрана чує від перемикача,
              // тож без префікса «Увімкнено —», який він повторив би двічі
              description={
                field.value
                  ? 'Повне імʼя з довідника («Кренцін Михайло Дмитрович») видно в пошуку, на сторінці викладача й у деталях пари. У сітці розкладу лишаються ініціали.'
                  : 'На сайті лише прізвище та ініціали («Кренцін М. Д.»), як у друкованому розкладі.'
              }
            />
          )}
        />
        <Field
          label="Історія замін для відвідувачів, днів"
          hint={`${range(LIMITS.changesHistoryDays)}, 0 — від сьогодні. Для замін, розпоряджень і розкладу. Майбутні дні видно завжди. Після входу працівникам доступний увесь архів.`}
          error={formState.errors.changesHistoryDays?.message}
          required
        >
          <Controller
            control={control}
            name="changesHistoryDays"
            render={({ field }) => (
              <NumberInput
                value={Number.isNaN(field.value) ? null : field.value}
                onValueChange={(value) => field.onChange(value ?? Number.NaN)}
                onBlur={field.onBlur}
                min={LIMITS.changesHistoryDays.min}
                max={LIMITS.changesHistoryDays.max}
                className="w-36"
              />
            )}
          />
        </Field>
      </SettingsSection>

      <SettingsSection id="ai" title="ШІ" description={telegram ? 'Розбір відсутностей з повідомлень у боті й розпізнавання документів під час імпорту.' : 'Розпізнавання документів під час імпорту.'}>
        {ai}
      </SettingsSection>

      {formState.isDirty ? (
        <div
          ref={toastClearanceRef}
          data-unsaved-bar=""
          className="sticky bottom-2 z-20 flex flex-wrap items-center justify-end gap-2 rounded-panel border border-default bg-surface p-3 shadow-lift sm:px-5">
          <p className="me-auto flex items-center gap-2 text-ui text-secondary max-sm:w-full">
            <CircleExclamationPoint aria-hidden="true" className="size-4 text-change" />
            Є незбережені зміни
          </p>
          <Button
            variant="secondary"
            className="max-sm:flex-1 max-sm:px-2"
            onClick={() => reset()}
            disabled={formState.isSubmitting}
          >
            <span>Скасувати<span className="max-sm:sr-only"> зміни</span></span>
          </Button>
          <Button type="submit" variant="primary" className="max-sm:flex-1 max-sm:px-2" loading={formState.isSubmitting} iconStart={<Save aria-hidden="true" className="size-4" />}>
            Зберегти
          </Button>
        </div>
      ) : null}
    </form>
  );
}
