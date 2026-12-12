import { useEffect, useId, useMemo, useState } from 'react';
import { entriesByKey, useControlPeriodComputation, useSaveControlPeriod } from '@/api/gradebook';
import { ApiError } from '@/api/errors';
import type {
  ControlPeriodComputationDto,
  ControlPeriodOverrideChange,
  ControlPeriodSkipReason,
  ControlPeriodSourceColumnDto,
  ControlPeriodStudentDto,
  GradebookDto,
  StudentRef,
  Uuid,
} from '@/api/types';
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  ErrorState,
  Field,
  LoadingRegion,
  notify,
  NumberInput,
  SegmentedControl,
  Skeleton,
  Textarea,
} from '@/components/ui';
import { cn } from '@/lib/cn';
import {
  breakdownText,
  computeControlPeriod,
  exclusionOf,
  EXCLUSION_LABEL,
  formatControlValue,
  MIN_GRADES_MAX,
  MIN_GRADES_MIN,
  overrideText,
  periodText,
  ROUNDING_HINT,
  byRosterOrder,
  ROUNDING_LABEL,
  rulesOf,
  rulesProblem,
  sameRules,
  SKIP_LABEL,
  SOURCE_KIND_LABEL,
  SOURCE_KINDS,
  sourceLabel,
  switchMode,
  toggleSource,
  type ControlPeriodResult,
  type ControlPeriodRules,
} from './control-period';
import { GRADE_SCALES, studentShort } from './grid-model';

/** Порядок груп пропущених клітинок у розкладі. */
const SKIP_REASONS: readonly ControlPeriodSkipReason[] = ['MARK_IGNORED', 'NO_VALUE'];

/** Найдовша причина свого значення КП (`journal_entry.override_reason`). */
export const OVERRIDE_REASON_MAX = 300;

export interface ControlPeriodDialogProps {
  /** Журнал (живий, з кешу): з нього оцінки для попереднього перегляду й імена студентів. */
  gradebook: GradebookDto;
  columnId: Uuid;
  /** Студент, чий розклад показати першим (відкрили з клітинки); null — відкрили зі стовпця. */
  studentId: Uuid | null;
  /** Причина для ADMIN: запитує її (`useGradebookWriter.withReason`) і викликає дію з нею. */
  withReason: (run: (reason: string | null) => void) => void;
  onClose: () => void;
}

/**
 * Розрахунок КП (ROADMAP 1-1b, J-01): як вийшло значення студента («4 = (5+4+3+4)/4 = 4,0 → 4»), з яких стовпців,
 * своє значення з причиною; для власника — які стовпці брати й як округлювати, з попереднім переглядом значень
 * усіх студентів до збереження. На телефоні це шторка знизу (Dialog < 768 px).
 */
export function ControlPeriodDialog({ gradebook, columnId, studentId, withReason, onClose }: ControlPeriodDialogProps) {
  const formId = useId();
  const query = useControlPeriodComputation(columnId);
  const [status, setStatus] = useState<EditorStatus>({ dirty: false, pending: false });
  const column = gradebook.columns.find((c) => c.id === columnId);
  const title = query.data ? `КП${query.data.number}` : (column?.shortTitle ?? 'КП');
  const editable = query.data?.editable === true;
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent
        size="lg"
        title={query.data ? `${title}: ${query.data.periodTitle}` : title}
        description={query.data ? `${periodText(query.data.startsOn, query.data.endsOn)}, середнє оцінок періоду` : undefined}
        footer={
          editable ? (
            <>
              <Button type="button" variant="secondary" onClick={onClose}>
                {status.dirty ? 'Скасувати' : 'Закрити'}
              </Button>
              <Button type="submit" form={formId} variant="primary" disabled={!status.dirty || status.pending}>
                {status.pending ? 'Зберігаємо…' : 'Зберегти'}
              </Button>
            </>
          ) : undefined
        }
      >
        {query.isError ? (
          <ErrorState title="Розрахунок КП не завантажено." error={query.error} onRetry={() => void query.refetch()} />
        ) : !query.data ? (
          <LoadingRegion label="Завантажуємо розрахунок КП…">
            <Skeleton className="h-24 w-full rounded-popover" />
            <Skeleton className="mt-3 h-48 w-full rounded-popover" />
          </LoadingRegion>
        ) : (
          <ControlPeriodEditor
            formId={formId}
            gradebook={gradebook}
            computation={query.data}
            focus={studentId}
            withReason={withReason}
            onStatus={setStatus}
            onClose={onClose}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Помилка свого значення: у кого й під яким полем. */
interface DraftError {
  studentId: Uuid;
  field: 'grade' | 'reason';
  message: string;
}

interface EditorStatus {
  dirty: boolean;
  pending: boolean;
}

interface EditorProps {
  formId: string;
  onStatus: (status: EditorStatus) => void;
  gradebook: GradebookDto;
  computation: ControlPeriodComputationDto;
  focus: Uuid | null;
  withReason: ControlPeriodDialogProps['withReason'];
  onClose: () => void;
}

/** Своє значення, яке викладач щойно набрав (ще не збережене): оцінка й причина; `remove` — прибрати збережене. */
interface Draft {
  grade: number | null;
  reason: string;
  remove: boolean;
}

function ControlPeriodEditor({ formId, onStatus, gradebook, computation, focus, withReason, onClose }: EditorProps) {
  const save = useSaveControlPeriod(gradebook.gradebook.id, computation.columnId);
  const [rules, setRules] = useState<ControlPeriodRules>(() => rulesOf(computation));
  const [drafts, setDrafts] = useState<ReadonlyMap<Uuid, Draft>>(new Map());
  // сервер віддає студентів у порядку id; показуємо в порядку журналу (номер у списку групи)
  const ordered = useMemo(() => byRosterOrder(computation.students, gradebook.students), [computation.students, gradebook.students]);
  const [selected, setSelected] = useState<Uuid | null>(() => focus ?? ordered.find((s) => s.used.length > 0)?.studentId ?? ordered[0]?.studentId ?? null);
  const [error, setError] = useState<string | null>(null);
  const [draftError, setDraftError] = useState<DraftError | null>(null);
  // з клітинки — спершу розклад студента, налаштування згорнуті; зі стовпця — налаштування видно одразу
  const [settingsOpen, setSettingsOpen] = useState(focus === null && computation.editable);

  const saved = useMemo(() => rulesOf(computation), [computation]);
  const bounds = { startsOn: computation.startsOn, endsOn: computation.endsOn };
  const entries = useMemo(() => entriesByKey(gradebook.entries), [gradebook.entries]);
  const marks = useMemo(() => new Map(gradebook.marks.map((m) => [m.id, m])), [gradebook.marks]);
  const names = useMemo(() => new Map(gradebook.students.map((row) => [row.student.id, row.student])), [gradebook.students]);
  const scale = GRADE_SCALES[computation.scale];
  const overridable = useMemo(() => new Set(computation.overridable), [computation.overridable]);
  const changedRules = !sameRules(rules, saved);

  // попередній перегляд: правила з форми, оцінки з журналу, свої значення — збережені або щойно набрані
  const sources = computation.columns.filter((c) => exclusionOf(rules, bounds, c) === null);
  const preview = useMemo(() => {
    const map = new Map<Uuid, ControlPeriodResult>();
    for (const student of computation.students) {
      const draft = drafts.get(student.studentId);
      const override = draft
        ? draft.remove
          ? null
          : draft.grade !== null && draft.reason.trim()
            ? { grade: draft.grade, reason: draft.reason.trim() }
            : student.override
        : student.override;
      map.set(student.studentId, computeControlPeriod({ rules, sources, studentId: student.studentId, entries, marks, override }));
    }
    return map;
    // sources залежать лише від rules і стовпців розрахунку
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rules, computation, drafts, entries, marks]);

  const columnsById = useMemo(() => new Map(computation.columns.map((c) => [c.id, c])), [computation.columns]);
  const dirty = changedRules || drafts.size > 0;
  const current = selected ? computation.students.find((s) => s.studentId === selected) : undefined;
  const currentResult = selected ? preview.get(selected) : undefined;
  const pending = save.isPending;
  useEffect(() => onStatus({ dirty, pending }), [dirty, pending, onStatus]);

  const setDraft = (studentId: Uuid, patch: Partial<Draft>) => {
    setDraftError(null);
    setDrafts((previous) => {
      const next = new Map(previous);
      next.set(studentId, { grade: null, reason: '', remove: false, ...previous.get(studentId), ...patch });
      return next;
    });
  };
  const dropDraft = (studentId: Uuid) => {
    setDraftError(null);
    setDrafts((previous) => {
      const next = new Map(previous);
      next.delete(studentId);
      return next;
    });
  };

  const overrideChanges = (): ControlPeriodOverrideChange[] | DraftError => {
    const changes: ControlPeriodOverrideChange[] = [];
    for (const [id, draft] of drafts) {
      const student = computation.students.find((s) => s.studentId === id);
      const baseVersion = student?.entryVersion ?? null;
      if (draft.remove) {
        changes.push({ studentId: id, grade: null, reason: null, baseVersion });
        continue;
      }
      const who = names.get(id);
      const name = who ? studentShort(who) : 'Студент';
      if (draft.grade === null) return { studentId: id, field: 'grade', message: `${name}: вкажіть своє значення або натисніть «Не змінювати».` };
      if (!draft.reason.trim()) return { studentId: id, field: 'reason', message: `${name}: своє значення КП ставлять лише з причиною.` };
      changes.push({ studentId: id, grade: draft.grade, reason: draft.reason.trim(), baseVersion });
    }
    return changes;
  };

  const submit = () => {
    const problem = changedRules ? rulesProblem(rules) : null;
    if (problem) {
      setSettingsOpen(true);
      setError(problem);
      return;
    }
    const overrides = overrideChanges();
    if (!Array.isArray(overrides)) {
      // показати студента, в якого помилка: його розклад і поле
      setSelected(overrides.studentId);
      setDraftError(overrides);
      return;
    }
    setError(null);
    const run = (reason: string | null) => {
      void (async () => {
        try {
          await save.mutateAsync({
            version: computation.version,
            mode: rules.mode,
            includeKinds: rules.includeKinds,
            rounding: rules.rounding,
            decimals: rules.decimals,
            minGrades: rules.minGrades,
            marked: rules.marked,
            overrides: overrides.length > 0 ? overrides : null,
            reason,
          });
          setDrafts(new Map());
          notify.success(`КП${computation.number} збережено`);
          onClose();
        } catch (failure) {
          if (failure instanceof ApiError && failure.isConflict) {
            setError('Розрахунок щойно змінив хтось інший. Значення нижче вже свіжі: перевірте їх і збережіть ще раз.');
            return;
          }
          if (failure instanceof ApiError && failure.code === 'OVERRIDE_REASON_REQUIRED') {
            setDraftError({ studentId: selected ?? '', field: 'reason', message: failure.message });
            return;
          }
          setError(failure instanceof Error ? failure.message : 'КП не збережено.');
        }
      })();
    };
    withReason(run);
  };

  const changedCount = computation.students.filter((s) => preview.get(s.studentId)?.value !== s.value).length;

  return (
    <form
      id={formId}
      noValidate
      className="flex flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      {current && currentResult ? (
        <Breakdown
          student={current}
          name={names.get(current.studentId)}
          result={currentResult}
          savedValue={current.value}
          rules={rules}
          columns={columnsById}
          canOverride={computation.editable && overridable.has(current.studentId)}
          draft={drafts.get(current.studentId)}
          scale={scale}
          onDraft={(patch) => setDraft(current.studentId, patch)}
          onDropDraft={() => dropDraft(current.studentId)}
          error={draftError && draftError.studentId === current.studentId ? draftError : null}
        />
      ) : null}

      {computation.detached ? (
        <p className="text-caption text-secondary">Періоду цього КП уже немає в календарі: стовпець лише для перегляду з останніми межами.</p>
      ) : null}

      {computation.editable ? (
        <section aria-labelledby={`${formId}-rules`} className="flex flex-col gap-3">
          <button
            type="button"
            id={`${formId}-rules`}
            aria-expanded={settingsOpen}
            onClick={() => setSettingsOpen((open) => !open)}
            className="flex min-h-11 items-center justify-between gap-3 rounded-control text-start text-ui font-[650] text-primary outline-none focus-visible:outline-2 focus-visible:outline-focus"
          >
            <span>Як рахувати</span>
            <span className="text-caption font-normal text-secondary">{settingsOpen ? 'Згорнути' : changedRules ? 'Змінено, не збережено' : 'Змінити'}</span>
          </button>
          {settingsOpen ? (
            <RulesForm
              rules={rules}
              columns={computation.columns}
              bounds={bounds}
              onChange={(next) => {
                setError(null);
                setRules(next);
              }}
            />
          ) : null}
        </section>
      ) : null}

      <section aria-label="Студенти" className="flex flex-col gap-2">
        <h3 className="text-ui font-[650] text-primary">
          Студенти{dirty && changedCount > 0 ? <span className="font-normal text-secondary"> · зміниться в {changedCount}</span> : null}
        </h3>
        <ul className="flex flex-col">
          {ordered.map((student) => {
            const result = preview.get(student.studentId);
            const who = names.get(student.studentId);
            const value = result ? valueText(result, rules.decimals) : '';
            const was = student.value === (result?.value ?? null) ? null : valueText(student, computation.decimals);
            return (
              <li key={student.studentId}>
                <button
                  type="button"
                  aria-current={student.studentId === selected ? 'true' : undefined}
                  onClick={() => setSelected(student.studentId)}
                  className={cn(
                    'flex min-h-11 w-full items-center gap-3 border-b border-separator px-2 text-start outline-none',
                    'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus',
                    student.studentId === selected ? 'bg-selected' : 'hover-fine:bg-hover',
                  )}
                >
                  <span className="min-w-0 flex-1 truncate text-ui text-primary">{who ? studentShort(who) : '—'}</span>
                  {was !== null && was !== value ? <span className="shrink-0 text-caption text-muted line-through figures">{was || '—'}</span> : null}
                  <span className={cn('w-10 shrink-0 text-end text-ui font-[650] figures', result?.status === 'TOO_FEW_GRADES' ? 'text-secondary' : 'text-primary')}>
                    {value || '—'}
                  </span>
                  {result?.status === 'OVERRIDDEN' ? <span className="w-12 shrink-0 text-caption text-change">своє</span> : <span className="w-12 shrink-0" />}
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      {error ? (
        <p role="alert" className="text-caption text-danger">
          {error}
        </p>
      ) : null}

    </form>
  );
}

/** Значення КП словами для списку: «4», «4,5», «н/а», «» (нічого рахувати). */
function valueText(result: Pick<ControlPeriodResult, 'value' | 'status'>, decimals: number): string {
  if (result.value !== null) return formatControlValue(result.value, decimals);
  return result.status === 'TOO_FEW_GRADES' ? 'н/а' : '';
}

interface BreakdownProps {
  student: ControlPeriodStudentDto;
  name: StudentRef | undefined;
  result: ControlPeriodResult;
  savedValue: number | null;
  rules: ControlPeriodRules;
  columns: ReadonlyMap<Uuid, ControlPeriodSourceColumnDto>;
  canOverride: boolean;
  draft: Draft | undefined;
  scale: { min: number; max: number };
  onDraft: (patch: Partial<Draft>) => void;
  onDropDraft: () => void;
  error: DraftError | null;
}

/**
 * «Як вийшло» одного студента: велике значення, формула, оцінки, що увійшли (і що пропущено), своє значення з
 * причиною. Це головне в розрахунку: викладач пояснює оцінку студентові, показавши цей блок.
 */
function Breakdown({ student, name, result, savedValue, rules, columns, canOverride, draft, scale, onDraft, onDropDraft, error }: BreakdownProps) {
  const formula = breakdownText(result, rules);
  const value = valueText(result, rules.decimals);
  const editing = draft !== undefined && !draft.remove;
  return (
    <section aria-label="Як вийшло значення" className="flex flex-col gap-3 rounded-popover bg-sunken px-4 py-3">
      <div className="flex items-start gap-4">
        <span aria-hidden="true" className="min-w-12 text-[2.25rem] leading-none font-[700] text-primary figures">
          {value || '—'}
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <p className="text-ui font-[650] text-primary">{name ? name.fullName : 'Студент'}</p>
          <p className="text-ui text-primary figures" data-testid="kp-formula">
            {formula}
          </p>
          {result.status === 'OVERRIDDEN' ? <p className="text-caption text-change">{overrideText(result, rules.decimals)}</p> : null}
          {savedValue !== result.value ? (
            <p className="text-caption text-secondary">Збережено зараз: {savedValue === null ? 'немає значення' : formatControlValue(savedValue, rules.decimals)}</p>
          ) : null}
        </div>
      </div>

      {result.used.length > 0 || result.skipped.length > 0 ? (
        <ul aria-label="Оцінки періоду" className="flex flex-wrap gap-x-4 gap-y-1 text-caption">
          {result.used.map((part) => {
            const column = columns.get(part.columnId);
            return (
              <li key={part.columnId} className="text-secondary">
                {column ? sourceLabel(column) : 'стовпець'}: <span className="font-[650] text-primary figures">{formatControlValue(part.value, Number.isInteger(part.value) ? 0 : 1)}</span>
              </li>
            );
          })}
          {SKIP_REASONS.map((reason) => {
            const parts = result.skipped.filter((part) => part.reason === reason);
            if (parts.length === 0) return null;
            const where = parts.map((part) => {
              const column = columns.get(part.columnId);
              return column ? sourceLabel(column) : 'стовпець';
            });
            return (
              <li key={reason} className="basis-full text-muted">
                Не враховано, {SKIP_LABEL[reason]}: {where.join(', ')}
              </li>
            );
          })}
        </ul>
      ) : null}

      {canOverride ? (
        editing ? (
          <div className="flex flex-col gap-3 border-t border-separator pt-3">
            <Field label="Своє значення" hint={`Ціле число від ${scale.min} до ${scale.max}.`} error={error?.field === 'grade' ? error.message : null}>
              <NumberInput value={draft.grade} onValueChange={(grade) => onDraft({ grade })} min={scale.min} max={scale.max} step={1} className="max-w-40" />
            </Field>
            <Field
              label="Причина"
              required
              hint={`Її видно в історії клітинки. Не більше ${OVERRIDE_REASON_MAX} символів.`}
              error={error?.field === 'reason' ? error.message : null}
            >
              <Textarea value={draft.reason} maxLength={OVERRIDE_REASON_MAX} rows={2} onChange={(event) => onDraft({ reason: event.target.value })} />
            </Field>
            <div>
              <Button type="button" size="sm" variant="ghost" onClick={onDropDraft}>
                Не змінювати
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2 border-t border-separator pt-3">
            {draft?.remove ? (
              <>
                <span className="text-caption text-secondary">Своє значення буде прибрано: знову видно розрахунок.</span>
                <Button type="button" size="sm" variant="ghost" onClick={onDropDraft}>
                  Лишити
                </Button>
              </>
            ) : (
              <>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => onDraft({ grade: student.override?.grade ?? null, reason: student.override?.reason ?? '', remove: false })}
                >
                  {student.override ? 'Змінити своє значення' : 'Поставити своє значення'}
                </Button>
                {student.override ? (
                  <Button type="button" size="sm" variant="ghost" onClick={() => onDraft({ remove: true })}>
                    Прибрати своє значення
                  </Button>
                ) : null}
              </>
            )}
          </div>
        )
      ) : null}
      {error && !editing ? (
        <p role="alert" className="text-caption text-danger">
          {error.message}
        </p>
      ) : null}
    </section>
  );
}

interface RulesFormProps {
  rules: ControlPeriodRules;
  columns: readonly ControlPeriodSourceColumnDto[];
  bounds: { startsOn: string; endsOn: string };
  onChange: (rules: ControlPeriodRules) => void;
}

/** Що брати й як округлювати; перелік стовпців — галочками, з поясненням, чому стовпець не береться. */
function RulesForm({ rules, columns, bounds, onChange }: RulesFormProps) {
  const minId = useId();
  const candidates = columns.filter((c) => c.kind !== 'CONTROL_PERIOD' && c.state !== 'HIDDEN');
  const inPeriod = candidates.filter((c) => c.date >= bounds.startsOn && c.date <= bounds.endsOn);
  const outside = candidates.filter((c) => !inPeriod.includes(c));
  const [showOutside, setShowOutside] = useState(() => outside.some((c) => exclusionOf(rules, bounds, c) === null));
  const problem = rulesProblem(rules);
  const row = (column: ControlPeriodSourceColumnDto) => {
    const exclusion = exclusionOf(rules, bounds, column);
    return (
      <li key={column.id}>
        <Checkbox
          checked={exclusion === null}
          onCheckedChange={(checked) => onChange(toggleSource(rules, bounds, column, checked === true))}
          label={<span className="figures">{sourceLabel(column)}</span>}
          description={exclusion ? EXCLUSION_LABEL[exclusion] : undefined}
        />
      </li>
    );
  };
  return (
    <div className="flex flex-col gap-4">
      <SegmentedControl
        aria-label="Які оцінки брати"
        size="sm"
        value={rules.mode}
        onValueChange={(mode) => onChange(switchMode(rules, bounds, columns, mode))}
        options={[
          { value: 'PERIOD_AUTO', label: 'Усі оцінки періоду' },
          { value: 'EXPLICIT', label: 'Лише позначені' },
        ]}
      />
      {rules.mode === 'PERIOD_AUTO' ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-caption text-secondary">Види стовпців</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {SOURCE_KINDS.map((kind) => (
              <Checkbox
                key={kind}
                checked={rules.includeKinds.includes(kind)}
                onCheckedChange={(checked) =>
                  onChange({ ...rules, includeKinds: checked === true ? [...rules.includeKinds, kind] : rules.includeKinds.filter((k) => k !== kind) })
                }
                label={SOURCE_KIND_LABEL[kind]}
              />
            ))}
          </div>
        </fieldset>
      ) : null}
      <div className="flex flex-col gap-2">
        <span className="text-caption text-secondary">Округлення · {ROUNDING_HINT[rules.rounding]}</span>
        <SegmentedControl
          aria-label="Округлення"
          size="sm"
          value={rules.rounding}
          onValueChange={(rounding) => onChange({ ...rules, rounding })}
          options={(['HALF_UP', 'FLOOR', 'CEIL'] as const).map((value) => ({ value, label: ROUNDING_LABEL[value] }))}
        />
      </div>
      <div className="flex flex-wrap items-start gap-x-6 gap-y-4">
        <div className="flex flex-col gap-2">
          <span className="text-caption text-secondary">Значення</span>
          <SegmentedControl
            aria-label="Знаків після коми"
            size="sm"
            value={String(rules.decimals)}
            onValueChange={(value) => onChange({ ...rules, decimals: Number(value) })}
            options={[
              { value: '0', label: 'Ціле' },
              { value: '1', label: 'З десятими' },
            ]}
          />
        </div>
        <div className="flex flex-col gap-2">
          <span id={`${minId}-label`} className="text-caption text-secondary">
            Найменше оцінок · менше — «н/а»
          </span>
          <NumberInput
            aria-labelledby={`${minId}-label`}
            size="sm"
            value={rules.minGrades}
            onValueChange={(value) => onChange({ ...rules, minGrades: Math.min(MIN_GRADES_MAX, Math.max(MIN_GRADES_MIN, value ?? MIN_GRADES_MIN)) })}
            min={MIN_GRADES_MIN}
            max={MIN_GRADES_MAX}
            step={1}
            className="max-w-32"
          />
        </div>
      </div>
      {problem ? <p className="text-caption text-danger">{problem}</p> : null}
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-caption text-secondary">Стовпці періоду</legend>
        {inPeriod.length > 0 ? <ul className="flex flex-col gap-2">{inPeriod.map(row)}</ul> : <p className="text-caption text-secondary">У періоді ще немає стовпців.</p>}
        {outside.length > 0 ? (
          <>
            <Button type="button" size="sm" variant="ghost" className="self-start" aria-expanded={showOutside} onClick={() => setShowOutside((open) => !open)}>
              {showOutside ? 'Сховати стовпці поза періодом' : `Додати стовпець поза періодом (${outside.length})`}
            </Button>
            {showOutside ? <ul className="flex flex-col gap-2">{outside.map(row)}</ul> : null}
          </>
        ) : null}
      </fieldset>
    </div>
  );
}
