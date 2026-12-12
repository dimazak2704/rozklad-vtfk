/**
 * «Пропуски групи за місяць» (ROADMAP D-01, лейн 3-4a): години пропусків кожного студента групи за період — за
 * дисциплінами, поважні й неповажні. Рахує ядро (`reports/internal/AbsenceMonthlyBuilder`) за правилами журналу:
 * скасовані пари й «в» не рахуються, пара в кількох стовпцях — один раз, поважні — позначка з поважною причиною
 * або день довідки куратора (DEC-14).
 *
 * `GET /api/me/reports/absences?groupId&from&to` — куратор групи або адміністратор; `GET /api/admin/reports/absences`
 * — те саме для адміністратора. Документ тих самих даних — звіт `group-absences` (XLSX, DOCX, PDF).
 */
import { useQuery } from '@tanstack/react-query';
import { api } from './client';
import type { ReportCatalogEntryDto, ReportFamily } from './reports';
import type { DisciplineRef, GroupRef, IsoDate, TeacherRef, Uuid } from './types';

/** Пропущені години й поважна їх частина. */
export interface AbsenceHoursDto {
  total: number;
  excused: number;
  unexcused: number;
}

/** Години однієї дисципліни; у списку лише ненульові. */
export interface AbsenceDisciplineHoursDto extends AbsenceHoursDto {
  disciplineId: Uuid;
}

export interface AbsenceStudentDto {
  id: Uuid;
  fullName: string;
  shortName: string;
}

export interface AbsenceLineDto {
  student: AbsenceStudentDto;
  /** Перший день у групі, якщо він усередині періоду. */
  joined: IsoDate | null;
  /** Останній день у групі, якщо він усередині періоду. */
  left: IsoDate | null;
  hours: AbsenceHoursDto;
  disciplines: AbsenceDisciplineHoursDto[];
}

export interface AbsenceTotalsDto {
  hours: AbsenceHoursDto;
  disciplines: AbsenceDisciplineHoursDto[];
  students: number;
  studentsWithAbsences: number;
}

/** `GET …/reports/absences`. */
export interface GroupAbsenceReportDto {
  group: GroupRef;
  curator: TeacherRef | null;
  from: IsoDate;
  to: IsoDate;
  /** День, станом на який зроблено звіт (Київ). */
  today: IsoDate;
  /** Період — рівно календарний місяць. */
  month: boolean;
  /** Дисципліни, з яких є пропуски, за назвою. */
  disciplines: DisciplineRef[];
  /** Усі, хто був у групі хоч день періоду, за абеткою. */
  students: AbsenceLineDto[];
  totals: AbsenceTotalsDto;
}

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

const PATH: Record<Exclude<ReportFamily, 'student'>, string> = {
  me: '/me/reports/absences',
  admin: '/admin/reports/absences',
};

export const absenceReportKeys = {
  all: ['absence-report'] as const,
  group: (family: 'me' | 'admin', groupId: Uuid, from: IsoDate, to: IsoDate) => ['absence-report', family, groupId, from, to] as const,
};

/** Перший і останній день місяця `2026-10`. */
export function monthBounds(month: string): { from: IsoDate; to: IsoDate } {
  const [year = 2000, mon = 1] = month.split('-').map(Number);
  const last = new Date(Date.UTC(year, mon, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, '0')}` };
}

/** Пропуски групи за місяць. Без групи запит не йде. */
export function useGroupAbsenceReport(family: 'me' | 'admin', groupId: Uuid | null, month: string, { enabled = true }: { enabled?: boolean } = {}) {
  const { from, to } = monthBounds(month);
  return useQuery({
    queryKey: absenceReportKeys.group(family, groupId ?? '', from, to),
    queryFn: ({ signal }) => api.get<GroupAbsenceReportDto>(PATH[family], { groupId: groupId ?? '', from, to }, { signal }),
    enabled: enabled && groupId !== null,
    staleTime: 60_000,
    placeholderData: (previous) => previous,
  });
}
