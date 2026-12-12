import type { CalendarPeriod, CalendarPeriodRequest } from '@/api/calendar';
import type { GroupRef, IsoDate, Nullable, PeriodEffect, PeriodScope, TeacherRef, Uuid } from '@/api/types';
import { compareIsoDates, isIsoDate, parseIsoDate } from '@/lib/date';
import { countLabel } from '@/lib/labels';
import { LEGACY_KIND, SCOPE_LABEL, STUDY_MODE_LABEL } from './labels';

/** Вид періоду для показу: з `periodKind`, а від старішого core — вбудований вид за старим `kind`. */
export interface ShownKind {
  id: Uuid | null;
  code: string;
  name: string;
  color: Nullable<string>;
  effect: PeriodEffect;
}

export function periodKindOf(period: Pick<CalendarPeriod, 'kind' | 'periodKind'>): ShownKind {
  if (period.periodKind) return period.periodKind;
  return { id: null, color: null, ...LEGACY_KIND[period.kind] };
}

/** Вид словом у таблиці: для форми навчання вистачає самої форми («Дистанційно»). */
export function periodKindLabel(period: Pick<CalendarPeriod, 'kind' | 'periodKind' | 'studyMode'>): string {
  const kind = periodKindOf(period);
  return kind.effect === 'ONLINE' && period.studyMode ? STUDY_MODE_LABEL[period.studyMode] : kind.name;
}

/** Кого стосується період: «Усі групи», «3 курс», «2КІ3» або «4КІ1, 4КІ2, 4КІ3 та ще 2». */
export function periodAudience(period: Pick<CalendarPeriod, 'scope' | 'courses' | 'groups'>): string {
  if (period.scope === 'COURSES') {
    const courses = [...(period.courses ?? [])].sort((a, b) => a - b);
    return courses.length === 1 ? `${courses[0]} курс` : `${courses.join(', ')} курси`;
  }
  if (period.scope === 'GROUPS') {
    const codes = period.groups.map((g) => g.code);
    return codes.length > 3 ? `${codes.slice(0, 3).join(', ')} та ще ${codes.length - 3}` : codes.join(', ');
  }
  return SCOPE_LABEL.ALL;
}

/**
 * Підпис смуги періоду на шкалі семестру: кого стосується й код виду — «4КІ1 · НС», «3 курс · НП». Смуги однакових
 * видів різняться саме групою; повна назва — у підказці.
 */
export function periodChipLabel(period: Pick<CalendarPeriod, 'scope' | 'courses' | 'groups' | 'kind' | 'periodKind'>): string {
  return `${periodAudience(period)} · ${periodKindOf(period).code}`;
}

/**
 * Період → тіло PUT (для повернення попередніх значень із журналу дій). Вид — `kindId`; лише від старішого
 * core без довідника видів — старий `kind`.
 */
export function periodRequest(period: CalendarPeriod): CalendarPeriodRequest {
  const suspend = periodKindOf(period).effect === 'SUSPEND';
  return {
    semesterId: period.semesterId,
    ...(period.kindId ? { kindId: period.kindId } : { kind: period.kind }),
    title: period.title,
    startsOn: period.startsOn,
    endsOn: period.endsOn,
    studyMode: period.studyMode,
    orderNote: period.orderNote,
    scope: period.scope,
    courses: period.courses,
    groupIds: period.groupIds ?? period.groups.map((g) => g.id),
    roomId: suspend ? (period.roomId ?? null) : null,
    supervisorIds: suspend ? (period.supervisorIds ?? []) : [],
    version: period.version,
  };
}

/** «Керівник: Кренцін М.Д.» або «Керівники: Кренцін М.Д., Непийвода М.В.», як у паперах коледжу. */
export function supervisorsLabel(supervisors: ReadonlyArray<Pick<TeacherRef, 'shortName'>>): string {
  const names = supervisors.map((t) => t.shortName).join(', ');
  return `${supervisors.length === 1 ? 'Керівник' : 'Керівники'}: ${names}`;
}

type AudienceGroup = Pick<GroupRef, 'id' | 'code' | 'course'>;
interface AudienceDraft {
  scope: PeriodScope;
  courses: readonly number[];
  groupIds: readonly Uuid[];
}

const GROUP_FORMS = ['група', 'групи', 'груп'] as const;

/**
 * Підсумок під «Кого стосується»: на що розгортається вибір. «Усі 56 груп коледжу», «3 курс — 15 груп»,
 * «23 групи: 3 курс — 12, 4 курс — 11», а для переліку, що збирає весь курс, — порада вибрати курс.
 * null — нічого корисного сказати (довідник груп не завантажено чи нічого не вибрано).
 */
export function audienceSummary(draft: AudienceDraft, groups: readonly AudienceGroup[]): string | null {
  if (groups.length === 0) return null;
  if (draft.scope === 'ALL') return `Усі ${countLabel(groups.length, GROUP_FORMS)} коледжу`;
  const ofCourse = (course: number) => groups.filter((g) => g.course === course);
  if (draft.scope === 'COURSES') {
    const courses = [...draft.courses].sort((a, b) => a - b);
    if (courses.length === 0) return null;
    const part = (course: number) => {
      const count = ofCourse(course).length;
      return count > 0 ? `${course} курс — ${count}` : `${course} курс — активних груп немає`;
    };
    if (courses.length === 1) {
      const count = ofCourse(courses[0] as number).length;
      return count > 0 ? `${courses[0]} курс — ${countLabel(count, GROUP_FORMS)}` : `${courses[0]} курс — активних груп немає`;
    }
    const total = courses.reduce((sum, course) => sum + ofCourse(course).length, 0);
    return `${countLabel(total, GROUP_FORMS)}: ${courses.map(part).join(', ')}`;
  }
  const chosen = new Set(draft.groupIds);
  if (chosen.size < 2) return null;
  const chosenGroups = groups.filter((g) => chosen.has(g.id));
  const courses = [...new Set(chosenGroups.map((g) => g.course))].sort((a, b) => a - b);
  const whole = courses.length > 0 && chosenGroups.length === chosen.size && courses.every((course) => ofCourse(course).every((g) => chosen.has(g.id)));
  if (whole) {
    const name = courses.length === 1 ? `весь ${courses[0]} курс` : `${courses.join(', ')} курси повністю`;
    return `Це ${name} — простіше вибрати «${SCOPE_LABEL.COURSES}»: нові групи курсу теж потраплять у період`;
  }
  return null;
}

export interface PeriodOverlap {
  period: CalendarPeriod;
  /** Спільні групи; порожньо — обидва періоди для всіх груп. */
  codes: string[];
}

interface OverlapDraft extends AudienceDraft {
  id?: Nullable<Uuid>;
  effect: PeriodEffect | null;
  startsOn: string;
  endsOn: string;
}

/** Групи, яких стосується період: 'ALL' — усі. */
function audienceIds(scope: PeriodScope, courses: readonly number[], groupIds: readonly Uuid[], groups: readonly AudienceGroup[]): 'ALL' | Set<Uuid> {
  if (scope === 'ALL') return 'ALL';
  if (scope === 'COURSES') return new Set(groups.filter((g) => courses.includes(g.course)).map((g) => g.id));
  return new Set(groupIds);
}

/**
 * Періоди того самого ефекту, що вже йдуть у ці дати в цих групах: дві практики чи дві форми навчання для групи
 * на ті самі дні — майже завжди помилка. Вихідний усередині практики — нормально, тож різні ефекти не порівнюємо,
 * як і «лише позначки». Попередження, а не заборона: рішення за диспетчером.
 */
export function periodOverlaps(draft: OverlapDraft, periods: readonly CalendarPeriod[], groups: readonly AudienceGroup[]): PeriodOverlap[] {
  const { effect } = draft;
  if (!effect || effect === 'INFO' || !isIsoDate(draft.startsOn) || !isIsoDate(draft.endsOn) || draft.endsOn < draft.startsOn) return [];
  const mine = audienceIds(draft.scope, draft.courses, draft.groupIds, groups);
  const codeOf = new Map<Uuid, string>(groups.map((g) => [g.id, g.code]));
  const out: PeriodOverlap[] = [];
  for (const period of periods) {
    if (period.id === draft.id || periodKindOf(period).effect !== effect) continue;
    if (compareIsoDates(period.startsOn, draft.endsOn) > 0 || compareIsoDates(period.endsOn, draft.startsOn) < 0) continue;
    for (const g of period.groups) if (!codeOf.has(g.id)) codeOf.set(g.id, g.code);
    const theirs = audienceIds(period.scope, period.courses ?? [], period.groupIds ?? period.groups.map((g) => g.id), groups);
    if (mine === 'ALL' && theirs === 'ALL') {
      out.push({ period, codes: [] });
      continue;
    }
    const shared = mine === 'ALL' ? [...(theirs as Set<Uuid>)] : theirs === 'ALL' ? [...mine] : [...mine].filter((id) => theirs.has(id));
    if (shared.length === 0) continue;
    const codes = shared.map((id) => codeOf.get(id) ?? '').filter(Boolean).sort((a, b) => a.localeCompare(b, 'uk', { numeric: true }));
    out.push({ period, codes });
  }
  return out;
}

const shortDate = (iso: IsoDate) => {
  const { day, month } = parseIsoDate(iso);
  return `${String(day).padStart(2, '0')}.${String(month).padStart(2, '0')}`;
};

/** «4КІ2 у ці дати вже має НС «Основи національного спротиву» (30.11–11.12)». */
export function overlapMessage({ period, codes }: PeriodOverlap): string {
  const who = codes.length === 0 ? 'Усі групи' : codes.length > 3 ? `${codes.slice(0, 3).join(', ')} та ще ${codes.length - 3}` : codes.join(', ');
  const verb = codes.length === 1 ? 'має' : 'мають';
  return `${who} у ці дати вже ${verb} ${periodKindOf(period).code} «${period.title}» (${shortDate(period.startsOn)}–${shortDate(period.endsOn)})`;
}
