import { Lock } from 'lucide-react';
import { useId, useMemo, useState } from 'react';
import { isApiError } from '@/api/errors';
import { useSaveFinalFormula, type FinalControl, type FinalPreset, type FinalRounding, type FinalsDto } from '@/api/finals';
import type { GradebookDto, Uuid } from '@/api/types';
import { Button, Checkbox, Field, Input, notify, NumberInput, RadioGroup, SegmentedControl, Select } from '@/components/ui';
import { cn } from '@/lib/cn';
import {
  changedFinals,
  CONTROL_LABEL,
  DEFAULT_EXAM_WEIGHT,
  draftOf,
  effectiveOf,
  evenWeights,
  explanationText,
  FINAL_ROUNDING_LABEL,
  finalInputs,
  finalText,
  formulaEffective,
  formulaProblem,
  formulaText,
  KP_WEIGHT_MAX,
  numberText,
  PRESET_HINT,
  PRESET_LABEL,
  previewFinal,
  requestOf,
  sameDraft,
  type FinalFormulaDraft,
} from './finals';

const PRESETS: readonly FinalPreset[] = ['KP_AVERAGE', 'KP_WEIGHTED', 'GRADES_AVERAGE'];
const ROUNDINGS: readonly FinalRounding[] = ['HALF_UP', 'FLOOR', 'CEIL'];
const CONTROLS: readonly FinalControl[] = ['EXAM', 'CREDIT', 'NONE'];
/** Вибір контролю «як у навантаженні» (controlForm null). */
const FROM_LOAD = 'LOAD';
/** Скільки змінених студентів показати одразу (решта — «і ще N»). */
const PREVIEW_ROWS = 6;

export interface FinalFormulaEditorProps {
  gradebookId: Uuid;
  finals: FinalsDto;
  /** Журнал за весь семестр: з нього перегляд бере КП, іспит, середній бал, імена й роль. */
  book: GradebookDto;
}

/** «Середнє КП» → «середнє КП»: абревіатури лишаються великими. */
const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

/** «Зміниться в 3 студентів» — з відмінком. */
function changedText(count: number): string {
  const word = count % 10 === 1 && count % 100 !== 11 ? 'студента' : 'студентів';
  return `Зміниться в ${count} ${word}`;
}

/**
 * Формула підсумкової журналу (J-03, DEC-24): семестрова частина (КП порівну, КП з вагами, середній бал),
 * підсумковий контроль (з навантаження чи свій; з екзаменом — вага іспиту), округлення або «як у коледжі».
 * Нижче — що зміниться: студенти з іншою підсумковою і новий розрахунок словами, ще до збереження. Зберігається з
 * версією журналу; 409 — журнал щойно змінився, показуємо нову формулу.
 */
export function FinalFormulaEditor({ gradebookId, finals, book }: FinalFormulaEditorProps) {
  const formula = finals.state.formula;
  const scale = finals.state.scale;
  const save = useSaveFinalFormula(gradebookId);
  const saved = useMemo(() => draftOf(formula), [formula]);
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
  const inputs = useMemo(() => finalInputs(book), [book]);
  const kpNumbers = inputs.kps.map((kp) => kp.number);
  const role = book.gradebook.role;
  const closed = finals.state.closed;
  const editable = (role === 'OWNER' || role === 'ADMIN') && !closed;
  const needsReason = book.writeNeedsReason;
  const loadControl = formula.loadControl ?? 'NONE';
  const control = draft.inherit ? loadControl : (draft.controlForm ?? loadControl);
  const problem = formulaProblem(draft, kpNumbers, control);
  const unchanged = sameDraft(draft, saved, kpNumbers);
  const effective = problem ? null : effectiveOf(draft, formula);

  const preview = effective ? finals.finals.map((current) => previewFinal(effective, inputs, current, scale)) : null;
  const changed = preview ? changedFinals(finals.finals, preview) : new Set<Uuid>();
  const names = new Map(finals.students.map((s) => [s.id, s.shortName]));
  const before = new Map(finals.finals.map((s) => [s.studentId, s]));
  const changedRows = preview ? preview.filter((s) => changed.has(s.studentId)) : [];
  const sample = (preview ?? finals.finals).find((s) => s.status === 'COMPUTED' && s.terms.length > 1) ?? (preview ?? finals.finals).find((s) => s.status === 'COMPUTED');
  const weightTotal = kpNumbers.reduce((sum, n) => sum + (draft.weights[n] ?? 0), 0);

  const patch = (next: Partial<FinalFormulaDraft>) => {
    setError(null);
    setDraft((current) => ({ ...current, ...next }));
  };
  const pickPreset = (preset: FinalPreset) =>
    patch(preset === 'KP_WEIGHTED' && kpNumbers.every((n) => (draft.weights[n] ?? 0) === 0) ? { preset, weights: evenWeights(kpNumbers) } : { preset });

  const submit = async () => {
    if (problem || unchanged || (needsReason && !reason.trim())) return;
    setError(null);
    try {
      await save.mutateAsync(requestOf(draft, formula.version, kpNumbers, needsReason ? reason.trim() : null));
      notify.success(changed.size > 0 ? `Формулу збережено. ${changedText(changed.size).replace('Зміниться', 'Змінилась підсумкова')}.` : 'Формулу збережено');
      setReason('');
    } catch (failure) {
      if (isApiError(failure) && failure.isStaleData) {
        setError('Журнал щойно змінив хтось інший: нижче вже нова формула. Перевірте її й збережіть свою ще раз, якщо треба.');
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
      {closed ? (
        <p className="flex items-start gap-2 text-caption text-secondary">
          <Lock aria-hidden="true" className="mt-px size-4 shrink-0" />
          Відомість закрито: формулу вже не змінити. Відкрити відомість знову може адміністратор.
        </p>
      ) : !editable ? (
        <p className="text-caption text-secondary">Формулу цього журналу змінює його власник. Тут вона лише для перегляду.</p>
      ) : null}

      <fieldset disabled={!editable} data-formula-fields className="flex min-w-0 flex-col gap-5">
        <Checkbox
          checked={draft.inherit}
          onCheckedChange={(checked) => patch({ inherit: checked === true })}
          label="Як у коледжі"
          description={
            formula.scope === 'COLLEGE'
              ? `Типова формула коледжу: ${lowerFirst(formulaText(formulaEffective(formula)))}. Зміниться в коледжі — зміниться й тут.`
              : 'Журнал рахуватиме за типовою формулою коледжу й змінюватиметься разом з нею.'
          }
        />

        {!draft.inherit ? (
          <>
            <RadioGroup<FinalPreset>
              legend="Семестрова оцінка"
              value={draft.preset}
              onValueChange={pickPreset}
              options={PRESETS.map((preset) => ({ value: preset, label: PRESET_LABEL[preset], description: PRESET_HINT[preset] }))}
            />

            {draft.preset === 'KP_WEIGHTED' ? (
              <fieldset className="flex min-w-0 flex-col gap-3">
                <legend className="mb-1 text-ui font-[650] text-primary">Ваги КП</legend>
                {inputs.kps.length === 0 ? (
                  <p className="text-caption text-secondary">У журналі ще немає контрольних періодів: підсумкова братиме середній бал.</p>
                ) : (
                  <>
                    <div className="flex flex-wrap items-end gap-3">
                      {inputs.kps.map((kp) => {
                        const weight = draft.weights[kp.number] ?? 0;
                        const share = weightTotal > 0 && weight > 0 ? Math.round((weight / weightTotal) * 100) : 0;
                        return (
                          <Field key={kp.number} label={`КП${kp.number}`} hint={`${share}% підсумкової`} className="w-36">
                            <NumberInput
                              value={weight}
                              onValueChange={(value) => patch({ weights: { ...draft.weights, [kp.number]: value ?? 0 } })}
                              min={0}
                              max={KP_WEIGHT_MAX}
                              step={0.5}
                              precision={3}
                              decrementLabel={`Зменшити вагу КП${kp.number}`}
                              incrementLabel={`Збільшити вагу КП${kp.number}`}
                            />
                          </Field>
                        );
                      })}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <p className="min-w-0 flex-1 basis-56 text-caption text-secondary">Ваги відносні: 1 і 2 — це третина й дві третини. КП з вагою 0 не рахується.</p>
                      <Button type="button" variant="secondary" size="sm" onClick={() => patch({ weights: evenWeights(kpNumbers) })}>
                        Порівну
                      </Button>
                    </div>
                  </>
                )}
              </fieldset>
            ) : null}

            <div className="flex flex-col gap-3">
              <Field label="Підсумковий контроль" className="max-w-sm">
                <Select
                  value={draft.controlForm ?? FROM_LOAD}
                  onValueChange={(value) => patch({ controlForm: value === FROM_LOAD ? null : value })}
                  options={[
                    { value: FROM_LOAD, label: `Як у навантаженні: ${lowerFirst(CONTROL_LABEL[loadControl])}` },
                    ...CONTROLS.map((value) => ({ value, label: CONTROL_LABEL[value] })),
                  ]}
                />
              </Field>
              {control === 'EXAM' ? (
                <>
                  <Field label="Вага іспиту" hint={`Семестрова оцінка — решта: ${numberText(Math.max(0, 1 - draft.examWeight))}.`} className="w-44">
                    <NumberInput
                      value={draft.examWeight}
                      onValueChange={(value) => patch({ examWeight: value ?? DEFAULT_EXAM_WEIGHT })}
                      min={0.05}
                      max={1}
                      step={0.05}
                      precision={3}
                    />
                  </Field>
                  {inputs.examColumnId === null ? (
                    <p className="text-caption text-change">
                      У журналі ще немає стовпця екзамену: додайте його в журналі («Ще дії» → «Додати стовпець» → «Екзамен»), інакше підсумкової не буде й
                      відомість не закрити.
                    </p>
                  ) : null}
                </>
              ) : null}
            </div>

            <div className="flex flex-col gap-2">
              <span className="text-ui font-[650] text-primary">Округлення</span>
              <SegmentedControl<FinalRounding>
                aria-label="Округлення"
                size="sm"
                value={draft.rounding}
                onValueChange={(rounding) => patch({ rounding })}
                options={ROUNDINGS.map((rounding) => ({ value: rounding, label: FINAL_ROUNDING_LABEL[rounding] }))}
              />
            </div>
          </>
        ) : null}
      </fieldset>

      <section aria-labelledby={`${formId}-preview`} aria-live="polite" className="flex flex-col gap-3 rounded-panel border border-default bg-sunken p-4">
        <h3 id={`${formId}-preview`} className="text-ui font-[650] text-primary">
          {problem || !preview ? 'Що зміниться' : unchanged ? 'Так рахується зараз' : changed.size > 0 ? changedText(changed.size) : 'Підсумкові не зміняться'}
        </h3>
        {problem ? (
          <p role="alert" className="text-caption text-danger">
            {problem}
          </p>
        ) : !preview ? (
          <p className="text-caption text-secondary">Формулу коледжу покажемо, щойно збережете: тоді й буде видно нові підсумкові.</p>
        ) : unchanged || changedRows.length === 0 ? (
          sample ? (
            <p className="text-caption text-secondary">
              Наприклад, {names.get(sample.studentId) ?? 'студент'}: <span className="figures text-primary">{explanationText(sample)}</span>
            </p>
          ) : (
            <p className="text-caption text-secondary">Поки немає студента з усіма частинами формули: розрахунок зʼявиться, щойно будуть оцінки.</p>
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
                    <span className={cn('font-[750]', next.passed === false ? 'text-danger' : 'text-primary')}>{finalText(next)}</span>
                  </span>
                </span>
                <span className="text-caption text-secondary figures">{explanationText(next)}</span>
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
