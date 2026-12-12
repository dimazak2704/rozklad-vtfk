import { useCallback, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import type { GradebookColumnDto, GradebookDto, GradebookStudentDto, Uuid } from '@/api/types';
import { entriesByKey, entryKey } from '@/api/gradebook';
import { MarkPickerSheet } from '@/components/attendance/MarkPickerSheet';
import { notify, SegmentedControl } from '@/components/ui';
import type { KyivClock } from '@/lib/date';
import { CellHistoryDrawer } from '../CellHistoryDrawer';
import { applyPatch, cellValueOf, sameValue, type CellPatch } from '../editing';
import { columnLabel, gradeScaleOf, isReadOnlyRole, scaleText } from '../grid-model';
import type { GradebookWriter } from '../useGradebookWriter';
import { PhoneColumnView } from './PhoneColumnView';
import { parsePhoneView, phoneBlocker, pickStudent, writeLabel, type PhoneView } from './phone-model';
import { useLanded } from './phone-hooks';
import type { CellShown } from './phone-shared';
import { PhoneStudentView } from './PhoneStudentView';

/** Що з записувача журналу потрібно телефону: той самий екземпляр, що в сторінки (спільні скасування й діалоги). */
export type PhoneWriter = Pick<GradebookWriter, 'write' | 'undo' | 'pendingKeys' | 'failedKeys' | 'reason'>;

export interface PhoneGradebookProps {
  gradebook: GradebookDto;
  columns: readonly GradebookColumnDto[];
  students: readonly GradebookStudentDto[];
  clock: Pick<KyivClock, 'date' | 'minutes'>;
  /** Індекс вибраного стовпця в `columns`. */
  index: number;
  onIndexChange: (index: number) => void;
  /** Тема пари з телефона (D-F3): є — під деталями пари кнопка «Вказати тему»; немає — тему лише видно. */
  onEditTopic?: ((column: GradebookColumnDto) => void) | undefined;
  /** Розрахунок КП: зі стовпця — studentId null, з рядка студента — його розклад (шторка знизу). */
  onControlPeriod?: ((column: GradebookColumnDto, studentId: Uuid | null) => void) | undefined;
  /**
   * Записувач журналу сторінки (`useGradebookWriter`): є — оцінки ставляться з телефона (джерело PHONE), з тим самим
   * скасуванням, конфліктами й причиною адміністратора, що й у сітці. Немає — журнал на телефоні лише для перегляду
   * (куратор, викладач-глядач). Роль, що лише дивиться, не пише й тоді, коли записувач передано.
   */
  writer?: PhoneWriter | undefined;
}

const VIEW_OPTIONS = [
  { value: 'col' as const, label: 'Стовпець' },
  { value: 'student' as const, label: 'Студент' },
];

/**
 * Журнал на телефоні (J-09): `?view=col` — один стовпець списком студентів, `?view=student&student=` — усі стовпці
 * одного студента. Дотик до клітинки відкриває шторку (оцінки шкали, позначки, мітка, коментар, історія); вибір
 * записується одразу тим самим записувачем, що й сітка, з джерелом PHONE і сповіщенням «Скасувати».
 */
export function PhoneGradebook({ gradebook, columns, students, clock, index, onIndexChange, onEditTopic, onControlPeriod, writer }: PhoneGradebookProps) {
  const [params, setParams] = useSearchParams();
  const view = parsePhoneView(params.get('view'));
  const studentParam = params.get('student');
  const scale = gradeScaleOf(gradebook);
  const canWrite = Boolean(writer) && !isReadOnlyRole(gradebook.gradebook.role);
  /** Відкрита шторка; після закриття клітинка лишається, поки шторка доїжджає вниз (без порожнього заголовка). */
  const [picking, setPicking] = useState<{ columnId: Uuid; studentId: Uuid; open: boolean } | null>(null);
  const [historyCell, setHistoryCell] = useState<{ columnId: Uuid; studentId: Uuid } | null>(null);

  const entries = useMemo(() => entriesByKey(gradebook.entries), [gradebook.entries]);
  const marks = useMemo(() => new Map(gradebook.marks.map((m) => [m.id, m])), [gradebook.marks]);
  const labels = useMemo(() => new Map(gradebook.labels.map((l) => [l.id, l])), [gradebook.labels]);
  const pendingKeys = writer?.pendingKeys;
  const failedKeys = writer?.failedKeys;
  const noKeys = useMemo(() => new Set<string>(), []);
  const landed = useLanded(pendingKeys ?? noKeys, failedKeys ?? noKeys);

  const setParam = useCallback(
    (patch: Record<string, string | null>) =>
      setParams(
        (previous) => {
          const next = new URLSearchParams(previous);
          for (const [name, value] of Object.entries(patch)) {
            if (value === null) next.delete(name);
            else next.set(name, value);
          }
          return next;
        },
        { replace: true },
      ),
    [setParams],
  );

  const shown = useCallback(
    (row: GradebookStudentDto, column: GradebookColumnDto): CellShown => {
      const key = entryKey(column.id, row.student.id);
      const entry = entries.get(key);
      return {
        entry,
        mark: entry?.markId ? marks.get(entry.markId) : undefined,
        label: entry?.labelId ? labels.get(entry.labelId) : undefined,
        pending: pendingKeys?.has(key) ?? false,
        failed: failedKeys?.has(key) ?? false,
      };
    },
    [entries, marks, labels, pendingKeys, failedKeys],
  );
  const blocker = useMemo(
    () => (canWrite ? (row: GradebookStudentDto, column: GradebookColumnDto) => phoneBlocker(row, column, gradebook.writeSubgroups) : undefined),
    [canWrite, gradebook.writeSubgroups],
  );

  const write = async (row: GradebookStudentDto, column: GradebookColumnDto, patch: CellPatch | null) => {
    if (!writer) return;
    const before = cellValueOf(entries.get(entryKey(column.id, row.student.id)), marks);
    const after = applyPatch(before, patch);
    if (sameValue(before, after)) return;
    const label = writeLabel(row.student.shortName, after);
    // порожнє значення — прибрати клітинку цілком (так само, як Delete у сітці)
    const result = await writer.write([{ columnId: column.id, studentId: row.student.id, patch: after === null ? null : patch }], { label, source: 'PHONE' });
    if (result !== 'ok') return;
    notify.undo(label, {
      id: 'gradebook-phone-write',
      onUndo: () => void writer.undo((step) => notify.info(`Скасовано: ${step}`, { id: 'gradebook-undo', duration: 3000 })),
    });
  };

  const student = view === 'student' ? pickStudent(students, studentParam) : undefined;
  const pickedRow = picking ? students.find((row) => row.student.id === picking.studentId) : undefined;
  const pickedColumn = picking ? columns.find((c) => c.id === picking.columnId) : undefined;
  const pickedValue = pickedRow && pickedColumn ? cellValueOf(entries.get(entryKey(pickedColumn.id, pickedRow.student.id)), marks) : null;

  return (
    <div className="flex flex-col gap-4">
      <SegmentedControl
        aria-label="Подання журналу"
        size="sm"
        stretch
        value={view}
        onValueChange={(next: PhoneView) =>
          setParam(next === 'student' ? { view: 'student', student: studentParam ?? students[0]?.student.id ?? null } : { view: null })
        }
        options={VIEW_OPTIONS}
      />

      {student ? (
        <PhoneStudentView
          gradebook={gradebook}
          columns={columns}
          students={students}
          clock={clock}
          scale={scale}
          student={student}
          onStudentChange={(id) => setParam({ student: id })}
          shown={shown}
          blocker={blocker}
          onOpenCell={(row, column) => setPicking({ columnId: column.id, studentId: row.student.id, open: true })}
          onControlPeriod={onControlPeriod}
          landed={landed}
        />
      ) : (
        <PhoneColumnView
          gradebook={gradebook}
          columns={columns}
          students={students}
          clock={clock}
          index={index}
          onIndexChange={onIndexChange}
          onEditTopic={onEditTopic}
          onControlPeriod={onControlPeriod}
          shown={shown}
          blocker={blocker}
          onOpenCell={(row, column) => setPicking({ columnId: column.id, studentId: row.student.id, open: true })}
          landed={landed}
          highlightStudentId={studentParam}
        />
      )}

      {canWrite ? (
        <MarkPickerSheet
          open={Boolean(picking?.open && pickedRow && pickedColumn)}
          onOpenChange={(open) => (open ? undefined : setPicking((current) => (current ? { ...current, open: false } : null)))}
          studentName={pickedRow?.student.fullName ?? ''}
          marks={gradebook.marks}
          cell={{
            description: pickedColumn ? `${columnLabel(pickedColumn)}${scale ? ` · шкала ${scaleText(scale)}` : ''}` : '',
            value: pickedValue,
            scale,
            labels: gradebook.labels,
            onChange: (patch) => {
              if (pickedRow && pickedColumn) void write(pickedRow, pickedColumn, patch);
            },
            onHistory: pickedRow && pickedColumn ? () => setHistoryCell({ columnId: pickedColumn.id, studentId: pickedRow.student.id }) : undefined,
            onStudent:
              view === 'col' && pickedRow ? () => setParam({ view: 'student', student: pickedRow.student.id }) : undefined,
          }}
        />
      ) : null}
      <CellHistoryDrawer
        gradebook={gradebook}
        cell={historyCell}
        today={clock.date}
        writable={Boolean(canWrite && historyCell && gradebook.columns.find((c) => c.id === historyCell.columnId)?.writable)}
        reason={writer?.reason ?? null}
        onClose={() => setHistoryCell(null)}
      />
    </div>
  );
}
