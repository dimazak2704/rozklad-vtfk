/**
 * Підписи й чисті правила контингенту для адмінки студентів (docs/modules/contingent.md). Правила історії тут
 * лише підказують, які дії пропонувати: остаточно кожну зміну перевіряє сервер (422 з поясненням).
 */
import type {
  IsoDate,
  MembershipAction,
  MembershipDto,
  MembershipEndReason,
  MembershipReason,
  StudentDto,
  StudentFunding,
  StudentRequest,
  StudentStatus,
  SubgroupAssignmentDto,
  Uuid,
} from '@/api/types';
import { compareIsoDates, formatNumericDate } from '@/lib/date';

export const STUDENT_FORMS = ['студент', 'студенти', 'студентів'] as const;

export const STATUS_LABEL: Record<StudentStatus, string> = {
  STUDYING: 'Навчається',
  ACADEMIC_LEAVE: 'Академвідпустка',
  EXPELLED: 'Відраховано',
  GRADUATED: 'Випускник',
  NOT_ENROLLED: 'Не зараховано',
};

export const FUNDING_LABEL: Record<StudentFunding, string> = {
  REGIONAL_ORDER: 'Бюджет',
  CONTRACT: 'Контракт',
  OTHER: 'Інше',
};

export const FUNDINGS: readonly StudentFunding[] = ['REGIONAL_ORDER', 'CONTRACT', 'OTHER'];

const REASON_LABEL: Record<MembershipReason, string> = {
  ENROLL: 'зарахування',
  TRANSFER: 'переведення',
  PROMOTION: 'перехід на наступний курс',
  RETURN: 'поновлення',
};

const END_REASON_LABEL: Record<MembershipEndReason, string> = {
  TRANSFER: 'переведено',
  PROMOTION: 'перейшов на наступний курс',
  LEAVE: 'академвідпустка',
  EXPEL: 'відраховано',
  GRADUATE: 'випуск',
};

export const ACTION_LABEL: Record<MembershipAction, string> = {
  ENROLL: 'Зарахувати в групу',
  TRANSFER: 'Перевести в іншу групу',
  LEAVE: 'Оформити академвідпустку',
  EXPEL: 'Відрахувати',
  RETURN: 'Поновити',
};

/** Підпис дати в діалозі: дата — перший день нового стану. */
export const ACTION_DATE_LABEL: Record<MembershipAction, string> = {
  ENROLL: 'Навчається з',
  TRANSFER: 'У новій групі з',
  LEAVE: 'У відпустці з',
  EXPEL: 'Відраховано з',
  RETURN: 'Знову навчається з',
};

/** Запис у журналі дій після зміни. */
export const ACTION_DONE: Record<MembershipAction, string> = {
  ENROLL: 'Зараховано',
  TRANSFER: 'Переведено',
  LEAVE: 'Оформлено академвідпустку',
  EXPEL: 'Відраховано',
  RETURN: 'Поновлено',
};

export function needsGroup(action: MembershipAction): boolean {
  return action === 'ENROLL' || action === 'TRANSFER' || action === 'RETURN';
}

/**
 * Які зміни пропонувати за станом на сьогодні: той, хто навчається, — переведення, відпустка, відрахування;
 * після відпустки чи відрахування — поновлення; без історії — зарахування. Випуск ще не реалізовано.
 */
export function actionsFor(status: StudentStatus): MembershipAction[] {
  switch (status) {
    case 'STUDYING':
      return ['TRANSFER', 'LEAVE', 'EXPEL'];
    case 'ACADEMIC_LEAVE':
    case 'EXPELLED':
      return ['RETURN'];
    case 'NOT_ENROLLED':
      return ['ENROLL'];
    case 'GRADUATED':
      return [];
  }
}

const order = (orderRef: string | null) => (orderRef ? `, наказ ${orderRef}` : '');

/** «з 05.10.2026 · переведення, наказ № 214-к» */
export function membershipStart(m: MembershipDto): string {
  return `з ${formatNumericDate(m.validFrom)} · ${REASON_LABEL[m.reason]}${order(m.orderRef)}`;
}

/** «по 01.11.2026 · академвідпустка, наказ № 240-к» або null, якщо період ще триває. */
export function membershipEnd(m: MembershipDto): string | null {
  if (!m.validTo) return null;
  return `по ${formatNumericDate(m.validTo)}${m.endReason ? ` · ${END_REASON_LABEL[m.endReason]}` : ''}${order(m.endOrderRef)}`;
}

/** Історія від найновішого періоду. */
export function newestFirst<T extends { validFrom: IsoDate }>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => compareIsoDates(b.validFrom, a.validFrom));
}

const covers = (row: SubgroupAssignmentDto, date: IsoDate) =>
  compareIsoDates(row.validFrom, date) <= 0 && (row.validTo === null || compareIsoDates(date, row.validTo) <= 0);

/**
 * Підгрупа студента на дату, як `Subgroups.resolve` у core: рядок дисципліни перемагає типовий. `disciplineId`
 * null — лише типовий поділ. null — студент поза поділом.
 */
export function subgroupOn(rows: readonly SubgroupAssignmentDto[], studentId: Uuid, disciplineId: Uuid | null, date: IsoDate): number | null {
  let fallback: number | null = null;
  for (const row of rows) {
    if (row.studentId !== studentId || !covers(row, date)) continue;
    if (disciplineId !== null && row.discipline?.id === disciplineId) return row.subgroupNumber;
    if (row.discipline === null) fallback = row.subgroupNumber;
  }
  return fallback;
}

/** Тіло PUT студента без null у `version` — як чекає журнал дій (`trackSavedRecord`). */
export type StudentBody = Omit<StudentRequest, 'version'> & { version?: number };

/** Тіло PUT зі студента (для «Скасувати» в журналі). */
export function studentRequest(student: StudentDto): StudentBody {
  return {
    lastName: student.lastName,
    firstName: student.firstName,
    middleName: student.middleName,
    recordBookNo: student.recordBookNo,
    email: student.email,
    needsReview: student.needsReview,
    note: student.note,
  };
}
