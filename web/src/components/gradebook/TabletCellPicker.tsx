import { useMemo } from 'react';
import { entriesByKey, entryKey } from '@/api/gradebook';
import type { GradebookColumnDto, GradebookDto, GradebookStudentDto, Uuid } from '@/api/types';
import { MarkPickerSheet } from '@/components/attendance/MarkPickerSheet';
import { useCellWrite, type CellWriter } from './cell-write';
import { cellValueOf } from './editing';
import { columnLabel, gradeScaleOf, scaleText } from './grid-model';

/** Клітинка, до якої торкнулися; `open: false` — шторка доїжджає вниз, клітинка ще потрібна для заголовка. */
export interface TappedCell {
  columnId: Uuid;
  studentId: Uuid;
  open: boolean;
}

export interface TabletCellPickerProps {
  gradebook: GradebookDto;
  columns: readonly GradebookColumnDto[];
  students: readonly GradebookStudentDto[];
  cell: TappedCell | null;
  onClose: () => void;
  writer: CellWriter;
  onHistory: (cell: { columnId: Uuid; studentId: Uuid }) => void;
}

/**
 * Дотик до клітинки сітки на планшеті (J-09, 3-1b): та сама шторка, що на телефоні — великі клавіші оцінок шкали,
 * позначки, мітка, коментар, історія. Пише записувач сітки (джерело GRID), зі сповіщенням «Скасувати».
 */
export function TabletCellPicker({ gradebook, columns, students, cell, onClose, writer, onHistory }: TabletCellPickerProps) {
  const write = useCellWrite(gradebook, writer, 'GRID');
  const scale = gradeScaleOf(gradebook);
  const row = cell ? students.find((s) => s.student.id === cell.studentId) : undefined;
  const column = cell ? columns.find((c) => c.id === cell.columnId) : undefined;
  const entries = useMemo(() => entriesByKey(gradebook.entries), [gradebook.entries]);
  const marks = useMemo(() => new Map(gradebook.marks.map((m) => [m.id, m])), [gradebook.marks]);
  if (!row || !column) return null;
  return (
    <MarkPickerSheet
      open={Boolean(cell?.open)}
      onOpenChange={(open) => (open ? undefined : onClose())}
      studentName={row.student.fullName}
      marks={gradebook.marks}
      cell={{
        description: `${columnLabel(column)}${scale ? ` · шкала ${scaleText(scale)}` : ''}`,
        value: cellValueOf(entries.get(entryKey(column.id, row.student.id)), marks),
        scale,
        labels: gradebook.labels,
        onChange: (patch) => void write(row, column, patch),
        onHistory: () => onHistory({ columnId: column.id, studentId: row.student.id }),
      }}
    />
  );
}
