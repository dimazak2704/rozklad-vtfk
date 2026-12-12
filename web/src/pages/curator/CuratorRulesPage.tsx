import { zodResolver } from '@hookform/resolvers/zod';
import { useEffect, useId, useMemo, useState } from 'react';
import { Controller, useForm, useWatch, type Path } from 'react-hook-form';
import { RISK_RULES, useCuratorRules, useRulesPreview, useSaveCuratorRules, type CuratorRuleSetDto, type CuratorRuleSetRequest } from '@/api/curator';
import { RULES_FIELD_ALIASES } from '@/api/curator-wire';
import { isApiError } from '@/api/errors';
import { applyServerErrors } from '@/components/catalog/forms';
import { FormAlert } from '@/components/catalog/FormParts';
import { RISK_RULE_LABEL } from '@/components/curator/insight';
import { RULE_LIMITS, rulesDefaults, rulesRequest, rulesSchema, type RulesFormValues } from '@/components/curator/rules-schema';
import { Button, ErrorState, Field, LoadingRegion, notify, NumberInput, PageHeader, Panel, RadioGroup, Skeleton } from '@/components/ui';
import { STUDENT_FORMS } from '@/components/contingent/labels';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { formatInstant } from '@/lib/date';
import { countLabel } from '@/lib/labels';

const FIELDS: ReadonlyArray<Path<RulesFormValues>> = ['warnHours', 'criticalHours', 'scope', 'averageBelow', 'twosMin', 'notCertifiedMin', 'absenceLevel'];
/** Поля сервера (`absenceWarnHours`, `risk.*`, …) → поля форми. */
const ALIASES: Readonly<Record<string, Path<RulesFormValues>>> = {
  ...RULES_FIELD_ALIASES,
  'risk.notCertifiedMin': 'notCertifiedMin',
  'risk.absenceLevel': 'absenceLevel',
};

const LEVEL_OPTIONS = [
  { value: 'WARN', label: 'Від першого порогу', description: 'Ризик, щойно студент зʼявляється в «Потребують уваги».' },
  { value: 'CRITICAL', label: 'Від другого порогу', description: 'Ризик лише тоді, коли години вже червоні.' },
] as const;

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

  // живий підрахунок: валідна чернетка через 400 мс після останньої зміни йде на перегляд (нічого не зберігає)
  const watched = useWatch({ control: form.control });
  const draft = useMemo<CuratorRuleSetRequest | null>(() => {
    const parsed = rulesSchema.safeParse(watched);
    return parsed.success ? rulesRequest(parsed.data, rules) : null;
  }, [watched, rules]);
  const debouncedDraft = useDebouncedValue(draft, 400);

  const numberField = (name: 'warnHours' | 'criticalHours' | 'averageBelow' | 'twosMin' | 'notCertifiedMin', limits: { min: number; max: number }, step = 1, precision = 0) => (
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
      <Panel title="Ризики" description="Студент у ризику, коли спрацювало хоч одне правило. Куратор бачить причину реченням.">
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          <Field
            label="Середній бал нижче"
            hint="За 5-бальною шкалою: оцінки 12-бальних журналів спершу перераховуються за таблицею рейтингу."
            error={errors.averageBelow?.message}
          >
            {numberField('averageBelow', RULE_LIMITS.average, 0.1, 1)}
          </Field>
          <Field label="Незадовільних оцінок від" hint="З однієї дисципліни." error={errors.twosMin?.message}>
            {numberField('twosMin', RULE_LIMITS.failing)}
          </Field>
          <Field label="Неатестацій «на» від" hint="З однієї дисципліни." error={errors.notCertifiedMin?.message}>
            {numberField('notCertifiedMin', RULE_LIMITS.failing)}
          </Field>
        </div>
        <div className="mt-5">
          <Controller
            control={form.control}
            name="absenceLevel"
            render={({ field }) => (
              <RadioGroup legend="Пропуски — ризик" value={field.value} onValueChange={field.onChange} options={LEVEL_OPTIONS} name={field.name} />
            )}
          />
        </div>
        <LiveCount draft={debouncedDraft} invalid={draft === null} />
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

/** Скільки студентів зачеплять правила зараз — по активних групах активного семестру. */
function LiveCount({ draft, invalid }: { draft: CuratorRuleSetRequest | null; invalid: boolean }) {
  const preview = useRulesPreview(draft);
  const data = preview.data;
  let text: string;
  if (invalid) text = 'Виправте значення, щоб побачити, кого зачеплять правила.';
  else if (preview.isError) text = 'Не вдалося порахувати. Правила все одно можна зберегти.';
  else if (!data) text = 'Рахуємо…';
  else if (data.students === 0) text = 'В активних групах ще немає студентів.';
  else {
    const parts = RISK_RULES.filter((rule) => (data.byRule[rule] ?? 0) > 0).map((rule) => `${RISK_RULE_LABEL[rule].toLocaleLowerCase('uk')} — ${data.byRule[rule]}`);
    text = `Зараз у ризику ${data.atRisk} з ${countLabel(data.students, STUDENT_FORMS)}${parts.length ? `: ${parts.join(', ')}` : ''}.`;
  }
  return (
    <div className="mt-6 border-t border-separator pt-4">
      <p aria-live="polite" className={invalid || preview.isError ? 'text-ui text-secondary text-pretty' : 'text-body font-semibold text-pretty text-primary'} data-testid="rules-live-count">
        {text}
      </p>
      {data && !invalid && !preview.isError ? (
        <p className="mt-1 text-caption text-muted">
          {`Груп: ${data.groups}${data.debtsKnown ? '' : ' · борги ще не рахуються'}${preview.isFetching ? ' · оновлюємо…' : ''}`}
        </p>
      ) : null}
    </div>
  );
}
