/** Описи звітів про пропуски (3-4a) без клієнта API: їх читає і сторінка, і мок каталогу документів. */
import type { ReportCatalogEntryDto } from './reports';

/**
 * Опис звіту `group-absences` (як `AbsenceMonthlyBuilder.DEFINITION`): сторінка формує документ без каталогу —
 * група й місяць їй відомі.
 */
export const GROUP_ABSENCES_REPORT: ReportCatalogEntryDto = {
  kind: 'group-absences',
  title: 'Пропуски групи',
  description: 'Години пропусків кожного студента групи за місяць чи період: за дисциплінами, поважні й неповажні.',
  scope: 'GROUP',
  formats: ['xlsx', 'docx', 'pdf'],
  params: [
    { name: 'groupId', type: 'GROUP', required: true, label: 'Група' },
    { name: 'from', type: 'DATE', required: false, label: 'З' },
    { name: 'to', type: 'DATE', required: false, label: 'По' },
  ],
  async: false,
};

/** Звіт `department-absences` (лише адміністратор, у фоні): групи за відділеннями й студенти з неповажними. */
export const DEPARTMENT_ABSENCES_REPORT: ReportCatalogEntryDto = {
  kind: 'department-absences',
  title: 'Пропуски за відділеннями',
  description: 'Години пропусків груп за місяць за відділеннями й студенти з неповажними пропусками.',
  scope: 'COLLEGE',
  formats: ['xlsx', 'docx', 'pdf'],
  params: [{ name: 'month', type: 'MONTH', required: false, label: 'Місяць' }],
  async: true,
};
