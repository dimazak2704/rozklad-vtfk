import { zodResolver } from '@hookform/resolvers/zod';
import { useEffect, useState } from 'react';
import { Controller, useForm, useWatch, type Path } from 'react-hook-form';
import { z } from 'zod';
import { useSaveClassroomSettings, type ClassroomProvider, type ClassroomSettingsDto, type ClassroomSettingsRequest } from '@/api/classroom';
import { isApiError } from '@/api/errors';
import { applyServerErrors } from '@/components/catalog/forms';
import { FormAlert } from '@/components/catalog/FormParts';
import { Button, Field, Input, notify, Panel, RadioGroup, Switch } from '@/components/ui';
import { formatInstant } from '@/lib/date';
import {
  COURSE_NAME_MAX,
  currentYears,
  PLACEHOLDER_LABEL,
  PROVIDER_HINT,
  PROVIDER_LABEL,
  renderTemplate,
  TEMPLATE_PLACEHOLDERS,
  templateProblem,
  type TemplateValues,
} from './model';

const PROVIDERS: readonly ClassroomProvider[] = ['FAKE', 'DOMAIN', 'TEACHER'];
/** Значення радіо «як на сервері» (Radix не приймає порожній рядок як значення пункту). */
const SERVER = 'SERVER';

const schema = z.object({
  nameTemplate: z.string().superRefine((value, ctx) => {
    const problem = templateProblem(value);
    if (problem) ctx.addIssue({ code: 'custom', message: problem });
  }),
  sectionTemplate: z.string().superRefine((value, ctx) => {
    const problem = templateProblem(value, { required: false });
    if (problem) ctx.addIssue({ code: 'custom', message: problem });
  }),
  addCurator: z.boolean(),
  provider: z.enum(['SERVER', 'FAKE', 'DOMAIN', 'TEACHER']),
});
type FormValues = z.infer<typeof schema>;
const FIELDS: ReadonlyArray<Path<FormValues>> = ['nameTemplate', 'sectionTemplate', 'addCurator', 'provider'];

const defaults = (settings: ClassroomSettingsDto): FormValues => ({
  nameTemplate: settings.nameTemplate,
  sectionTemplate: settings.sectionTemplate,
  addCurator: settings.addCurator,
  provider: settings.providerOverride ?? SERVER,
});

const request = (values: FormValues, version: number): ClassroomSettingsRequest => ({
  nameTemplate: values.nameTemplate.trim(),
  sectionTemplate: values.sectionTemplate.trim(),
  addCurator: values.addCurator,
  provider: values.provider === SERVER ? null : values.provider,
  version,
});

/** Значення для живого прикладу: справжня дисципліна й група коледжу. */
const SAMPLE: Omit<TemplateValues, 'years'> = {
  discipline: 'Сучасні технології проєктування',
  group: '4КІ1',
};

/**
 * Налаштування класів коледжу: шаблон назви й розділу з живим прикладом, чи додавати куратора співвикладачем, спосіб
 * підключення. Один рядок з версією: чужа зміна між читанням і збереженням — пояснення й свіжі значення.
 */
export function ClassroomSettingsForm({ settings }: { settings: ClassroomSettingsDto }) {
  const save = useSaveClassroomSettings();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: defaults(settings),
    mode: 'onChange',
  });
  const { errors, isDirty } = form.formState;

  useEffect(() => {
    if (!form.formState.isDirty) form.reset(defaults(settings));
  }, [settings, form]);

  const values = useWatch({ control: form.control });
  const sample: TemplateValues = { ...SAMPLE, years: currentYears() };
  const nameOk = templateProblem(values.nameTemplate ?? '') === null;
  const exampleName = nameOk ? renderTemplate(values.nameTemplate ?? '', sample) : null;
  const sectionOk = templateProblem(values.sectionTemplate ?? '', { required: false }) === null;
  const exampleSection = sectionOk ? renderTemplate(values.sectionTemplate ?? '', sample) : null;

  const submit = form.handleSubmit(async (formValues) => {
    setFormError(null);
    try {
      const saved = await save.mutateAsync(request(formValues, settings.version));
      form.reset(defaults(saved));
      notify.success('Налаштування класів збережено');
    } catch (error) {
      if (isApiError(error) && error.status === 409) {
        setFormError('Налаштування вже змінив інший адміністратор. Ми показали його значення — перевірте й збережіть ще раз.');
        form.reset(undefined, { keepValues: false });
      } else {
        setFormError(applyServerErrors(error, form.setError, FIELDS));
      }
    }
  });

  const placeholders = TEMPLATE_PLACEHOLDERS.map((p) => `{${p}} — ${PLACEHOLDER_LABEL[p]}`).join(', ');

  return (
    <form noValidate onSubmit={(event) => void submit(event)} className="flex max-w-3xl flex-col gap-8">
      <FormAlert message={formError} />
      <Panel title="Назва нового класу">
        <div className="flex flex-col gap-5">
          <Field label="Шаблон назви" hint={`Заготовки: ${placeholders}.`} error={errors.nameTemplate?.message}>
            <Input {...form.register('nameTemplate')} autoComplete="off" spellCheck={false} />
          </Field>
          <Field label="Розділ класу" hint="Рядок під назвою в Google Classroom; можна лишити порожнім." error={errors.sectionTemplate?.message}>
            <Input {...form.register('sectionTemplate')} autoComplete="off" spellCheck={false} />
          </Field>
          <div className="flex flex-col gap-1 border-t border-separator pt-4" aria-live="polite" data-testid="template-example">
            <span className="text-caption font-[650] text-secondary">Так виглядатиме клас</span>
            {exampleName ? (
              <>
                <span className="text-body font-semibold text-pretty break-words text-primary">{exampleName}</span>
                {exampleSection ? <span className="text-ui text-secondary">{exampleSection}</span> : null}
                {exampleName.length > COURSE_NAME_MAX ? (
                  <span className="text-caption text-danger">{`Google обріже назву до ${COURSE_NAME_MAX} символів.`}</span>
                ) : null}
              </>
            ) : (
              <span className="text-ui text-muted">Виправте шаблон, щоб побачити приклад.</span>
            )}
          </div>
        </div>
      </Panel>

      <Panel title="Куратор і підключення">
        <div className="flex flex-col gap-6">
          <Controller
            control={form.control}
            name="addCurator"
            render={({ field }) => (
              <Switch
                checked={field.value}
                onCheckedChange={field.onChange}
                label="Додавати куратора групи співвикладачем"
                description="Через Workspace коледжу куратора додано одразу, з власним доступом викладача — він отримає запрошення."
              />
            )}
          />
          <Controller
            control={form.control}
            name="provider"
            render={({ field }) => (
              <RadioGroup
                legend="Спосіб підключення"
                name={field.name}
                value={field.value}
                onValueChange={field.onChange}
                options={[
                  {
                    value: SERVER,
                    label: `Як налаштовано на сервері (зараз: ${PROVIDER_LABEL[settings.configuredProvider]})`,
                  },
                  ...PROVIDERS.map((provider) => {
                    const ready = settings.providers.some((p) => p.provider === provider && p.ready);
                    return {
                      value: provider,
                      label: PROVIDER_LABEL[provider],
                      description: ready ? PROVIDER_HINT[provider] : `${PROVIDER_HINT[provider]} Не налаштовано на сервері.`,
                      disabled: !ready,
                    };
                  }),
                ]}
              />
            )}
          />
        </div>
      </Panel>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="primary" loading={save.isPending} loadingLabel="Зберігаємо" disabled={!isDirty}>
          Зберегти
        </Button>
        {isDirty ? (
          <Button variant="secondary" onClick={() => form.reset(defaults(settings))} disabled={save.isPending}>
            Скасувати
          </Button>
        ) : settings.updatedAt ? (
          <span className="text-caption text-muted">
            Змінено {formatInstant(settings.updatedAt)}
            {settings.updatedBy ? `, ${settings.updatedBy}` : ''}
          </span>
        ) : (
          <span className="text-caption text-muted">Типові значення коледжу.</span>
        )}
      </div>
    </form>
  );
}
