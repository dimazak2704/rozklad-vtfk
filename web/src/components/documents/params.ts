/** Перевірка параметрів звіту на клієнті: незаповнені обовʼязкові поля з українським повідомленням. */
import type { ReportCatalogEntryDto, ReportParamType, ReportParamValues } from '@/api/reports';

const REQUIRED_MESSAGE: Record<ReportParamType, string> = {
  GROUP: 'Оберіть групу.',
  TEACHER: 'Оберіть викладача.',
  STUDENT: 'Оберіть студента.',
  SEMESTER: 'Оберіть семестр.',
  DATE: 'Вкажіть дату.',
  MONTH: 'Вкажіть місяць.',
  TEXT: 'Заповніть поле.',
};

/** Помилки незаповнених обовʼязкових полів: `{ назва: повідомлення }`. */
export function requiredErrors(entry: Pick<ReportCatalogEntryDto, 'params'>, values: ReportParamValues): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const param of entry.params) {
    if (param.required && !(values[param.name] ?? '').trim()) errors[param.name] = REQUIRED_MESSAGE[param.type];
  }
  return errors;
}

