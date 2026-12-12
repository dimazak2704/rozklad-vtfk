import { ChevronDown, RotateCcw } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { RatingConversion, RatingScheme } from '@/api/rating';
import { Field, IconButton, NumberInput } from '@/components/ui';
import { cn } from '@/lib/cn';
import { countLabel } from '@/lib/labels';
import { rankCandidates, type RatingRanking, type RatingRow } from './calculator';
import { formatDecimal, toFixed, type Fraction } from './decimal';
import { ALLOTMENT_LABEL, coefficientText, EXCLUSION_LABEL, termGrade } from './labels';
import {
  markChoices,
  markText,
  markValue,
  parseMark,
  SAMPLE_DISCIPLINES,
  SAMPLE_STUDENTS,
  toCandidates,
  type SampleMark,
  type SampleStudent,
} from './sample';

const PLACE_FORMS = ['місце', 'місця', 'місць'] as const;
const STUDENT_FORMS = ['студента', 'студентів', 'студентів'] as const;

export interface LiveSampleProps {
  scheme: RatingScheme;
  conversion: RatingConversion;
  /** The draft has problems: the sample waits instead of counting a formula the server would refuse. */
  invalid: boolean;
}

/** A score for the list: the formula's decimals, Ukrainian comma (79,2 → «79,20» with 2 decimals). */
function scoreText(value: Fraction, decimals: number): string {
  return toFixed(value, decimals).replace('.', ',');
}

/**
 * The live sample: five generated students ranked by the formula being edited. A tap unfolds how the score came
 * out, and the grades and extra points there are editable, so the admin sees one change move the whole list.
 */
export function LiveSample({ scheme, conversion, invalid }: LiveSampleProps) {
  const [students, setStudents] = useState<readonly SampleStudent[]>(SAMPLE_STUDENTS);
  const [open, setOpen] = useState<string | null>(null);

  const ranking = useMemo<RatingRanking | null>(() => {
    if (invalid) return null;
    try {
      return rankCandidates(scheme, conversion, toCandidates(students));
    } catch {
      return null;
    }
  }, [scheme, conversion, students, invalid]);

  const moved = useMovedRows(ranking);
  const edited = students !== SAMPLE_STUDENTS;
  const byId = new Map(students.map((s) => [s.id, s]));

  const update = (id: string, patch: (student: SampleStudent) => SampleStudent) =>
    setStudents((list) => list.map((s) => (s.id === id ? patch(s) : s)));

  return (
    <section aria-labelledby="rating-sample-title" className="flex min-w-0 flex-col gap-3 rounded-panel border border-default bg-surface p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h3 id="rating-sample-title" className="text-heading font-bold text-primary">
            Приклад списку
          </h3>
          <p className="text-caption text-secondary text-pretty" aria-live="polite">
            {ranking
              ? `${countLabel(ranking.limits.scholarship, PLACE_FORMS)} зі стипендією на ${countLabel(ranking.limits.base, STUDENT_FORMS)}. Торкніться імені, щоб побачити, як вийшов бал.`
              : 'Виправте формулу — приклад порахується знову.'}
          </p>
        </div>
        {edited ? (
          <IconButton
            label="Повернути оцінки прикладу"
            icon={<RotateCcw aria-hidden="true" className="size-4" />}
            onClick={() => setStudents(SAMPLE_STUDENTS)}
          />
        ) : null}
      </div>

      {ranking ? (
        <ol className="flex flex-col divide-y divide-[var(--border-color-separator)]" aria-label="Рейтинг прикладу">
          {ranking.rows.map((row) => {
            const student = byId.get(row.score.studentId)!;
            return (
              <SampleRow
                key={student.id}
                row={row}
                student={student}
                decimals={scheme.decimals}
                expanded={open === student.id}
                moved={moved.get(student.id)}
                onToggle={() => setOpen((current) => (current === student.id ? null : student.id))}
                onMark={(disciplineId, mark) => update(student.id, (s) => ({ ...s, marks: { ...s.marks, [disciplineId]: mark } }))}
                onExtra={(extraPoints) => update(student.id, (s) => ({ ...s, extraPoints }))}
              />
            );
          })}
        </ol>
      ) : null}
    </section>
  );
}

/** Rows whose place changed since the last ranking get a counter, so their wash replays once per move. */
function useMovedRows(ranking: RatingRanking | null): Map<string, number> {
  const previous = useRef<Map<string, number | null> | null>(null);
  const [moved, setMoved] = useState<Map<string, number>>(new Map());
  useEffect(() => {
    if (!ranking) return;
    const places = new Map(ranking.rows.map((row, index) => [row.score.studentId, row.place ?? -index - 1]));
    const before = previous.current;
    previous.current = places;
    if (!before) return;
    const changed = [...places].filter(([id, place]) => before.get(id) !== place).map(([id]) => id);
    if (changed.length === 0) return;
    setMoved((current) => {
      const next = new Map(current);
      for (const id of changed) next.set(id, (next.get(id) ?? 0) + 1);
      return next;
    });
  }, [ranking]);
  return moved;
}

function rowStatus(row: RatingRow): string {
  if (row.score.exclusions.length > 0) return `Не в рейтингу: ${row.score.exclusions.map((e) => EXCLUSION_LABEL[e]).join(', ')}`;
  const allotment = ALLOTMENT_LABEL[row.allotment];
  const tied = row.tied ? 'рівний бал із сусідом' : null;
  return [allotment, tied].filter(Boolean).join(', ') || 'Без стипендії';
}

function SampleRow({
  row,
  student,
  decimals,
  expanded,
  moved,
  onToggle,
  onMark,
  onExtra,
}: {
  row: RatingRow;
  student: SampleStudent;
  decimals: number;
  expanded: boolean;
  moved: number | undefined;
  onToggle: () => void;
  onMark: (disciplineId: string, mark: SampleMark) => void;
  onExtra: (value: number) => void;
}) {
  const panelId = `rating-sample-${student.id}`;
  const out = row.place === null;
  return (
    <li className="relative isolate">
      {moved ? <span key={moved} aria-hidden="true" className="anim-arrive pointer-events-none absolute inset-0 rounded-popover" /> : null}
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={panelId}
        onClick={onToggle}
        className="flex min-h-14 w-full items-center gap-3 rounded-popover px-1 py-2 text-start hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus"
      >
        <span className={cn('w-6 shrink-0 text-end figures text-ui', out ? 'text-muted' : 'text-primary')} aria-label={out ? 'Без місця' : `${row.place} місце`}>
          {out ? '—' : row.place}
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-cell font-[650] text-primary">{student.name}</span>
          <span className={cn('text-caption text-pretty', row.allotment !== 'NONE' ? 'text-accent' : 'text-secondary')}>{rowStatus(row)}</span>
        </span>
        <span className={cn('figures text-ui font-[600]', out ? 'text-secondary' : 'text-primary')}>{scoreText(row.score.total, decimals)}</span>
        <ChevronDown aria-hidden="true" className={cn('size-4 shrink-0 text-secondary transition-transform duration-200 motion-reduce:transition-none', expanded && 'rotate-180')} />
      </button>
      <div id={panelId} hidden={!expanded} className="anim-reveal pb-4 ps-9 pe-1">
        {expanded ? <Explanation row={row} student={student} onMark={onMark} onExtra={onExtra} /> : null}
      </div>
    </li>
  );
}

/** «Як вийшов бал»: each discipline with its grade (editable), the average, the academic part, extra points. */
function Explanation({
  row,
  student,
  onMark,
  onExtra,
}: {
  row: RatingRow;
  student: SampleStudent;
  onMark: (disciplineId: string, mark: SampleMark) => void;
  onExtra: (value: number) => void;
}) {
  const { score } = row;
  const terms = new Map(score.terms.map((t) => [t.disciplineId, t]));
  return (
    <div className="flex flex-col gap-3">
      <ul className="flex flex-col gap-2">
        {SAMPLE_DISCIPLINES.map((discipline) => {
          const term = terms.get(discipline.id)!;
          const mark = student.marks[discipline.id] ?? 'MISSING';
          const selectId = `${student.id}-${discipline.id}`;
          return (
            <li key={discipline.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5">
              <label htmlFor={selectId} className="truncate text-ui text-primary">
                {discipline.name}
              </label>
              <select
                id={selectId}
                value={markValue(mark)}
                onChange={(event) => onMark(discipline.id, parseMark(event.target.value))}
                className="h-11 min-w-20 rounded-control border border-control bg-surface px-2 figures text-ui text-primary hover:border-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
              >
                {markChoices(discipline.scale).map((choice) => (
                  <option key={markValue(choice)} value={markValue(choice)}>
                    {markText(choice)}
                  </option>
                ))}
              </select>
              <span className="col-span-2 text-caption text-secondary">
                {term.weighted
                  ? `${termGrade(term)} × ${coefficientText(term.coefficient)} = ${formatDecimal(term.weighted, 3)}`
                  : `${termGrade(term)}, коефіцієнт ${coefficientText(term.coefficient)}`}
                {discipline.scale === 'TWELVE' && term.note !== 'CONVERTED' ? ' (12-бальна шкала)' : ''}
              </span>
            </li>
          );
        })}
      </ul>
      <p className="text-caption text-primary text-pretty">
        {score.average
          ? `Середній ${formatDecimal(score.weightedSum, 3)} / ${formatDecimal(score.coefficientSum, 3)} = ${formatDecimal(score.average, 3)}, успішність ${formatDecimal(score.academic, 3)}.`
          : 'Немає оцінок, що рахуються в середньому.'}
      </p>
      <Field label="Додаткові бали" className="max-w-48">
        <NumberInput value={student.extraPoints} onValueChange={(v) => onExtra(Math.max(0, v ?? 0))} min={0} max={100} precision={2} />
      </Field>
      <p className="text-caption text-primary text-pretty">
        {`Додаткові: ${formatDecimal(score.extraApplied)}${score.extraRaw.n !== score.extraApplied.n || score.extraRaw.d !== score.extraApplied.d ? ` з ${formatDecimal(score.extraRaw)} (решта — лише для рівних балів)` : ''}. Разом ${formatDecimal(score.total, 3)}.`}
      </p>
    </div>
  );
}
