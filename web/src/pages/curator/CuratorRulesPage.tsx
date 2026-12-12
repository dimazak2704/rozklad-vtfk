import { zodResolver } from '@hookform/resolvers/zod';
import { useEffect, useId, useState } from 'react';
import { Controller, useForm, type Path } from 'react-hook-form';
import { useCuratorRules, useSaveCuratorRules, type CuratorRuleSetDto } from '@/api/curator';
import { RULES_FIELD_ALIASES } from '@/api/curator-wire';
import { isApiError } from '@/api/errors';
import { applyServerErrors } from '@/components/catalog/forms';
import { FormAlert } from '@/components/catalog/FormParts';
import { RULE_LIMITS, rulesDefaults, rulesRequest, rulesSchema, type RulesFormValues } from '@/components/curator/rules-schema';
import { Button, ErrorState, Field, LoadingRegion, notify, NumberInput, PageHeader, Panel, RadioGroup, Skeleton } from '@/components/ui';
import { formatInstant } from '@/lib/date';

const FIELDS: ReadonlyArray<Path<RulesFormValues>> = ['warnHours', 'criticalHours', 'scope', 'averageBelow', 'twosMin'];
/** Поля сервера (`absenceWarnHours`, `risk.*`, …) → поля форми. */
const ALIASES: Readonly<Record<string, Path<RulesFormValues>>> = RULES_FIELD_ALIASES;

const SCOPE_OPTIONS = [
  { value: 'SEMESTER', label: 'За семестр', description: 'Години накопичуються від початку семестру (типово).' },
  { value: 'MONTH', label: 'За поточний місяць', description: 'Щомісяця рахунок починається знову.' },
] as const;

/**
 * Пороги пропусків для кураторів (DEC-20, DEC-31): з якої кількості годин без поважної причини студент
 * потрапляє в «Потребують уваги» і коли стає червоним, за який проміжок рахувати, і параметри ризиків, які
 * читатиме огляд успішності. Один рядок з версією: чужа зміна між читанням і збереженням — пояснення й нові значення.
 */
export default function CuratorRulesPage() {
  const rules = useCuratorRules();
  return (
    <div className="flex max-w-3xl flex-col gap-8">
      <PageHeader title="Пороги пропусків" />
      {rules.isPending ? (
        <LoadingRegion label="Завантажуємо правила…" className="flex flex-col gap-4">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-11 w-full" />
          ))}
        </LoadingRegion>
      ) : rules.isError ? (
        <ErrorState error={rules.error} title="Правила не завантажено" onRetry={() => void rules.refetch()} retrying={rules.isFetching} />
      ) : (
        <RulesForm rules={rules.data} />
      )}
    </div>
  );
}

function RulesForm({ rules }: { rules: CuratorRuleSetDto }) {
  const formId = useId();
  const save = useSaveCuratorRules();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<RulesFormValues>({ resolver: zodResolver(rulesSchema), defaultValues: rulesDefaults(rules) });
  const { errors, isDirty } = form.formState;

  // нові правила з сервера (після 409 чи чужого збереження) — у форму, якщо людина ще нічого не змінила
  useEffect(() => {
    if (!form.formState.isDirty) form.reset(rulesDefaults(rules));
  }, [rules, form]);

  const submit = form.handleSubmit(async (values) => {
    setFormError(null);
    try {
      const saved = await save.mutateAsync(rulesRequest(values, rules));
      form.reset(rulesDefaults(saved));
      notify.success('Пороги збережено');
    } catch (error) {
      if (isApiError(error) && error.status === 409) {
        setFormError('Правила вже змінив інший адміністратор. Ми показали його значення — перевірте й збережіть ще раз.');
        form.reset(undefined, { keepValues: false });
      } else {
        setFormError(applyServerErrors(error, form.setError, FIELDS, ALIASES));
      }
    }
  });

  const numberField = (name: 'warnHours' | 'criticalHours' | 'averageBelow' | 'twosMin', limits: { min: number; max: number }, step = 1, precision = 0) => (
    <Controller
      control={form.control}
      name={name}
      render={({ field }) => (
        <NumberInput
          value={Number.isNaN(field.value) ? null : field.value}
          onValueChange={(value) => field.onChange(value ?? Number.NaN)}
          onBlur={field.onBlur}
          min={limits.min}
          max={limits.max}
          step={step}
          precision={precision}
          className="w-36"
        />
      )}
    />
  );

  return (
    <form id={formId} noValidate onSubmit={(event) => void submit(event)} className="flex flex-col gap-8">
      <FormAlert message={formError} />
      <Panel title="Пропуски без поважної причини">
        <div className="flex flex-col gap-5">
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
            <Field label="Перший поріг, год" hint="Студент зʼявляється в «Потребують уваги»." error={errors.warnHours?.message}>
              {numberField('warnHours', RULE_LIMITS.hours)}
            </Field>
            <Field label="Другий поріг, год" hint="Години стають червоними." error={errors.criticalHours?.message}>
              {numberField('criticalHours', RULE_LIMITS.hours)}
            </Field>
          </div>
          <Controller
            control={form.control}
            name="scope"
            render={({ field }) => (
              <RadioGroup legend="Рахувати" value={field.value} onValueChange={field.onChange} options={SCOPE_OPTIONS} name={field.name} />
            )}
          />
        </div>
      </Panel>
      <Panel title="Ризики успішності" description="Їх використає огляд оцінок групи.">
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          <Field
            label="Середній бал нижче"
            hint="За 5-бальною шкалою: оцінки 12-бальних журналів спершу перераховуються за таблицею рейтингу."
            error={errors.averageBelow?.message}
          >
            {numberField('averageBelow', RULE_LIMITS.average, 0.1, 1)}
          </Field>
          <Field label="Незадовільних оцінок від" error={errors.twosMin?.message}>
            {numberField('twosMin', RULE_LIMITS.failing)}
          </Field>
        </div>
      </Panel>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="primary" loading={save.isPending} loadingLabel="Зберігаємо" disabled={!isDirty}>
          Зберегти
        </Button>
        {isDirty ? (
          <Button variant="secondary" onClick={() => form.reset(rulesDefaults(rules))} disabled={save.isPending}>
            Скасувати
          </Button>
        ) : rules.updatedAt ? (
          <span className="text-caption text-muted">
            Змінено {formatInstant(rules.updatedAt)}
            {rules.updatedBy ? `, ${rules.updatedBy}` : ''}
          </span>
        ) : (
          <span className="text-caption text-muted">Типові значення коледжу.</span>
        )}
      </div>
    </form>
  );
}
