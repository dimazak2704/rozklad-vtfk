import { Lock } from 'lucide-react';
import { useId, useMemo, useState } from 'react';
import { isApiError } from '@/api/errors';
import { useSaveFinalFormula, type FinalPreset, type FinalRounding, type FinalsDto } from '@/api/finals';
import type { GradebookStudentDto, Uuid } from '@/api/types';
import { Button, Checkbox, Field, Input, NumberInput, notify, RadioGroup, SegmentedControl } from '@/components/ui';
import { cn } from '@/lib/cn';
import {
  changedFinals,
  collegeEffective,
  computeFinal,
  draftOf,
  effectiveOf,
  evenWeights,
  explanationText,
  FINAL_ROUNDING_LABEL,
  finalText,
  formulaProblem,
  numberText,
  PRESET_HINT,
  PRESET_LABEL,
  requestOf,
  sameDraft,
  type FinalFormulaDraft,
} from './finals';
import { GRADE_SCALES } from './grid-model';

const PRESETS: readonly FinalPreset[] = ['KP_AVERAGE', 'WEIGHTED', 'EXAM', 'CREDIT'];
const ROUNDINGS: readonly FinalRounding[] = ['HALF_UP', 'FLOOR', 'CEIL'];
/** Скільки змінених студентів показати одразу (решта — «і ще N»). */
const PREVIEW_ROWS = 6;

export interface FinalFormulaEditorProps {
  finals: FinalsDto;
  /** Студенти журналу (імена для попереднього перегляду). */
  students: readonly GradebookStudentDto[];
}

/** «Середнє КП, округлення до найближчого» — формула коледжу одним реченням. */
function collegeText(finals: FinalsDto): string {
  const college = finals.formula.college;
  const effective = collegeEffective(college, finals.scale);
  if (effective.preset === 'CREDIT') return `${PRESET_LABEL.CREDIT.toLowerCase()}, поріг ${numberText(effective.creditThreshold)}`;
  const base = PRESET_LABEL[effective.preset];
  const shares = effective.preset === 'EXAM' ? ` (${numberText(effective.semesterWeight)} + ${numberText(effective.examWeight)})` : '';
  return `${base.charAt(0).toLowerCase()}${base.slice(1)}${shares}, округлення ${FINAL_ROUNDING_LABEL[effective.rounding].toLowerCase()}`;
}

/** «зміниться в 3 студентів» — з відмінком. */
function changedText(count: number): string {
  const tail = count % 100;
  const last = count % 10;
  const word = last === 1 && tail !== 11 ? 'студента' : 'студентів';
  return `Зміниться в ${count} ${word}`;
}

/**
 * Формула підсумкової журналу (J-03, DEC-24): пресет, ваги КП чи частки екзамену, поріг заліку, округлення або
 * «як у коледжі». Нижче — що зміниться: студенти з іншою підсумковою і новий розрахунок словами, ще до збереження.
 * Зберігається з версією; 409 — формулу щойно змінили, показуємо нову.
 */
export function FinalFormulaEditor({ finals, students }: FinalFormulaEditorProps) {
  const formula = finals.formula;
  const save = useSaveFinalFormula(finals.gradebookId);
  const saved = useMemo(() => draftOf(formula, finals.scale), [formula, finals.scale]);
  const [draft, setDraft] = useState<FinalFormulaDraft>(saved);
  // нова версія на сервері (збережено, змінили в іншій вкладці, 409) — чернетка стає тим, що там тепер
  const [version, setVersion] = useState(formula.version);
  if (version !== formula.version) {
    setVersion(formula.version);
    setDraft(saved);
  }
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const formId = useId();
  const kpSources = finals.sources.filter((s) => s.kind === 'CONTROL_PERIOD');
  const kpIds = kpSources.map((s) => s.columnId);
  const hasExam = finals.sources.some((s) => s.kind === 'EXAM');
  const range = GRADE_SCALES[finals.scale];
  const editable = formula.editable;
  const problem = formulaProblem(draft, kpIds, finals.scale);
  const unchanged = sameDraft(draft, saved, kpIds);
  const needsReason = formula.writeNeedsReason;

  const effective = effectiveOf(draft, formula.college, finals.scale);
  // компілятор React мемоізує сам: тут лише розрахунок для попереднього перегляду
  const preview = problem ? null : finals.students.map((s) => computeFinal(effective, finals.sources, s.studentId, finals.scale));
  const changed = preview ? changedFinals(finals.students, preview) : new Set<Uuid>();
  const names = new Map(students.map((row) => [row.student.id, row.student.shortName]));
  const before = new Map(finals.students.map((s) => [s.studentId, s]));
  const changedRows = preview ? preview.filter((s) => changed.has(s.studentId)) : [];
  const sample = preview?.find((s) => s.status === 'COMPUTED');

  const patch = (next: Partial<FinalFormulaDraft>) => {
    setError(null);
    setDraft((current) => ({ ...current, ...next }));
  };
  const pickPreset = (preset: FinalPreset) =>
    patch(preset === 'WEIGHTED' && kpIds.every((id) => (draft.weights[id] ?? 0) === 0) ? { preset, weights: evenWeights(kpIds) } : { preset });

  const submit = async () => {
    if (problem || unchanged || (needsReason && !reason.trim())) return;
    setError(null);
    try {
      await save.mutateAsync(requestOf(draft, formula.version, kpIds, needsReason ? reason.trim() : null));
      notify.success(changed.size > 0 ? `Формулу збережено. ${changedText(changed.size).replace('Зміниться', 'Змінилась підсумкова')}.` : 'Формулу збережено');
      setReason('');
    } catch (failure) {
      if (isApiError(failure) && failure.isStaleData) {
        setError('Формулу щойно змінив хтось інший: нижче вже нова. Перевірте її й збережіть свою ще раз, якщо треба.');
      } else if (isApiError(failure) && (failure.status === 400 || failure.status === 409)) {
        setError(Object.values(failure.fieldErrors())[0] ?? failure.message);
      } else {
        notify.error(failure, 'Формулу не збережено');
      }
    }
  };

  return (
    <form
      id={formId}
      noValidate
      className="flex flex-col gap-6"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
      onKeyDown={(event) => {
        // Enter у полі ваги лише фіксує число (NumberInput): зберігає кнопка, коли видно, що зміниться
        if (event.key === 'Enter' && event.target instanceof HTMLInputElement && event.target.closest('[data-formula-fields]')) event.preventDefault();
      }}
    >
      {finals.closed ? (
        <p className="flex items-start gap-2 text-caption text-secondary">
          <Lock aria-hidden="true" className="mt-px size-4 shrink-0" />
          Відомість закрито: формулу вже не змінити. Відкрити відомість знову може адміністратор.
        </p>
      ) : !editable ? (
        <p className="text-caption text-secondary">Формулу цього журналу змінює його власник. Тут вона лише для перегляду.</p>
      ) : null}

      <fieldset disabled={!editable} data-formula-fields className="flex flex-col gap-5">
        <Checkbox
          checked={draft.useCollege}
          onCheckedChange={(checked) => patch({ useCollege: checked === true })}
          label="Як у коледжі"
          description={`Типова формула коледжу: ${collegeText(finals)}. Зміниться в коледжі — зміниться й тут.`}
        />

        {!draft.useCollege ? (
          <>
            <RadioGroup<FinalPreset>
              legend="Як рахувати"
              value={draft.preset}
              onValueChange={pickPreset}
              options={PRESETS.map((preset) => ({ value: preset, label: PRESET_LABEL[preset], description: PRESET_HINT[preset] }))}
            />

            {draft.preset === 'WEIGHTED' ? (
              <fieldset className="flex flex-col gap-3">
                <legend className="mb-1 text-ui font-[650] text-primary">Ваги КП</legend>
                {kpSources.length === 0 ? (
                  <p className="text-caption text-secondary">У журналі ще немає контрольних періодів.</p>
                ) : (
                  <div className="flex flex-wrap items-end gap-3">
                    {kpSources.map((source) => (
                      <Field key={source.columnId} label={source.label} className="w-32">
                        <NumberInput
                          value={draft.weights[source.columnId] ?? 0}
                          onValueChange={(value) => patch({ weights: { ...draft.weights, [source.columnId]: value ?? 0 } })}
                          min={0}
                          max={1}
                          step={0.05}
                          precision={2}
                          decrementLabel={`Зменшити вагу ${source.label}`}
                          incrementLabel={`Збільшити вагу ${source.label}`}
                        />
                      </Field>
                    ))}
                    <Button type="button" variant="ghost" size="sm" onClick={() => patch({ weights: evenWeights(kpIds) })}>
                      Порівну
                    </Button>
                  </div>
                )}
              </fieldset>
            ) : null}

            {draft.preset === 'EXAM' ? (
              <fieldset className="flex flex-col gap-3">
                <legend className="mb-1 text-ui font-[650] text-primary">Частки</legend>
                <div className="flex flex-wrap gap-3">
                  <Field label="Семестр (середнє КП)" className="w-44">
                    <NumberInput
                      value={draft.semesterWeight}
                      onValueChange={(value) => patch({ semesterWeight: value ?? 0, examWeight: value === null ? draft.examWeight : Math.round((1 - value) * 100) / 100 })}
                      min={0}
                      max={1}
                      step={0.05}
                      precision={2}
                    />
                  </Field>
                  <Field label="Екзамен" className="w-44">
                    <NumberInput
                      value={draft.examWeight}
                      onValueChange={(value) => patch({ examWeight: value ?? 0, semesterWeight: value === null ? draft.semesterWeight : Math.round((1 - value) * 100) / 100 })}
                      min={0}
                      max={1}
                      step={0.05}
                      precision={2}
                    />
                  </Field>
                </div>
                {!hasExam ? (
                  <p className="text-caption text-change">
                    У журналі ще немає стовпця екзамену: додайте його в журналі («Ще дії» → «Додати стовпець» → «Екзамен»), інакше відомість не закрити.
                  </p>
                ) : null}
              </fieldset>
            ) : null}

            {draft.preset === 'CREDIT' ? (
              <Field label="Поріг «зар»" hint={`Середнє КП від цього числа — «зар». Шкала журналу ${range.min}–${range.max}.`} className="max-w-56">
                <NumberInput
                  value={draft.creditThreshold}
                  onValueChange={(value) => patch({ creditThreshold: value ?? range.min })}
                  min={range.min}
                  max={range.max}
                  step={finals.scale === 'HUNDRED' ? 1 : 0.5}
                  precision={1}
                />
              </Field>
            ) : (
              <div className="flex flex-col gap-2">
                <span id={`${formId}-rounding`} className="text-ui font-[650] text-primary">
                  Округлення
                </span>
                <SegmentedControl<FinalRounding>
                  aria-label="Округлення"
                  size="sm"
                  value={draft.rounding}
                  onValueChange={(rounding) => patch({ rounding })}
                  options={ROUNDINGS.map((rounding) => ({ value: rounding, label: FINAL_ROUNDING_LABEL[rounding] }))}
                />
              </div>
            )}
          </>
        ) : null}
      </fieldset>

      <section aria-labelledby={`${formId}-preview`} className="flex flex-col gap-3 rounded-panel border border-default bg-sunken p-4" aria-live="polite">
        <h3 id={`${formId}-preview`} className="text-ui font-[650] text-primary">
          {problem ? 'Що зміниться' : unchanged ? 'Так рахується зараз' : changed.size > 0 ? changedText(changed.size) : 'Підсумкові не зміняться'}
        </h3>
        {problem ? (
          <p role="alert" className="text-caption text-danger">
            {problem}
          </p>
        ) : unchanged || changedRows.length === 0 ? (
          sample ? (
            <p className="text-caption text-secondary">
              Наприклад, {names.get(sample.studentId) ?? 'студент'}: <span className="figures text-primary">{explanationText(sample, effective.preset === 'CREDIT' ? effective.creditThreshold : undefined)}</span>
            </p>
          ) : (
            <p className="text-caption text-secondary">Поки немає студента з усіма КП: розрахунок зʼявиться, щойно будуть оцінки.</p>
          )
        ) : (
          <ul aria-label="Студенти, у яких зміниться підсумкова" className="flex flex-col divide-y divide-separator">
            {changedRows.slice(0, PREVIEW_ROWS).map((next) => (
              <li key={next.studentId} className="flex flex-col gap-0.5 py-2">
                <span className="flex items-baseline justify-between gap-3 text-ui">
                  <span className="min-w-0 truncate text-primary">{names.get(next.studentId) ?? 'Студент'}</span>
                  <span className="shrink-0 figures">
                    <span className="text-muted line-through">{finalText(before.get(next.studentId))}</span>
                    <span aria-hidden="true" className="mx-1.5 text-muted">
                      →
                    </span>
                    <span className="sr-only"> стане </span>
                    <span className={cn('font-[750]', next.debt ? 'text-danger' : 'text-primary')}>{finalText(next)}</span>
                  </span>
                </span>
                <span className="text-caption text-secondary figures">{explanationText(next, effective.preset === 'CREDIT' ? effective.creditThreshold : undefined)}</span>
              </li>
            ))}
            {changedRows.length > PREVIEW_ROWS ? <li className="py-2 text-caption text-secondary">І ще {changedRows.length - PREVIEW_ROWS}.</li> : null}
          </ul>
        )}
      </section>

      {editable ? (
        <div className="flex flex-col gap-3">
          {needsReason && !unchanged ? (
            <Field label="Причина" required hint="Ви змінюєте формулу чужого журналу як адміністратор: причину побачать в історії журналу.">
              <Input value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} />
            </Field>
          ) : null}
          {error ? (
            <p role="alert" className="text-caption text-danger">
              {error}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="primary" disabled={unchanged || problem !== null || (needsReason && !reason.trim())} loading={save.isPending}>
              Зберегти формулу
            </Button>
            {!unchanged ? (
              <Button type="button" variant="secondary" onClick={() => setDraft(saved)}>
                Як було
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
    </form>
  );
}
