import { RotateCcw } from 'lucide-react';
import { useMemo, type ReactNode } from 'react';
import { DEFAULT_WEIGHTS } from '@/api/generation';
import type { LoadProblemDto, PublicGroupDto, TimetableVersionDto, Uuid } from '@/api/types';
import { Button, Chip, Combobox, Field, Panel, SegmentedControl, Select } from '@/components/ui';
import { VERSION_STATUS_LABEL } from '@/components/timetable/model/labels';
import { groupDescription } from '@/lib/names';
import { countLabel } from '@/lib/labels';
import { validateForm, type GenerationFormState, type ScopeMode } from './model';
import { Disclosure } from '@/components/ui/Disclosure';
import { FIXED_RULES, PRIORITIES, PRIORITY_HINT, PRIORITY_LABEL, PRIORITY_RULES, SECTION_LABEL, changedPriorities, fridayRuleText, type RuleSection } from './priorities';
import { PrioritySelect } from './PrioritySelect';

const SECTIONS: readonly RuleSection[] = ['groups', 'teachers', 'whole'];

const NO_BASE = 'none';

/** «Без базової»: вибрані групи — з навантаження, а групи поза вибором core лишає, як в опублікованій версії. */
function noBaseHint(scope: GenerationFormState['scope']): string {
  return scope === 'all'
    ? 'Пари складаються з навантаження семестру.'
    : 'Пари вибраних груп складаються з навантаження семестру; решта груп стоїть, як в опублікованій версії.';
}

interface GenerationFormProps {
  form: GenerationFormState;
  onChange: (form: GenerationFormState) => void;
  groups: readonly PublicGroupDto[];
  versions: readonly TimetableVersionDto[];
  /** Задача вже йде — нову не запускаємо, форму блокуємо. */
  busy: boolean;
  /** Після спроби запуску — показати помилки полів. */
  submitted: boolean;
  /** Кнопка «Запустити генерацію» — наприкінці панелі, біля параметрів, до яких вона застосовується. */
  submit?: ReactNode;
  /** Заголовок панелі: «Параметри» або, поки задача йде, «Параметри запуску». */
  title?: string;
  /** 422 `GENERATION_LOAD_EXCEEDS_SLOTS`: що не вміщується в сітку — список біля кнопки запуску. */
  loadProblems?: readonly LoadProblemDto[];
  /** Налаштування «Максимум пар у пʼятницю» для рядка «Діє завжди»; невідоме — типове значення core. */
  fridayMaxPairs?: number;
}

/**
 * Параметри генерації: які групи, від якої версії, що важливіше. Ліміту часу немає: генерація зупиняється сама,
 * коли розклад перестає покращуватися. Пріоритети — лише справжні компроміси; правила коледжу, які діють завжди,
 * перелічено окремо без вибору. Пояснення рівнів — в одній розгортці «Що означають пріоритети?»; «Типові
 * пріоритети» повертає типові значення core.
 */
export function GenerationForm({
  form,
  onChange,
  groups,
  versions,
  busy,
  submitted,
  submit,
  title = 'Параметри',
  loadProblems = [],
  fridayMaxPairs,
}: GenerationFormProps) {
  const errors = submitted ? validateForm(form) : {};
  const groupOptions = useMemo(
    () =>
      groups.map((g) => ({ value: g.id, label: g.code, description: groupDescription(g), keywords: g.department ? [g.department] : [] })),
    [groups],
  );
  const groupsById = useMemo(() => new Map(groups.map((g) => [g.id, g])), [groups]);
  // загальне «Типові пріоритети» — коли хоч щось змінено
  const changes = changedPriorities(form.weights).length;
  const groupCount =
    form.scope === 'all'
      ? groups.length
      : form.scope === 'courses'
        ? groups.filter((g) => form.courses.includes(g.course)).length
        : form.groupIds.length;

  return (
    <Panel title={title}>
      <fieldset disabled={busy} className="@container/form flex min-w-0 flex-col gap-5">
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-3 text-ui">
            <span className="font-semibold text-primary">Вибір груп</span>
            <span className="text-secondary figures" aria-live="polite">{countLabel(groupCount, ['група', 'групи', 'груп'])}</span>
          </div>
          <SegmentedControl<ScopeMode>
            aria-label="Вибір груп"
            stretch
            value={form.scope}
            onValueChange={(scope) => onChange({ ...form, scope })}
            options={[
              { value: 'all', label: 'Усі', ariaLabel: 'Усі групи', disabled: busy },
              { value: 'courses', label: 'Курси', ariaLabel: 'Окремі курси', disabled: busy },
              { value: 'groups', label: 'Групи', ariaLabel: 'Окремі групи', disabled: busy },
            ]}
          />
          {form.scope === 'courses' ? (
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Курси">
              {[1, 2, 3, 4].map((course) => (
                <Chip
                  key={course}
                  selected={form.courses.includes(course)}
                  onToggle={() =>
                    onChange({
                      ...form,
                      courses: form.courses.includes(course) ? form.courses.filter((c) => c !== course) : [...form.courses, course].sort((a, b) => a - b),
                    })
                  }
                >
                  {course} курс
                </Chip>
              ))}
            </div>
          ) : null}
          {form.scope === 'groups' ? (
            <div className="flex flex-col gap-2">
              <Combobox
                aria-label="Додати групу"
                value={null}
                onValueChange={(id) => id && !form.groupIds.includes(id) && onChange({ ...form, groupIds: [...form.groupIds, id] })}
                options={groupOptions.filter((option) => !form.groupIds.includes(option.value))}
                placeholder="Додати групу…"
                searchPlaceholder="Код групи: 4КІ1"
              />
              {form.groupIds.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {form.groupIds.map((id: Uuid) => (
                    <Chip
                      key={id}
                      selected
                      onRemove={() =>
                        onChange({
                          ...form,
                          groupIds: form.groupIds.filter((g) => g !== id),
                        })
                      }
                      removeLabel={`Прибрати ${groupsById.get(id)?.code ?? 'групу'}`}
                    >
                      {groupsById.get(id)?.code ?? '—'}
                    </Chip>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
          {errors.scope ? <p role="alert" className="text-caption font-medium text-danger">{errors.scope}</p> : null}
          {form.scope !== 'all' && form.baseVersionId ? <p className="text-caption text-secondary">Решта груп збережуть базовий розклад.</p> : null}
        </div>

        <Field label="Базова версія" hint={form.baseVersionId ? undefined : noBaseHint(form.scope)}>
          <Select
            value={form.baseVersionId ?? NO_BASE}
            onValueChange={(value) =>
              onChange({
                ...form,
                baseVersionId: value === NO_BASE ? null : value,
              })
            }
            options={[
              ...versions.map((v) => ({
                value: v.id,
                label: v.name,
                description:
                  v.hardConflicts > 0 ? `${VERSION_STATUS_LABEL[v.status]}, конфліктів: ${v.hardConflicts}` : VERSION_STATUS_LABEL[v.status],
              })),
              { value: NO_BASE, label: 'Без базової — з навантаження' },
            ]}
          />
        </Field>

        <div className="flex flex-col gap-1 border-t border-separator pt-3">
          <Disclosure
            summary={<span>Пріоритети <span className="font-normal text-secondary">· {changes ? `змінено ${changes}` : 'типові'}</span></span>}
            contentClassName="flex flex-col gap-4 pb-3"
          >
            {changes ? (
              <Button
                size="sm"
                variant="ghost"
                className="self-start"
                onClick={() => onChange({ ...form, weights: { ...DEFAULT_WEIGHTS } })}
                iconStart={<RotateCcw aria-hidden="true" className="size-3.5" />}
              >
                Типові пріоритети
              </Button>
            ) : null}
            {SECTIONS.map((section) => (
              <div key={section} role="group" aria-labelledby={`priority-${section}`} className="flex flex-col gap-1.5">
                <span id={`priority-${section}`} className="text-caption font-[650] text-secondary">
                  {SECTION_LABEL[section]}
                </span>
                {PRIORITY_RULES.filter((rule) => rule.section === section).map((rule) => (
                  <PrioritySelect
                    key={rule.id}
                    rule={rule}
                    weights={form.weights}
                    disabled={busy}
                    onChange={(weights) => onChange({ ...form, weights })}
                  />
                ))}
              </div>
            ))}
            <Disclosure summary="Що означають пріоритети?" contentClassName="ps-5.5">
              <dl className="flex flex-col gap-2 text-caption">
                {PRIORITIES.map((priority) => (
                  <div key={priority}>
                    <dt className="font-[650] text-primary">{PRIORITY_LABEL[priority]}</dt>
                    <dd className="text-secondary">{PRIORITY_HINT[priority]}</dd>
                  </div>
                ))}
                {PRIORITY_RULES.map((rule) => (
                  <div key={rule.id}>
                    <dt className="font-[650] text-primary">{rule.label}</dt>
                    <dd className="text-secondary">{rule.hint}</dd>
                  </div>
                ))}
              </dl>
            </Disclosure>
          </Disclosure>
          <Disclosure summary="Правила коледжу">
            <ul aria-label="Діє завжди" className="flex list-disc flex-col gap-2 ps-5 text-ui text-secondary">
              {FIXED_RULES.map((rule) => (
                <li key={rule.id}>{rule.id === 'friday' ? fridayRuleText(fridayMaxPairs) : rule.text}</li>
              ))}
            </ul>
          </Disclosure>
        </div>
      </fieldset>
      {loadProblems.length > 0 ? (
        <section role="alert" aria-labelledby="load-problems-title" className="mt-5 flex flex-col gap-2 rounded-control border border-cancel bg-danger-subtle px-3 py-2.5">
          <h3 id="load-problems-title" className="text-ui font-[650] text-danger">
            Навантаження не вміщується в сітку занять
          </h3>
          <ul className="flex list-disc flex-col gap-1 ps-4 text-caption text-primary">
            {loadProblems.map((problem) => (
              <li key={`${problem.kind}|${problem.id}`}>{problem.message}</li>
            ))}
          </ul>
          <p className="text-caption text-secondary">Виправте навантаження, недоступність викладачів або аудиторії й запустіть ще раз.</p>
        </section>
      ) : null}
      {/* підвал панелі липне до низу екрана, поки панель видно: запуск поруч із параметрами й завжди на виду */}
      {submit ? (
        <div className="sticky bottom-0 z-10 -mx-5 mt-4 -mb-5 flex flex-col items-start gap-2 rounded-b-panel border-t border-separator bg-surface px-5 py-4">
          {submit}
          {!busy ? <p className="text-caption text-secondary">Нова чернетка не змінить опублікований розклад.</p> : null}
        </div>
      ) : null}
    </Panel>
  );
}
