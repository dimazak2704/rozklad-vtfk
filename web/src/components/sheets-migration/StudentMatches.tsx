import { Check } from 'lucide-react';
import { useMemo } from 'react';
import type { SheetsRosterStudentDto, SheetsStudentRowDto } from '@/api/sheets-migration';
import type { Uuid } from '@/api/types';
import { Button, Combobox, type ComboboxOption } from '@/components/ui';
import { cn } from '@/lib/cn';
import { countLabel } from '@/lib/labels';
import { rowDecision, STUDENT_FORMS, studentSections, type WizardOverrides } from './wizard-model';

interface StudentMatchesProps {
  students: readonly SheetsStudentRowDto[];
  roster: readonly SheetsRosterStudentDto[];
  overrides: WizardOverrides;
  onStudent: (row: number, studentId: Uuid | null) => void;
  disabled?: boolean;
}

/**
 * «Студенти»: the rows the teacher decides first (a likely match to confirm, a name not in the group), then the
 * sure matches folded away, repeated rows and roster students the sheet does not have.
 */
export function StudentMatches({ students, roster, overrides, onStudent, disabled }: StudentMatchesProps) {
  const sections = studentSections({ students, roster }, overrides);
  const names = useMemo(() => new Map(roster.map((s) => [s.id, s.name])), [roster]);

  return (
    <div className="flex flex-col gap-6">
      {sections.attention.length > 0 ? (
        <ul aria-label="Рядки, які треба вирішити" className="flex flex-col divide-y divide-separator rounded-panel border border-default bg-surface">
          {sections.attention.map((row) => (
            <AttentionRow key={row.row} row={row} roster={roster} names={names} overrides={overrides} onStudent={onStudent} disabled={disabled} />
          ))}
        </ul>
      ) : (
        <p className="text-body text-secondary">Усіх студентів зіставлено напевно.</p>
      )}

      {sections.sure.length > 0 ? (
        <details className="group rounded-panel border border-default bg-surface">
          <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 rounded-panel px-4 py-3 text-ui font-[650] text-primary hover-fine:bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus [&::-webkit-details-marker]:hidden">
            <span>
              {sections.attention.length > 0 ? 'Ще ' : ''}
              {countLabel(sections.sure.length, STUDENT_FORMS)} — збіг напевно
            </span>
            <span aria-hidden="true" className="text-muted transition-transform duration-150 group-open:rotate-90">
              ›
            </span>
          </summary>
          <ul className="flex flex-col border-t border-separator px-4 py-2">
            {sections.sure.map((row) => (
              <li key={row.row} className="flex flex-col gap-0.5 py-1.5 sm:flex-row sm:items-baseline sm:gap-3">
                <span className="figures w-10 shrink-0 text-caption text-muted">р. {row.row}</span>
                <span className="min-w-0 text-ui text-primary">{row.studentId ? names.get(row.studentId) : row.name}</span>
                {row.studentId && names.get(row.studentId)?.startsWith(row.name) ? null : <span className="text-caption text-secondary">у таблиці «{row.name}»</span>}
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      {sections.merged.length > 0 || sections.absent.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          {sections.merged.map((row) => (
            <p key={row.row} className="text-ui text-secondary">
              Рядок {row.row} повторює рядок {row.mergedInto}: його значення доповнять порожні клітинки першого.
            </p>
          ))}
          {sections.absent.length > 0 ? (
            <p className="text-ui text-pretty text-secondary">
              У таблиці немає: {sections.absent.map((s) => s.name).join(', ')}. Їхні клітинки в журналі не зміняться.
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

interface AttentionRowProps {
  row: SheetsStudentRowDto;
  roster: readonly SheetsRosterStudentDto[];
  names: ReadonlyMap<Uuid, string>;
  overrides: WizardOverrides;
  onStudent: (row: number, studentId: Uuid | null) => void;
  disabled?: boolean;
}

function AttentionRow({ row, roster, names, overrides, onStudent, disabled }: AttentionRowProps) {
  const { decision, studentId } = rowDecision(row, overrides);
  const suggestion = row.studentId ? names.get(row.studentId) : undefined;
  const options = useMemo<ComboboxOption[]>(() => {
    const first = new Set(row.candidates);
    const sorted = [...roster].sort((a, b) => Number(first.has(b.id)) - Number(first.has(a.id)));
    return sorted.map((s) => ({ value: s.id, label: s.name, description: first.has(s.id) ? 'схоже ім’я' : undefined }));
  }, [roster, row.candidates]);

  const sentence =
    decision === 'confirm'
      ? `Схоже на ${suggestion ?? 'студента групи'}. Підтвердьте або виберіть іншого.`
      : decision === 'missing'
        ? 'Такого студента в групі немає. Виберіть, кому належить рядок, або залиште його.'
        : decision === 'skipped'
          ? 'Рядок не переносимо.'
          : `Переносимо як ${studentId ? names.get(studentId) : 'вибраного студента'}.`;

  return (
    <li className="flex flex-col gap-3 px-4 py-3 md:flex-row md:items-center md:gap-4">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-baseline gap-2">
          <span className="figures shrink-0 text-caption text-muted">р. {row.row}</span>
          <span className="truncate text-cell text-primary">«{row.name}»</span>
        </span>
        <span className={cn('text-caption text-pretty', decision === 'confirm' ? 'text-change' : decision === 'missing' ? 'text-cancel' : 'text-secondary')}>{sentence}</span>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center md:w-[26rem] md:shrink-0">
        {decision === 'confirm' && row.studentId ? (
          <Button variant="secondary" iconStart={<Check aria-hidden="true" className="size-4" />} onClick={() => onStudent(row.row, row.studentId)} disabled={disabled} className="sm:shrink-0">
            Так, це {suggestion?.split(' ')[0] ?? 'він'}
          </Button>
        ) : null}
        <Combobox
          value={decision === 'confirm' || decision === 'missing' ? null : studentId}
          onValueChange={(value) => onStudent(row.row, value)}
          options={options}
          placeholder={decision === 'confirm' ? 'Інший студент' : decision === 'skipped' || decision === 'missing' ? 'Виберіть студента' : 'Студент'}
          searchPlaceholder="Прізвище"
          emptyText="Такого студента в групі немає"
          clearable
          disabled={disabled}
          className="min-w-0 flex-1"
          aria-label={`Студент для рядка ${row.row} «${row.name}»`}
        />
      </div>
    </li>
  );
}
