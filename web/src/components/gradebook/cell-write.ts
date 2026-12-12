import { useCallback, useMemo } from 'react';
import { entriesByKey, entryKey } from '@/api/gradebook';
import type { GradebookColumnDto, GradebookDto, GradebookEntrySource, GradebookStudentDto } from '@/api/types';
import { notify } from '@/components/ui';
import { applyPatch, cellValueOf, sameValue, type CellPatch } from './editing';
import { writeLabel } from './phone/phone-model';
import type { GradebookWriter } from './useGradebookWriter';

/** Що зі записувача потрібно шторці клітинки. */
export type CellWriter = Pick<GradebookWriter, 'write' | 'undo'>;

/**
 * Запис однієї клітинки зі шторки (телефон, дотик на планшеті): той самий записувач, що в сітки, одна дія
 * скасування й сповіщення «Скасувати». Порожнє значення прибирає клітинку цілком (як Delete у сітці).
 */
export function useCellWrite(gradebook: GradebookDto, writer: CellWriter | undefined, source: GradebookEntrySource) {
  const entries = useMemo(() => entriesByKey(gradebook.entries), [gradebook.entries]);
  const marks = useMemo(() => new Map(gradebook.marks.map((m) => [m.id, m])), [gradebook.marks]);
  return useCallback(
    async (row: GradebookStudentDto, column: GradebookColumnDto, patch: CellPatch | null) => {
      if (!writer) return;
      const before = cellValueOf(entries.get(entryKey(column.id, row.student.id)), marks);
      const after = applyPatch(before, patch);
      if (sameValue(before, after)) return;
      const label = writeLabel(row.student.shortName, after);
      const result = await writer.write([{ columnId: column.id, studentId: row.student.id, patch: after === null ? null : patch }], { label, source });
      if (result !== 'ok') return;
      notify.undo(label, {
        id: 'gradebook-cell-write',
        onUndo: () => void writer.undo((step) => notify.info(`Скасовано: ${step}`, { id: 'gradebook-undo', duration: 3000 })),
      });
    },
    [writer, entries, marks, source],
  );
}
