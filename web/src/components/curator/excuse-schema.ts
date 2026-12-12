import { z } from 'zod';
import type { CuratorExcuseDto, ExcuseKind, ExcuseRequest } from '@/api/curator';
import type { IsoDate, SemesterRef, Uuid } from '@/api/types';
import { compareIsoDates, isIsoDate } from '@/lib/date';

export const EXCUSE_KINDS = ['MEDICAL', 'FAMILY', 'OFFICIAL', 'OTHER'] as const satisfies readonly ExcuseKind[];
/** Межа core (`@Size(max = 500)`): примітка лише для куратора й адміністратора. */
export const EXCUSE_NOTE_MAX = 500;

export interface ExcuseFormValues {
  studentId: string;
  dateFrom: string;
  dateTo: string;
  kind: ExcuseKind;
  note: string;
}

/** Довідка в межах семестру (як перевіряє core), кінець не раніше за початок. */
export function excuseSchema(semester: Pick<SemesterRef, 'startsOn' | 'endsOn'>) {
  const inSemester = (value: string) =>
    !isIsoDate(value) || (compareIsoDates(value, semester.startsOn) >= 0 && compareIsoDates(value, semester.endsOn) <= 0);
  return z
    .object({
      studentId: z.string().min(1, 'Оберіть студента'),
      dateFrom: z.string().refine(isIsoDate, 'Вкажіть дату початку').refine(inSemester, 'Дата поза семестром'),
      dateTo: z.string().refine(isIsoDate, 'Вкажіть дату завершення').refine(inSemester, 'Дата поза семестром'),
      kind: z.enum(EXCUSE_KINDS, { error: 'Оберіть вид довідки' }),
      note: z.string().max(EXCUSE_NOTE_MAX, `Не більше ${EXCUSE_NOTE_MAX} символів`),
    })
    .refine((v) => !isIsoDate(v.dateFrom) || !isIsoDate(v.dateTo) || compareIsoDates(v.dateFrom, v.dateTo) <= 0, {
      path: ['dateTo'],
      message: 'Не раніше за початок',
    });
}

export function excuseDefaults(excuse: CuratorExcuseDto | null, studentId: Uuid | null, date: IsoDate | null): ExcuseFormValues {
  if (excuse) {
    return { studentId: excuse.student.id, dateFrom: excuse.dateFrom, dateTo: excuse.dateTo, kind: excuse.kind, note: excuse.note ?? '' };
  }
  return { studentId: studentId ?? '', dateFrom: date ?? '', dateTo: date ?? '', kind: 'MEDICAL', note: '' };
}

export function excuseRequest(values: ExcuseFormValues): ExcuseRequest {
  const note = values.note.trim();
  return { studentId: values.studentId, dateFrom: values.dateFrom, dateTo: values.dateTo, kind: values.kind, note: note ? note : null };
}
