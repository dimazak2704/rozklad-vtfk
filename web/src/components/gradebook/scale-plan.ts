/**
 * Шкала журналу в планах змін (OWNER-FEEDBACK D-F1): оцінка поза шкалою журналу не йде на сервер, а стає
 * перешкодою з поясненням — у редакторі під полем, у вставці й заповненні — у попередньому перегляді.
 * Сервер однаково перевіряє межі; це лише чесна підказка до запису, а не друга правда.
 */
import type { ChangePlan, GridSnapshot } from './editing';
import { columnLabel, gradeOutOfScale, studentShort, type GradeScaleRange } from './grid-model';

export function enforceScale(plan: ChangePlan, snapshot: GridSnapshot, range: GradeScaleRange | null): ChangePlan {
  if (!range) return plan;
  const changes: ChangePlan['changes'] = [];
  const problems = [...plan.problems];
  for (const change of plan.changes) {
    const reason = gradeOutOfScale(change.patch?.grade, range);
    if (!reason) {
      changes.push(change);
      continue;
    }
    const col = snapshot.columns.findIndex((column) => column.id === change.columnId);
    const rowIndex = snapshot.students.findIndex((row) => row.student.id === change.studentId);
    const column = snapshot.columns[col];
    const row = snapshot.students[rowIndex];
    problems.push({
      row: rowIndex + 1,
      col,
      cell: row && column ? `${studentShort(row.student)}, ${columnLabel(column)}` : 'Клітинка',
      text: String(change.patch?.grade ?? ''),
      reason,
    });
  }
  return { changes, problems };
}
