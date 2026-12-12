// Опис звіту без мережевого клієнта: його імпортує й мок-каталог звітів (без побічних ефектів модуля).
import type { ReportCatalogEntryDto } from './reports';

/**
 * Опис звіту `teacher-timesheet` (як `TeacherTimesheetBuilder.DEFINITION`): сторінка формує документ без
 * каталогу, бо параметри їй відомі — місяць сторінки й сам викладач.
 */
export const TIMESHEET_REPORT: ReportCatalogEntryDto = {
  kind: 'teacher-timesheet',
  title: 'Табель викладача',
  description: 'Години, проведені викладачем за місяць, по днях і групах, як в обліку годин.',
  scope: 'TEACHER',
  formats: ['xlsx', 'docx', 'pdf'],
  params: [
    { name: 'teacherId', type: 'TEACHER', required: false, label: 'Викладач' },
    { name: 'month', type: 'MONTH', required: false, label: 'Місяць' },
  ],
  async: false,
};
