/**
 * Мок-API журналу оцінок (диплом, PHASE-1-JOURNAL §4, §5, §11): журнали 4КІ1 за дисциплінами семестру,
 * стовпці LESSON з опублікованого розкладу, власні стовпці, пакетний запис з `opId` (повтор — DUPLICATE),
 * `baseVersion` (розбіжність — CONFLICT), атомарний пакет (відмова — 422 з `results`), аудит, ETag/304.
 *
 * Один журнал на групу × дисципліну × семестр (§11.1); стовпці поділеної дисципліни несуть номер підгрупи.
 * Роль визначається на кожен запит (§11.2) для «глядача» мока: типово Кренцін (TEACHER) з правами ADMIN, як
 * користувач `npm run dev:mock`; у тестах — `setMockGradebookViewer`.
 *
 * ДЕМО-дані (не з документів): студенти ЗГЕНЕРОВАНІ (handlers/contingent.ts); у СТП скасовану 13.10 пару з
 * оцінками (ORPHANED), обмін парами з ОПЦЗ 27.10 (стовпці переїхали з даними), додаткову пару 11.11 і
 * «Модуль 1»; у КМ 12.11 Кренцін замінює Колесника (SUBSTITUTE). Оцінки, «н», «в» розставлено детерміновано.
 *
 * Хвиля 1f (OWNER-FEEDBACK 2026-11-20): шкала журналу (D-F1; журнали з демо-оцінками — 12-бальні, решта — 5),
 * колір стовпця з поясненням («Модуль 1» СТП — фіолетовий), тема пари (`lesson_log.topic`, PUT …/columns/{id}/log),
 * перегляд журналів групи викладачем іншої дисципліни (D-F2, роль VIEWER, лише читання).
 *
 * Хвиля 1 (lane 1-1b): стовпці КП (КП1 до 31.10 з оцінками й одним ручним значенням, КП2 до кінця семестру) у СТП і
 * ОПЦЗ з розрахунком `derived` і GET/PUT …/columns/{id}/computation, PUT …/grade-scale (D-F1), і мок «інша вкладка»:
 * POST /api/__mock/journal/gradebooks/{id}/remote-edit змінює клітинку від імені іншого викладача й шле `journal.changed`.
 */
import { http, HttpResponse } from 'msw';
import type {
  ChangeKind,
  ColumnColour,
  ControlPeriodComputationDto,
  ControlPeriodComputationRequest,
  ControlPeriodOverrideChange,
  ControlPeriodStudentDto,
  GradebookControlPeriodRef,
  GradebookDerivedDto,
  GradebookScaleRequest,
  GradeScaleSource,
  DisciplineRef,
  FieldErrorDto,
  GradebookAuditDto,
  GradebookAuditOp,
  GradebookColumnColourRequest,
  GradebookColumnDto,
  GradebookColumnKind,
  GradebookColumnRequest,
  GradebookDto,
  GradebookEntryBatchRequest,
  GradebookEntryDto,
  GradebookEntryOp,
  GradebookEntryOpResult,
  GradebookEntryWarning,
  GradebookEntrySnapshot,
  GradebookEntrySource,
  GradebookLabelDto,
  GradebookLabelRequest,
  GradebookLessonLogDto,
  GradebookLessonLogRequest,
  GradebookMarkDto,
  GradebookScaleDto,
  GradebookMarkRequest,
  GradebookRole,
  GradebookStudentDto,
  GradebookStudentLabelDto,
  GradebookStudentLabelRequest,
  GradebookSummaryDto,
  GradeScale,
  GroupRef,
  IsoDate,
  IsoTime,
  GradebookSubgroupsRequest,
  TeacherRef,
  Uuid,
} from '@/api/types';
import { DEV_ROLES } from '@/auth/devUser';
import {
  computeControlPeriod,
  defaultRules,
  exclusionOf,
  MIN_GRADES_MAX,
  overrideOf as cellOverride,
  sourceColumns,
  SOURCE_KINDS,
  type ControlPeriodRules,
} from '@/components/gradebook/control-period';
import { emitServerEvent } from '../events';
import { isGradebookClosed } from '../finals-state';
import { addDays, compareIsoDates, isIsoDate, kyivClock, timeToMinutes } from '@/lib/date';
import { ACTIVE_SEMESTER, bellSlots, findGroup, groupNamed, lessonsOn, teacherNamed, teacherRef, TEMPLATE_LESSONS } from '../fixtures';
import { mockId } from '../ids';
import { apiPath, badRequest, notFound, paginate, problem, readJson } from '../kit';
import { createMockStore } from '../store';
import {
  assignSubgroups,
  contingentStamp,
  DEMO_GROUP_CODE,
  effectiveAssignments,
  effectiveSubgroups,
  findStudent,
  groupMembers,
  groupSpans,
  isMemberOn,
  studentStatus,
  subgroupOn,
  registerStudentReference,
  toStudentRef,
} from './contingent';
import { mockNow } from './meta';

// ───────────────────────── Налаштування (припущення §9) ─────────────────────────

/** Межі шкал журналу (D-F1): як `GradeScale` у core. Системна верхня межа — 100. */
export const GRADE_SCALE_BOUNDS: Readonly<Record<GradeScale, { min: number; max: number }>> = {
  FIVE: { min: 1, max: 5 },
  TWELVE: { min: 1, max: 12 },
  HUNDRED: { min: 0, max: 100 },
};
/** Найдовша тема пари (`lesson_log.topic`) і пояснення кольору стовпця. */
const TOPIC_MAX = 500;
const COLOUR_MEANING_MAX = 100;
const COLUMN_COLOURS: readonly ColumnColour[] = ['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'violet', 'pink'];
/** Доступ заміни закінчується через 14 днів після пари (§11.2, припущення). */
export const SUBSTITUTE_ACCESS_DAYS = 14;
export const BATCH_MAX_OPS = 500;
const COMMENT_MAX = 500;
/** Межі власного стовпця, як `ColumnRequest` у core. */
const TITLE_MAX = 100;
const SHORT_TITLE_MAX = 20;
/** Повідомлення core (`GradebookDtos.REASON_REQUIRED`), коли ADMIN пише без причини. */
const REASON_REQUIRED = 'Адміністратор вносить зміни лише з причиною.';
/** Власні стовпці стоять після пар свого дня. */
const CUSTOM_POSITION_BASE = 100;

// ───────────────────────── Глядач мока ─────────────────────────

export interface MockGradebookViewer {
  /** Викладач облікового запису; null — лише адміністратор. */
  teacherId: Uuid | null;
  admin: boolean;
}

const KRENTSIN = teacherRef(teacherNamed('Кренцін'));
/**
 * Типово адміністратор, як dev-користувач `npm run dev:mock` і тести; увійшли в мок лише викладачем (e2e:
 * `loginWithMockRoles(page, 'TEACHER')`) — без прав адміністратора, тож чужий журнал групи — лише перегляд (D-F2).
 */
const viewerStore = createMockStore<MockGradebookViewer>(() => ({ teacherId: KRENTSIN.id, admin: DEV_ROLES.length === 0 || DEV_ROLES.includes('ADMIN') }));

/** Старіший сервер без шкали в DTO (D-F1): межі перевіряє лише він. Скидається після кожного тесту. */
const scaleHiddenStore = createMockStore<boolean>(() => false);
export function hideMockGradeScale(hidden: boolean): void {
  scaleHiddenStore.set(hidden);
}

/** Хто «увійшов» у мок журналу (скидається після кожного тесту). */
export function setMockGradebookViewer(viewer: MockGradebookViewer): void {
  viewerStore.set(viewer);
}

// ───────────────────────── Стан ─────────────────────────

type StoredColumn = Omit<GradebookColumnDto, 'writable' | 'readOnlyReason' | 'entryCount'>;
type StoredEntry = GradebookEntryDto;

/** КП журналу (`control_period_config`): період календаря, правила й версія налаштувань. */
interface StoredControlPeriod {
  number: number;
  title: string;
  periodTitle: string;
  startsOn: IsoDate;
  endsOn: IsoDate;
  detached: boolean;
  rules: ControlPeriodRules;
  version: number;
}

interface StoredGradebook {
  id: Uuid;
  semesterId: Uuid;
  group: GroupRef;
  discipline: DisciplineRef;
  owners: TeacherRef[];
  split: boolean;
  subgroups: number[];
  columns: Map<Uuid, StoredColumn>;
  /** За ключем `columnId:studentId`. */
  entries: Map<string, StoredEntry>;
  log: Map<Uuid, GradebookLessonLogDto>;
  revision: number;
  lastEntryAt: string | null;
  gradeScale: GradeScale;
  /** Звідки шкала: свій вибір журналу чи типова коледжу (дисциплін мок не веде). */
  scaleSource: GradeScaleSource;
  /** Налаштування стовпців КП за id стовпця (`control_period_config`). */
  controlPeriods: Map<Uuid, StoredControlPeriod>;
}

interface GradebookState {
  gradebooks: Map<Uuid, StoredGradebook>;
  marks: GradebookMarkDto[];
  labels: GradebookLabelDto[];
  /** Чия власна позначка чи мітка (TEACHER): id запису → id викладача. */
  dictionaryOwners: Map<Uuid, Uuid>;
  studentLabels: GradebookStudentLabelDto[];
  /** Застосовані дії за `opId` (`journal_client_op`): повтор повертає той самий результат. */
  clientOps: Map<Uuid, GradebookEntryOpResult>;
  /** Аудит: нові в кінці. */
  audit: Array<GradebookAuditDto & { gradebookId: Uuid }>;
}

const key = (columnId: Uuid, studentId: Uuid) => `${columnId}:${studentId}`;

// ───────────────────────── Довідники ─────────────────────────

/** Вбудовані позначки коледжу з фіксованими id `b1000000-…` (§3, §11.6). */
export const MARK_ABSENT_ID = 'b1000000-0000-4000-8000-000000000001';
export const MARK_LATE_ID = 'b1000000-0000-4000-8000-000000000002';
export const MARK_NOT_CERTIFIED_ID = 'b1000000-0000-4000-8000-000000000003';

function seedMarks(): GradebookMarkDto[] {
  const mark = (m: Partial<GradebookMarkDto> & Pick<GradebookMarkDto, 'id' | 'code' | 'meaning' | 'position'>): GradebookMarkDto => ({
    scope: 'COLLEGE',
    absence: false,
    absenceHours: null,
    averageMode: 'IGNORE',
    numericValue: null,
    colorToken: null,
    builtin: true,
    active: true,
    version: 0,
    ...m,
  });
  return [
    mark({ id: MARK_ABSENT_ID, code: 'н', meaning: 'Відсутній на парі', absence: true, colorToken: 'danger', position: 1 }),
    mark({ id: MARK_LATE_ID, code: 'в', meaning: 'Запізнився', colorToken: 'change', position: 2 }),
    mark({ id: MARK_NOT_CERTIFIED_ID, code: 'на', meaning: 'Не атестований', averageMode: 'ZERO', colorToken: 'cancel', position: 3 }),
    // ДЕМО: позначку викладач завів сам (власні позначки — справа викладача, §11.6)
    mark({
      id: mockId('gradebook-mark', 'krentsin-dop'),
      scope: 'TEACHER',
      code: 'доп',
      meaning: 'Допущено до захисту лабораторної',
      colorToken: 'accent',
      builtin: false,
      position: 10,
    }),
  ];
}

/** Мітка коледжу «Дистанційне навчання» (STUDENT). */
export const LABEL_REMOTE_ID = mockId('gradebook-label', 'remote');
/** Мітка Кренціна для клітинок «Відпрацьовано» (CELL). */
export const LABEL_MADE_UP_ID = mockId('gradebook-label', 'krentsin-made-up');
const LABEL_MODULE_ID = mockId('gradebook-label', 'krentsin-module');

function seedLabels(): GradebookLabelDto[] {
  return [
    { id: LABEL_REMOTE_ID, scope: 'COLLEGE', target: 'STUDENT', name: 'Дистанційне навчання', meaning: 'Студент навчається дистанційно', colorToken: 'room', active: true, position: 1, version: 0 },
    { id: LABEL_MADE_UP_ID, scope: 'TEACHER', target: 'CELL', name: 'Відпрацьовано', meaning: 'Пропуск відпрацьовано', colorToken: 'add', active: true, position: 10, version: 0 },
    { id: LABEL_MODULE_ID, scope: 'TEACHER', target: 'COLUMN', name: 'Модульний контроль', meaning: 'Оцінка за модульну контрольну роботу', colorToken: 'accent', active: true, position: 11, version: 0 },
  ];
}

/** Власник позначок і міток викладача в демо. */
const DICTIONARY_OWNER: Uuid = KRENTSIN.id;

// ───────────────────────── Стовпці з розкладу ─────────────────────────

/** Детермінований «випадковий» дріб [0, 1) для розстановки демо-оцінок. */
function noise(text: string): number {
  return Number.parseInt(mockId('gradebook-noise', text).slice(0, 8), 16) / 0x1_0000_0000;
}

interface DemoChange {
  kind: ChangeKind;
  /** Слот, з якого пара (дата, пара, підгрупа). */
  from: { date: IsoDate; pair: number };
  /** Куди переїхала (SWAP) — або null. */
  toPair?: number;
  teacher?: TeacherRef;
}

const DEMO = {
  orphan: { date: '2026-10-13', pair: 3 },
  swapDate: '2026-10-27',
  additional: { date: '2026-11-11', pair: 4 },
  substitute: { date: '2026-11-12', pair: 3 },
  moduleDate: '2026-10-20',
  /** Останній день з оцінками в демо (далі — «майбутні» пари або ще не заповнені). */
  gradedUntil: '2026-11-10',
} as const;

const bellOf = (date: IsoDate, pair: number): { startsAt: IsoTime; endsAt: IsoTime } => {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  const slot = bellSlots(weekday as 1 | 2 | 3 | 4 | 5).find((s) => s.pair === pair);
  if (!slot) throw new Error(`Мок-дані неузгоджені: немає дзвінка на ${pair} пару ${date}`);
  return { startsAt: slot.startsAt, endsAt: slot.endsAt };
};

function lessonColumns(gradebookId: Uuid, groupId: Uuid, disciplineId: Uuid): StoredColumn[] {
  const columns: StoredColumn[] = [];
  for (let date = ACTIVE_SEMESTER.startsOn; compareIsoDates(date, ACTIVE_SEMESTER.endsOn) <= 0; date = addDays(date, 1)) {
    for (const lesson of lessonsOn(date)) {
      if (lesson.group.id !== groupId || lesson.discipline.id !== disciplineId) continue;
      columns.push({
        id: mockId('gradebook-column', `${gradebookId}|${date}|${lesson.pair}|${lesson.subgroup}`),
        kind: 'LESSON',
        state: 'ACTIVE',
        subgroupNumber: lesson.subgroup,
        date,
        pair: lesson.pair,
        startsAt: lesson.startsAt,
        endsAt: lesson.endsAt,
        title: null,
        shortTitle: null,
        position: lesson.pair,
        lesson: {
          lessonId: lesson.id,
          origin: 'TEMPLATE',
          lessonKind: 'MIXED',
          teacher: lesson.teacher,
          online: lesson.online,
          changeId: null,
          changeKind: null,
        },
        movedFrom: null,
        labelId: null,
        countsInAverage: true,
        version: 0,
      });
    }
  }
  return columns;
}

function findColumn(columns: StoredColumn[], date: IsoDate, pair: number): StoredColumn {
  const column = columns.find((c) => c.date === date && c.pair === pair);
  if (!column) throw new Error(`Мок-дані неузгоджені: немає пари ${pair} ${date} для демо-зміни`);
  return column;
}

function applyChange(column: StoredColumn, change: DemoChange): void {
  const changeId = mockId('change', `gradebook-demo-${change.kind}-${change.from.date}-${change.from.pair}`);
  const lesson = column.lesson;
  if (!lesson) return;
  if (change.kind === 'CANCEL') {
    // пари немає, а оцінки є: стовпець лишається без пари (§4). Як у core: знімок пари той самий, зник лише урок
    column.state = 'ORPHANED';
    column.lesson = { ...lesson, lessonId: null };
  } else if (change.kind === 'SWAP' && change.toPair !== undefined) {
    column.movedFrom = { date: column.date, pair: column.pair as number };
    column.pair = change.toPair;
    column.position = change.toPair;
    Object.assign(column, bellOf(column.date, change.toPair));
    column.lesson = { ...lesson, lessonId: mockId('lesson', `${changeId}-${column.id}`), origin: 'CHANGE', changeId, changeKind: 'SWAP' };
  } else if (change.kind === 'REPLACE_TEACHER' && change.teacher) {
    column.lesson = { ...lesson, lessonId: mockId('lesson', `${changeId}-replaced`), origin: 'CHANGE', teacher: change.teacher, changeId, changeKind: 'REPLACE_TEACHER' };
  }
  column.version += 1;
}

interface GradebookTemplate {
  gradebook: StoredGradebook;
  /** Демо-оцінки ставляться окремо: потрібні студенти контингенту. */
  demo: 'main' | 'english' | 'substitute' | 'swap' | null;
}

/** Статична частина сіду (стовпці з розкладу): рахується раз, далі копіюється. */
let templates: GradebookTemplate[] | null = null;

function buildTemplates(): GradebookTemplate[] {
  const group = groupNamed(DEMO_GROUP_CODE);
  const ref: GroupRef = { id: group.id, code: group.code, course: group.course };
  const byDiscipline = new Map<Uuid, { discipline: DisciplineRef; owners: Map<Uuid, TeacherRef>; split: boolean }>();
  for (const lesson of TEMPLATE_LESSONS) {
    if (lesson.group.id !== group.id) continue;
    const item = byDiscipline.get(lesson.discipline.id) ?? { discipline: lesson.discipline, owners: new Map(), split: false };
    if (lesson.teacher) item.owners.set(lesson.teacher.id, lesson.teacher);
    if (lesson.subgroup > 0) item.split = true;
    byDiscipline.set(lesson.discipline.id, item);
  }
  const UK = new Intl.Collator('uk');
  return [...byDiscipline.values()]
    .sort((a, b) => UK.compare(a.discipline.shortName, b.discipline.shortName))
    .map(({ discipline, owners, split }) => {
      const id = mockId('gradebook', `${ACTIVE_SEMESTER.id}|${group.id}|${discipline.id}`);
      const columns = lessonColumns(id, group.id, discipline.id);
      let demo: GradebookTemplate['demo'] = null;
      if (discipline.shortName === 'СТП') {
        demo = 'main';
        applyChange(findColumn(columns, DEMO.orphan.date, DEMO.orphan.pair), { kind: 'CANCEL', from: DEMO.orphan });
        applyChange(findColumn(columns, DEMO.swapDate, 3), { kind: 'SWAP', from: { date: DEMO.swapDate, pair: 3 }, toPair: 4 });
        const changeId = mockId('change', `gradebook-demo-ADDITIONAL-${DEMO.additional.date}`);
        columns.push({
          id: mockId('gradebook-column', `${id}|${DEMO.additional.date}|${DEMO.additional.pair}|0`),
          kind: 'LESSON',
          state: 'ACTIVE',
          subgroupNumber: 0,
          date: DEMO.additional.date,
          pair: DEMO.additional.pair,
          ...bellOf(DEMO.additional.date, DEMO.additional.pair),
          title: null,
          shortTitle: null,
          position: DEMO.additional.pair,
          lesson: { lessonId: mockId('lesson', changeId), origin: 'ADDITIONAL', lessonKind: 'MIXED', teacher: KRENTSIN, online: false, changeId, changeKind: 'ADDITIONAL' },
          movedFrom: null,
          labelId: null,
          countsInAverage: true,
          version: 0,
        });
        columns.push({
          id: mockId('gradebook-column', `${id}|module-1`),
          kind: 'MODULE',
          state: 'ACTIVE',
          subgroupNumber: 0,
          date: DEMO.moduleDate,
          pair: null,
          startsAt: null,
          endsAt: null,
          title: 'Модуль 1',
          shortTitle: 'М1',
          position: CUSTOM_POSITION_BASE,
          lesson: null,
          movedFrom: null,
          labelId: LABEL_MODULE_ID,
          countsInAverage: true,
          version: 0,
          colour: 'violet',
          colourMeaning: 'модульний контроль',
        });
        columns.push(...controlPeriodColumns(id));
      } else if (discipline.shortName === 'ОПЦЗ') {
        demo = 'swap';
        applyChange(findColumn(columns, DEMO.swapDate, 4), { kind: 'SWAP', from: { date: DEMO.swapDate, pair: 4 }, toPair: 3 });
        columns.push(...controlPeriodColumns(id));
      } else if (discipline.shortName === 'КМ') {
        demo = 'substitute';
        applyChange(findColumn(columns, DEMO.substitute.date, DEMO.substitute.pair), { kind: 'REPLACE_TEACHER', from: DEMO.substitute, teacher: KRENTSIN });
      } else if (split) {
        demo = 'english';
      }
      const UKs = new Intl.Collator('uk');
      const gradebook: StoredGradebook = {
        id,
        semesterId: ACTIVE_SEMESTER.id,
        group: ref,
        discipline,
        owners: [...owners.values()].sort((a, b) => UKs.compare(a.shortName, b.shortName)),
        split,
        subgroups: split ? (group.subgroups ?? []).map((s) => s.number).sort((a, b) => a - b) : [],
        columns: new Map(columns.map((c) => [c.id, c])),
        entries: new Map(),
        log: new Map(),
        revision: 1,
        lastEntryAt: null,
        // демо-оцінки 4..12, тож ці журнали 12-бальні; журнали без оцінок — у типовій шкалі коледжу (5)
        gradeScale: demo === null ? 'FIVE' : 'TWELVE',
        scaleSource: demo === null ? 'COLLEGE' : 'GRADEBOOK',
        controlPeriods: new Map(
          DEMO_CONTROL_PERIODS.map((period, index) => [
            mockId('gradebook-column', `${id}|${period.name}`),
            { number: index + 1, title: period.name, periodTitle: period.title, startsOn: period.startsOn, endsOn: period.endsOn, detached: false, rules: defaultControlPeriodRules(), version: 0 },
          ]),
        ),
      };
      return { gradebook, demo };
    });
}

/** Контрольні періоди демо-семестру (календар коледжу): КП1 — до 31.10, КП2 — до кінця семестру. */
export const DEMO_CONTROL_PERIODS = [
  { name: 'КП1', title: 'Контрольний період 1', startsOn: ACTIVE_SEMESTER.startsOn, endsOn: '2026-10-31' },
  { name: 'КП2', title: 'Контрольний період 2', startsOn: '2026-11-01', endsOn: ACTIVE_SEMESTER.endsOn },
] as const;

/** Стовпці КП журналу: стоять у кінці свого періоду (`ColumnSync` у core створює їх так само). */
function controlPeriodColumns(gradebookId: Uuid): StoredColumn[] {
  return DEMO_CONTROL_PERIODS.map((period) => ({
    id: mockId('gradebook-column', `${gradebookId}|${period.name}`),
    kind: 'CONTROL_PERIOD',
    state: 'ACTIVE',
    subgroupNumber: 0,
    date: period.endsOn,
    pair: null,
    startsAt: null,
    endsAt: null,
    title: period.title,
    shortTitle: period.name,
    position: CUSTOM_POSITION_BASE + 100,
    lesson: null,
    movedFrom: null,
    labelId: null,
    countsInAverage: false,
    version: 0,
  }));
}

/** Типові правила КП мока: усі оцінки періоду, до найближчого цілого, хоча б дві оцінки (так видно «н/а»). */
export function defaultControlPeriodRules(): ControlPeriodRules {
  return { ...defaultRules(), minGrades: 2 };
}

/** Причина демо-ручного значення КП (синтетична). */
export const DEMO_OVERRIDE_REASON = 'Перездав модуль після хвороби';

/** Причина демо-значень КП студента з прикладом підсумкової (синтетична). */
export const DEMO_FINAL_REASON = 'За підсумковою контрольною роботою';

const DEMO_TOPICS = [
  'Вступ. Мета й зміст курсу',
  'Життєвий цикл програмного забезпечення',
  'Методології проєктування: каскадна та гнучкі',
  'UML: діаграми варіантів використання',
  'UML: діаграми класів',
  'Патерни проєктування: огляд',
] as const;

/** Демо-оцінки: детерміновано за студентом і стовпцем, лише там, де студент у групі (і в підгрупі). */
function seedEntries(gradebook: StoredGradebook, demo: GradebookTemplate['demo']): void {
  if (demo === null) return;
  const members = groupMembers(gradebook.group.id, ACTIVE_SEMESTER.startsOn, ACTIVE_SEMESTER.endsOn);
  const spans = gradebook.split ? effectiveSubgroups(gradebook.semesterId, gradebook.group.id, gradebook.discipline.id) : null;
  const teacherName = gradebook.owners[0]?.shortName ?? null;
  const at = (date: IsoDate) => `${date}T15:00:00Z`;
  const columns = [...gradebook.columns.values()].filter((c) => compareIsoDates(c.date, DEMO.gradedUntil) <= 0);
  for (const column of columns) {
    // у КМ демо заповнено лише пару заміни: решта — справа Колесника
    if (demo === 'substitute' && column.lesson?.changeKind !== 'REPLACE_TEACHER') continue;
    // КП рахується сам; ручне значення — окремо нижче
    if (column.kind === 'CONTROL_PERIOD') continue;
    for (const { student } of members) {
      if (!isMemberOn(student.id, gradebook.group.id, column.date)) continue;
      if (spans && column.subgroupNumber > 0 && subgroupOn(spans.get(student.id), column.date) !== column.subgroupNumber) continue;
      const roll = noise(`${column.id}|${student.id}`);
      const custom = column.kind !== 'LESSON';
      let grade: number | null = null;
      let markId: string | null = null;
      let labelId: string | null = null;
      let comment: string | null = null;
      if (custom) grade = 4 + Math.floor(roll * 9); // модуль: оцінка в усіх
      else if (roll < 0.07) markId = MARK_ABSENT_ID;
      else if (roll < 0.09) markId = MARK_LATE_ID;
      else if (roll < 0.11) {
        grade = 7 + Math.floor(noise(student.id + column.date) * 5);
        markId = MARK_LATE_ID; // «8 в»: оцінка разом з позначкою
      } else if (roll < (demo === 'main' ? 0.42 : 0.3)) grade = 5 + Math.floor(noise(column.id + student.id) * 8);
      else continue;
      if (markId === MARK_ABSENT_ID && roll < 0.015) labelId = LABEL_MADE_UP_ID;
      if (grade !== null && grade <= 5 && roll > 0.3) comment = 'Не здано звіт до кінця пари';
      gradebook.entries.set(key(column.id, student.id), {
        id: mockId('gradebook-entry', key(column.id, student.id)),
        columnId: column.id,
        studentId: student.id,
        grade,
        markId,
        comment,
        labelId,
        overrideReason: null,
        version: 0,
        updatedAt: at(column.date),
        updatedBy: column.lesson?.teacher?.shortName ?? teacherName,
      });
    }
  }
  // скасована пара мусить мати дані — інакше вона б зникла, а не лишилася ORPHANED
  const orphan = [...gradebook.columns.values()].find((c) => c.state === 'ORPHANED');
  const first = members.find((m) => orphan && isMemberOn(m.student.id, gradebook.group.id, orphan.date));
  if (orphan && first && ![...gradebook.entries.values()].some((e) => e.columnId === orphan.id)) {
    gradebook.entries.set(key(orphan.id, first.student.id), {
      id: mockId('gradebook-entry', key(orphan.id, first.student.id)),
      columnId: orphan.id,
      studentId: first.student.id,
      grade: 10,
      markId: null,
      comment: null,
      labelId: null,
      overrideReason: null,
      version: 0,
      updatedAt: at(orphan.date),
      updatedBy: teacherName,
    });
  }
  const kp1 = [...gradebook.columns.values()].find((c) => c.kind === 'CONTROL_PERIOD' && c.shortTitle === 'КП1');
  const firstMember = members[0];
  if (demo === 'main' && kp1 && firstMember) {
    gradebook.entries.set(key(kp1.id, firstMember.student.id), {
      id: mockId('gradebook-entry', key(kp1.id, firstMember.student.id)),
      columnId: kp1.id,
      studentId: firstMember.student.id,
      grade: 10,
      markId: null,
      comment: null,
      labelId: null,
      overrideReason: DEMO_OVERRIDE_REASON,
      version: 0,
      updatedAt: at(kp1.date),
      updatedBy: teacherName,
    });
  }
  // підсумкова демо (3-1b): другий студент — КП1 4 і КП2 5, тож «5 = КП1 4 ×0,5 + КП2 5 ×0,5 = 4,5 → 5»
  const kp2 = [...gradebook.columns.values()].find((c) => c.kind === 'CONTROL_PERIOD' && c.shortTitle === 'КП2');
  const secondMember = members[1];
  if (demo === 'main' && kp1 && kp2 && secondMember) {
    for (const [column, grade] of [[kp1, 4], [kp2, 5]] as const) {
      gradebook.entries.set(key(column.id, secondMember.student.id), {
        id: mockId('gradebook-entry', key(column.id, secondMember.student.id)),
        columnId: column.id,
        studentId: secondMember.student.id,
        grade,
        markId: null,
        comment: null,
        labelId: null,
        overrideReason: DEMO_FINAL_REASON,
        version: 0,
        updatedAt: at(DEMO.gradedUntil),
        updatedBy: teacherName,
      });
    }
  }
  if (demo === 'main') {
    const held = [...gradebook.columns.values()]
      .filter((c) => c.kind === 'LESSON' && c.state === 'ACTIVE')
      .sort((a, b) => compareIsoDates(a.date, b.date) || (a.pair ?? 0) - (b.pair ?? 0))
      .slice(0, DEMO_TOPICS.length);
    held.forEach((column, index) => {
      gradebook.log.set(column.id, { columnId: column.id, topic: DEMO_TOPICS[index] ?? null, version: 0, updatedAt: null, updatedBy: null });
    });
  }
  const stamps = [...gradebook.entries.values()].map((e) => e.updatedAt).sort();
  gradebook.lastEntryAt = stamps.at(-1) ?? null;
}

function cloneGradebook(source: StoredGradebook): StoredGradebook {
  return {
    ...source,
    owners: [...source.owners],
    subgroups: [...source.subgroups],
    columns: new Map([...source.columns].map(([id, c]) => [id, { ...c, lesson: c.lesson ? { ...c.lesson } : null }])),
    entries: new Map(),
    log: new Map(),
    controlPeriods: new Map(
      [...source.controlPeriods].map(([id, kp]) => [id, { ...kp, rules: { ...kp.rules, includeKinds: [...kp.rules.includeKinds], marked: kp.rules.marked.map((m) => ({ ...m })) } }]),
    ),
  };
}

function seed(): GradebookState {
  templates ??= buildTemplates();
  const gradebooks = new Map<Uuid, StoredGradebook>();
  for (const { gradebook, demo } of templates) {
    const copy = cloneGradebook(gradebook);
    seedEntries(copy, demo);
    gradebooks.set(copy.id, copy);
  }
  // мітка «Дистанційне навчання» у трьох студентів групи (у всіх журналах групи)
  const group = groupNamed(DEMO_GROUP_CODE);
  const members = groupMembers(group.id, ACTIVE_SEMESTER.startsOn, ACTIVE_SEMESTER.endsOn);
  const studentLabels: GradebookStudentLabelDto[] = [3, 11, 19].flatMap((index) => {
    const member = members[index];
    if (!member) return [];
    return [{ id: mockId('gradebook-student-label', member.student.id), studentId: member.student.id, labelId: LABEL_REMOTE_ID, gradebookId: null, validFrom: ACTIVE_SEMESTER.startsOn, validTo: null, version: 0 }];
  });
  const marks = seedMarks();
  const labels = seedLabels();
  const dictionaryOwners = new Map<Uuid, Uuid>(
    [...marks, ...labels].filter((item) => item.scope === 'TEACHER').map((item) => [item.id, DICTIONARY_OWNER]),
  );
  return { gradebooks, marks, labels, dictionaryOwners, studentLabels, clientOps: new Map(), audit: [] };
}

/** Сіється при першому зверненні (дорогий розрахунок стовпців не потрібен тестам інших областей). */
const store = createMockStore<GradebookState | null>(() => null);

function state(): GradebookState {
  const current = store.get();
  if (current) return current;
  const created = seed();
  store.set(created);
  return created;
}

// студента з оцінками не видалити (як посилання з журналу в core)
registerStudentReference((studentId) => [...state().gradebooks.values()].some((g) => [...g.entries.values()].some((e) => e.studentId === studentId)));

/** Id демо-журналу 4КІ1 за скороченою назвою дисципліни (для тестів і e2e). */
export function demoGradebookId(disciplineShortName: string): Uuid {
  const found = [...state().gradebooks.values()].find((g) => g.discipline.shortName === disciplineShortName);
  if (!found) throw new Error(`Немає демо-журналу «${disciplineShortName}»`);
  return found.id;
}

// ───────────────────────── Доступ ─────────────────────────

/**
 * Роль як `GradebookAccess.roleOf` у core: OWNER, потім ADMIN, SUBSTITUTE, CURATOR. Адміністратор, який ще й
 * заміна чи куратор, у журналі — ADMIN; список «мої журнали» (`admin: false`) показує його справжню роль.
 */
function roleOf(gradebook: StoredGradebook, viewer: MockGradebookViewer, admin = viewer.admin, groupView = true): GradebookRole | null {
  const teacherId = viewer.teacherId;
  const columns = [...gradebook.columns.values()];
  const owner =
    teacherId !== null &&
    (gradebook.owners.some((t) => t.id === teacherId) ||
      columns.some((c) => c.kind === 'LESSON' && c.state === 'ACTIVE' && c.lesson?.changeId === null && c.lesson.teacher?.id === teacherId));
  if (owner) return 'OWNER';
  if (admin) return 'ADMIN';
  if (teacherId === null) return null;
  if (columns.some((c) => c.kind === 'LESSON' && c.lesson?.changeId != null && c.lesson.teacher?.id === teacherId)) return 'SUBSTITUTE';
  if (findGroup(gradebook.group.id)?.curator?.id === teacherId) return 'CURATOR';
  // D-F2: викладач групи (будь-яка дисципліна цього семестру) бачить її інші журнали лише для читання
  return groupView && teachesGroup(gradebook.group.id, gradebook.semesterId, teacherId) ? 'VIEWER' : null;
}

/** Чи веде викладач хоч одну дисципліну групи в семестрі (власник чи пара за розкладом). */
function teachesGroup(groupId: Uuid, semesterId: Uuid, teacherId: Uuid): boolean {
  return [...state().gradebooks.values()].some(
    (g) =>
      g.group.id === groupId &&
      g.semesterId === semesterId &&
      (g.owners.some((t) => t.id === teacherId) || [...g.columns.values()].some((c) => c.kind === 'LESSON' && c.lesson?.teacher?.id === teacherId)),
  );
}

function notOwner(detail: string): Response {
  return problem({ status: 403, slug: 'forbidden', code: 'JOURNAL_NOT_OWNER', detail });
}

function access(id: Uuid): { gradebook: StoredGradebook; role: GradebookRole; viewer: MockGradebookViewer } {
  const gradebook = state().gradebooks.get(id);
  if (!gradebook) throw notFound(`Журнал з id ${id} не знайдено.`);
  const viewer = viewerStore.get();
  const role = roleOf(gradebook, viewer);
  if (!role) throw notOwner('Цей журнал вам недоступний.');
  return { gradebook, role, viewer };
}

/** Стовпець заміни — пара з розпорядження (`changeId`), яку веде цей викладач (`ownsAsSubstitute` у core). */
const isOwnSubstituteColumn = (column: StoredColumn, viewer: MockGradebookViewer) =>
  column.kind === 'LESSON' && column.lesson?.changeId != null && column.lesson.teacher?.id === viewer.teacherId && viewer.teacherId !== null;

/** Стовпці, які бачить роль: заміна — лише свої (§11.2); приховані — лише власник і адміністратор. */
function visibleColumns(gradebook: StoredGradebook, role: GradebookRole, viewer: MockGradebookViewer): StoredColumn[] {
  return [...gradebook.columns.values()]
    .filter((c) => c.state !== 'HIDDEN' || role === 'OWNER' || role === 'ADMIN')
    .filter((c) => role !== 'SUBSTITUTE' || isOwnSubstituteColumn(c, viewer))
    .sort((a, b) => compareIsoDates(a.date, b.date) || a.position - b.position || a.subgroupNumber - b.subgroupNumber);
}

function pairStarted(column: StoredColumn, now: Date): boolean {
  const clock = kyivClock(now);
  const order = compareIsoDates(column.date, clock.date);
  if (order !== 0) return order < 0;
  return column.startsAt === null || clock.minutes >= timeToMinutes(column.startsAt);
}

/** Чому в стовпець не можна писати зараз (null — можна). */
function readOnlyReason(column: StoredColumn, role: GradebookRole, viewer: MockGradebookViewer, now: Date, own: ReadonlySet<number> | null = null): string | null {
  if (role === 'CURATOR' || role === 'VIEWER') return 'READ_ONLY_ROLE';
  // D-F2: власник лише своєї підгрупи не пише в пари іншої підгрупи
  if (own && column.subgroupNumber > 0 && !own.has(column.subgroupNumber)) return 'OTHER_SUBGROUP';
  if (role === 'SUBSTITUTE') {
    if (!isOwnSubstituteColumn(column, viewer)) return 'READ_ONLY_ROLE';
    if (compareIsoDates(kyivClock(now).date, addDays(column.date, SUBSTITUTE_ACCESS_DAYS)) > 0) return 'SUBSTITUTE_EXPIRED';
  }
  if (column.state === 'ORPHANED') return 'COLUMN_ORPHANED';
  if (column.state === 'HIDDEN') return 'COLUMN_HIDDEN';
  if (column.kind === 'LESSON' && !pairStarted(column, now)) return 'PAIR_NOT_STARTED';
  return null;
}

/**
 * Підгрупи, які веде власник поділеної дисципліни (D-F2, «англійська другої підгрупи»): номери підгруп його пар
 * за розкладом. null — обмеження немає (не власник, не поділена дисципліна або веде всю групу).
 */
function ownSubgroups(gradebook: StoredGradebook, role: GradebookRole, viewer: MockGradebookViewer): ReadonlySet<number> | null {
  if (role !== 'OWNER' || !gradebook.split || viewer.teacherId === null) return null;
  const own = new Set<number>();
  for (const column of gradebook.columns.values()) {
    if (column.kind === 'LESSON' && column.lesson?.changeId === null && column.lesson.teacher?.id === viewer.teacherId) own.add(column.subgroupNumber);
  }
  return own.size === 0 || own.has(0) ? null : own;
}

const OP_PROBLEMS: Readonly<Record<string, string>> = {
  READ_ONLY_ROLE: 'Цей стовпець ви можете лише переглядати.',
  OTHER_SUBGROUP: 'Ви ведете іншу підгрупу: оцінки цієї підгрупи ставить її викладач.',
  SUBSTITUTE_EXPIRED: `Заміна може вносити оцінки ${SUBSTITUTE_ACCESS_DAYS} днів після пари.`,
  COLUMN_ORPHANED: 'Пари вже немає в розкладі: перенесіть стовпець на іншу пару або видаліть його.',
  COLUMN_HIDDEN: 'Стовпець приховано.',
  PAIR_NOT_STARTED: 'Пара ще не почалася: оцінки можна ставити з її початку.',
};

// ───────────────────────── DTO ─────────────────────────

const ownedBy = (id: Uuid, viewer: MockGradebookViewer) => viewer.teacherId !== null && state().dictionaryOwners.get(id) === viewer.teacherId;
const byScopeAndPosition = <T extends { scope: string; position: number }>(a: T, b: T) =>
  (a.scope === b.scope ? 0 : a.scope === 'COLLEGE' ? -1 : 1) || a.position - b.position;
const visibleMarks = (viewer: MockGradebookViewer) =>
  state().marks.filter((m) => m.scope === 'COLLEGE' || ownedBy(m.id, viewer)).sort(byScopeAndPosition);
const visibleLabels = (viewer: MockGradebookViewer) =>
  state().labels.filter((l) => l.scope === 'COLLEGE' || ownedBy(l.id, viewer)).sort(byScopeAndPosition);

function gradebookStudents(gradebook: StoredGradebook): GradebookStudentDto[] {
  const members = groupMembers(gradebook.group.id, ACTIVE_SEMESTER.startsOn, ACTIVE_SEMESTER.endsOn);
  const spans = gradebook.split ? effectiveSubgroups(gradebook.semesterId, gradebook.group.id, gradebook.discipline.id) : null;
  return members.map((member, index) => ({
    student: toStudentRef(member.student),
    position: index + 1,
    memberFrom: member.memberFrom,
    memberTo: member.memberTo,
    memberships: groupSpans(member.student.id, gradebook.group.id, ACTIVE_SEMESTER.startsOn, ACTIVE_SEMESTER.endsOn),
    status: studentStatus(member.student.id, kyivClock(mockNow()).date),
    subgroups: (spans?.get(member.student.id) ?? []).map(({ subgroupNumber, validFrom, validTo }) => ({ number: subgroupNumber, validFrom, validTo })),
  }));
}

function summary(gradebook: StoredGradebook, role: GradebookRole, viewer: MockGradebookViewer): GradebookSummaryDto {
  const columns = visibleColumns(gradebook, role, viewer);
  return {
    id: gradebook.id,
    semesterId: gradebook.semesterId,
    group: gradebook.group,
    discipline: gradebook.discipline,
    teachers: gradebook.owners,
    role,
    split: gradebook.split,
    subgroups: gradebook.subgroups,
    studentCount: groupMembers(gradebook.group.id, ACTIVE_SEMESTER.startsOn, ACTIVE_SEMESTER.endsOn).length,
    columnCount: columns.length,
    orphanedCount: columns.filter((c) => c.state === 'ORPHANED').length,
    lastEntryAt: gradebook.lastEntryAt,
    revision: gradebook.revision,
    ...(scaleHiddenStore.get() ? {} : { gradeScale: gradebook.gradeScale }),
  };
}

function detail(gradebook: StoredGradebook, role: GradebookRole, viewer: MockGradebookViewer): GradebookDto {
  const now = mockNow();
  const columns = visibleColumns(gradebook, role, viewer);
  const own = ownSubgroups(gradebook, role, viewer);
  const columnIds = new Set(columns.map((c) => c.id));
  const entries = [...gradebook.entries.values()].filter((e) => columnIds.has(e.columnId));
  const counts = new Map<Uuid, number>();
  for (const entry of entries) counts.set(entry.columnId, (counts.get(entry.columnId) ?? 0) + 1);
  const studentIds = new Set(groupMembers(gradebook.group.id, ACTIVE_SEMESTER.startsOn, ACTIVE_SEMESTER.endsOn).map((m) => m.student.id));
  const columnDtos: GradebookColumnDto[] = columns.map((column) => {
    const reason = readOnlyReason(column, role, viewer, now, own);
    return { ...column, writable: reason === null, readOnlyReason: reason, entryCount: counts.get(column.id) ?? 0 };
  });
  const students = gradebookStudents(gradebook);
  return {
    gradebook: summary(gradebook, role, viewer),
    students,
    columns: columnDtos,
    entries,
    derived: derivedOf(gradebook, columnDtos, students),
    controlPeriods: controlPeriodRefs(gradebook),
    range: 'all',
    log: [...gradebook.log.values()].filter((l) => columnIds.has(l.columnId)),
    marks: visibleMarks(viewer),
    labels: visibleLabels(viewer),
    studentLabels: state().studentLabels.filter((l) => studentIds.has(l.studentId) && (l.gradebookId === null || l.gradebookId === gradebook.id)),
    writeNeedsReason: role === 'ADMIN',
    revision: gradebook.revision,
    // код за замовчуванням (AccountingQueries.hoursPerPair): пара = 2 академічні години
    hoursPerPair: 2,
    ...(scaleHiddenStore.get() ? {} : { scale: scaleDto(gradebook, role), writeSubgroups: own ? [...own].sort((a, b) => a - b) : [] }),
  };
}

/** Шкала журналу в читанні (D-F1), як `GradeScaleDto` сервера: межі, джерело, чи є оцінки, чи можна змінити. */
function scaleDto(gradebook: StoredGradebook, role: GradebookRole): GradebookScaleDto {
  const hasGrades = [...gradebook.entries.values()].some((entry) => entry.grade !== null);
  const { min, max } = GRADE_SCALE_BOUNDS[gradebook.gradeScale];
  return {
    scale: gradebook.gradeScale,
    min,
    max,
    source: gradebook.scaleSource,
    hasGrades,
    changeable: role === 'ADMIN' || (role === 'OWNER' && !hasGrades),
    version: gradebook.revision,
  };
}

/** Типова шкала коледжу мока (D-F1): дисциплін з власною шкалою мок не веде. */
const COLLEGE_SCALE: GradeScale = 'FIVE';

/**
 * PUT …/grade-scale (`GradeScaleService.updateGradebookScale` у core): власник — поки немає оцінок, ADMIN — з
 * причиною й лише якщо всі оцінки вміщаються; null — знову типова коледжу. Застаріла версія — 409.
 */
function saveGradeScale(id: Uuid, body: GradebookScaleRequest): Response {
  const { gradebook, role, viewer } = access(id);
  if (role !== 'OWNER' && role !== 'ADMIN') return notOwner('Шкалу журналу обирає його власник.');
  const reason = requireReason(role, body.reason);
  if (typeof body.version !== 'number') throw badRequest('Перевірте запит.', [{ field: 'version', message: 'Вкажіть версію журналу.' }]);
  if (body.gradeScale !== null && !(body.gradeScale in GRADE_SCALE_BOUNDS)) {
    throw badRequest('Перевірте запит.', [{ field: 'gradeScale', message: 'Невідома шкала.' }]);
  }
  if (body.version !== gradebook.revision) return staleData();
  const next = body.gradeScale ?? COLLEGE_SCALE;
  const grades = [...gradebook.entries.values()].filter((entry) => entry.grade !== null);
  if (grades.length > 0 && next !== gradebook.gradeScale) {
    if (role !== 'ADMIN') {
      return problem({
        status: 422,
        slug: 'business-rule',
        code: 'SCALE_LOCKED',
        detail: 'У журналі вже є оцінки: шкалу змінює адміністратор із зазначенням причини.',
      });
    }
    const { min, max } = GRADE_SCALE_BOUNDS[next];
    const outside = grades.filter((entry) => (entry.grade as number) < min || (entry.grade as number) > max).length;
    if (outside > 0) {
      return problem({
        status: 422,
        slug: 'business-rule',
        code: 'GRADES_OUT_OF_NEW_SCALE',
        detail: `Оцінок поза шкалою ${min}–${max}: ${outside}. Спершу виправте їх.`,
        extensions: { outside },
      });
    }
  }
  const before = { scale: gradebook.gradeScale, source: gradebook.scaleSource };
  gradebook.gradeScale = next;
  gradebook.scaleSource = body.gradeScale === null ? 'COLLEGE' : 'GRADEBOOK';
  bump(gradebook);
  configAudit(gradebook, viewer, null, before, { scale: gradebook.gradeScale, source: gradebook.scaleSource }, reason);
  return HttpResponse.json(scaleDto(gradebook, role));
}

// ───────────────────────── Контрольні періоди ─────────────────────────

const markMap = () => new Map(state().marks.map((m) => [m.id, m]));

/** Стовпці журналу за датою й місцем (як сітка й `ControlPeriodGrid` у core). */
const gridOrder = (gradebook: StoredGradebook) =>
  [...gradebook.columns.values()].sort((a, b) => compareIsoDates(a.date, b.date) || a.position - b.position || a.subgroupNumber - b.subgroupNumber);

/** КП журналу для фільтра сітки (`GradebookDto.controlPeriods`). */
function controlPeriodRefs(gradebook: StoredGradebook): GradebookControlPeriodRef[] {
  return [...gradebook.controlPeriods.entries()]
    .filter(([columnId]) => gradebook.columns.has(columnId))
    .map(([columnId, kp]) => ({
      columnId,
      number: kp.number,
      title: kp.title,
      periodTitle: kp.periodTitle,
      startsOn: kp.startsOn,
      endsOn: kp.endsOn,
      detached: kp.detached,
      range: `kp${kp.number}`,
    }))
    .sort((a, b) => a.number - b.number);
}

/** КП одного студента за правилами стовпця: розрахунок і своє значення (клітинка КП з оцінкою й причиною). */
function studentControlPeriod(gradebook: StoredGradebook, kpId: Uuid, kp: StoredControlPeriod, studentId: Uuid) {
  const sources = sourceColumns(kp.rules, { startsOn: kp.startsOn, endsOn: kp.endsOn }, gridOrder(gradebook));
  const entry = gradebook.entries.get(key(kpId, studentId));
  return { entry, result: computeControlPeriod({ rules: kp.rules, sources, studentId, entries: gradebook.entries, marks: markMap(), override: cellOverride(entry) }) };
}

/** Значення КП у читанні журналу (`GradebookDto.derived`): студентів, яким нічого рахувати, сервер пропускає. */
function derivedOf(gradebook: StoredGradebook, columns: readonly GradebookColumnDto[], students: readonly GradebookStudentDto[]): GradebookDerivedDto[] {
  const result: GradebookDerivedDto[] = [];
  for (const column of columns) {
    const kp = column.kind === 'CONTROL_PERIOD' ? gradebook.controlPeriods.get(column.id) : undefined;
    if (!kp) continue;
    for (const row of students) {
      const { result: value } = studentControlPeriod(gradebook, column.id, kp, row.student.id);
      if (value.status === 'NO_GRADES') continue;
      result.push({
        columnId: column.id,
        studentId: row.student.id,
        value: value.value,
        status: value.status,
        overridden: value.status === 'OVERRIDDEN',
        reason: value.overrideReason,
      });
    }
  }
  return result;
}

// ───────────────────────── Для підсумкових (handlers/finals.ts) ─────────────────────────

/** Те, що мок підсумкових бере з журналу: роль читача, студенти, значення КП і екзамену, пари попереду. */
export interface MockFinalsInput {
  gradebookId: Uuid;
  semesterId: Uuid;
  scale: GradeScale;
  role: GradebookRole;
  actor: string;
  revision: number;
  studentIds: Uuid[];
  /** КП журналу за номером: значення — як у сітці (розрахунок чи своє), «на» — позначка в клітинці КП. */
  controlPeriods: Array<{ columnId: Uuid; label: string; values: Array<{ studentId: Uuid; value: number | null; notCertified: boolean }> }>;
  exam: { columnId: Uuid; label: string; values: Array<{ studentId: Uuid; value: number | null }> } | null;
  /** Пар, що ще попереду в семестрі (чек-лист: рано закривати). */
  pairsAhead: number;
  semesterEndsOn: IsoDate;
}

export function mockFinalsInput(id: Uuid): MockFinalsInput {
  const { gradebook, role, viewer } = access(id);
  const studentIds = gradebookStudents(gradebook).map((row) => row.student.id);
  const now = mockNow();
  const controlPeriods = [...gradebook.controlPeriods.entries()]
    .filter(([columnId]) => gradebook.columns.has(columnId))
    .sort(([, a], [, b]) => a.number - b.number)
    .map(([columnId, kp]) => ({
      columnId,
      label: kp.title,
      values: studentIds.map((studentId) => {
        const { entry, result } = studentControlPeriod(gradebook, columnId, kp, studentId);
        const notCertified = entry?.markId === MARK_NOT_CERTIFIED_ID && entry.grade === null;
        return { studentId, value: notCertified ? null : result.value, notCertified };
      }),
    }));
  const examColumn = [...gradebook.columns.values()].find((c) => c.kind === 'EXAM' && c.state !== 'HIDDEN') ?? null;
  const exam = examColumn
    ? {
        columnId: examColumn.id,
        label: examColumn.shortTitle ?? examColumn.title ?? 'Екзамен',
        values: studentIds.map((studentId) => ({ studentId, value: gradebook.entries.get(key(examColumn.id, studentId))?.grade ?? null })),
      }
    : null;
  const pairsAhead = [...gradebook.columns.values()].filter((c) => c.kind === 'LESSON' && c.state === 'ACTIVE' && !pairStarted(c, now)).length;
  return {
    gradebookId: gradebook.id,
    semesterId: gradebook.semesterId,
    scale: gradebook.gradeScale,
    role,
    actor: actorOf(viewer),
    revision: gradebook.revision,
    studentIds,
    controlPeriods,
    exam,
    pairsAhead,
    semesterEndsOn: ACTIVE_SEMESTER.endsOn,
  };
}

/** Закриття чи відкриття відомості: нова ревізія, запис в аудиті й `journal.changed` усім відкритим вкладкам. */
export function mockFinalsChanged(id: Uuid, before: Record<string, unknown> | null, after: Record<string, unknown> | null, reason: string | null): number {
  const gradebook = state().gradebooks.get(id);
  if (!gradebook) throw notFound(`Журнал з id ${id} не знайдено.`);
  bump(gradebook);
  configAudit(gradebook, viewerStore.get(), null, before, after, reason);
  emitServerEvent('journal.changed', { gradebookId: gradebook.id, revision: gradebook.revision });
  return gradebook.revision;
}

/** Стовпець КП з доступом читача (не КП — 404; чужий журнал без перегляду — як читання журналу). */
function controlPeriodOf(columnId: string): { gradebook: StoredGradebook; column: StoredColumn; kp: StoredControlPeriod; role: GradebookRole; viewer: MockGradebookViewer } {
  const { gradebook: found, column } = findColumnAnywhere(columnId);
  const kp = found.controlPeriods.get(column.id);
  if (column.kind !== 'CONTROL_PERIOD' || !kp) throw notFound(`Стовпця КП з id ${columnId} немає.`);
  const { gradebook, role, viewer } = access(found.id);
  return { gradebook, column, kp, role, viewer };
}

/** Студенти, яким читач може поставити своє значення: власник частини підгруп — лише своїм (D-F2). */
function overridableStudents(gradebook: StoredGradebook, role: GradebookRole, viewer: MockGradebookViewer, endsOn: IsoDate): Uuid[] {
  const own = ownSubgroups(gradebook, role, viewer);
  const spans = gradebook.split ? effectiveSubgroups(gradebook.semesterId, gradebook.group.id, gradebook.discipline.id) : null;
  return gradebookStudents(gradebook)
    .filter((row) => {
      if (!own) return true;
      const subgroup = spans ? subgroupOn(spans.get(row.student.id), endsOn) : null;
      return subgroup !== null && own.has(subgroup);
    })
    .map((row) => row.student.id);
}

function computationOf(gradebook: StoredGradebook, column: StoredColumn, kp: StoredControlPeriod, role: GradebookRole, viewer: MockGradebookViewer): ControlPeriodComputationDto {
  const bounds = { startsOn: kp.startsOn, endsOn: kp.endsOn };
  const editable = (role === 'OWNER' || role === 'ADMIN') && !kp.detached;
  const students: ControlPeriodStudentDto[] = gradebookStudents(gradebook).map((row) => {
    const { entry, result } = studentControlPeriod(gradebook, column.id, kp, row.student.id);
    const own = cellOverride(entry);
    return {
      studentId: row.student.id,
      status: result.status,
      value: result.value,
      computed: result.computed,
      average: result.average,
      used: result.used,
      skipped: result.skipped,
      override: own,
      entryId: entry?.id ?? null,
      entryVersion: entry?.version ?? null,
    };
  });
  return {
    columnId: column.id,
    gradebookId: gradebook.id,
    number: kp.number,
    title: kp.title,
    periodTitle: kp.periodTitle,
    startsOn: kp.startsOn,
    endsOn: kp.endsOn,
    detached: kp.detached,
    mode: kp.rules.mode,
    includeKinds: [...kp.rules.includeKinds],
    rounding: kp.rules.rounding,
    decimals: kp.rules.decimals,
    minGrades: kp.rules.minGrades,
    scale: gradebook.gradeScale,
    editable,
    writeNeedsReason: role === 'ADMIN',
    overridable: editable ? overridableStudents(gradebook, role, viewer, kp.endsOn) : [],
    version: kp.version,
    columns: gridOrder(gradebook)
      .filter((c) => c.id !== column.id)
      .map((c) => {
        const exclusion = exclusionOf(kp.rules, bounds, c);
        const ticked = kp.rules.marked.find((m) => m.columnId === c.id)?.included ?? null;
        return {
          id: c.id,
          kind: c.kind,
          state: c.state,
          date: c.date,
          pair: c.pair,
          title: c.title,
          shortTitle: c.shortTitle,
          countsInAverage: c.countsInAverage,
          included: exclusion === null,
          exclusion,
          ticked,
        };
      }),
    students,
  };
}

const ROUNDINGS: readonly string[] = ['HALF_UP', 'FLOOR', 'CEIL'];
const OVERRIDE_REASON_MAX = 300;

/**
 * PUT …/computation (`ComputationRequest` у core, lane 1-1a): налаштування цілком з версією (застаріла — 409) і
 * зміни своїх значень окремих студентів з `baseVersion` клітинки КП. Змінює власник (своїм студентам) або ADMIN з
 * причиною; відʼєднаний від календаря КП — 422.
 */
function saveComputation(columnId: string, body: ControlPeriodComputationRequest): Response {
  const { gradebook, column, kp, role, viewer } = controlPeriodOf(columnId);
  if (role !== 'OWNER' && role !== 'ADMIN') return notOwner('Налаштування КП змінює власник журналу.');
  requireOpen(gradebook);
  if (kp.detached) {
    return problem({ status: 422, slug: 'business-rule', code: 'COLUMN_ORPHANED', detail: 'Періоду цього КП уже немає в календарі: стовпець лише для перегляду.' });
  }
  const reason = requireReason(role, body.reason);
  const errors: FieldErrorDto[] = [];
  if (typeof body.version !== 'number') errors.push({ field: 'version', message: 'Вкажіть версію налаштувань.' });
  if (body.mode !== 'PERIOD_AUTO' && body.mode !== 'EXPLICIT') errors.push({ field: 'mode', message: 'Вкажіть, які стовпці рахувати.' });
  if (!ROUNDINGS.includes(body.rounding)) errors.push({ field: 'rounding', message: 'Вкажіть округлення.' });
  if (body.decimals !== 0 && body.decimals !== 1) errors.push({ field: 'decimals', message: 'Знаків після коми — 0 або 1.' });
  if (!Number.isInteger(body.minGrades) || body.minGrades < 1 || body.minGrades > MIN_GRADES_MAX) {
    errors.push({ field: 'minGrades', message: `Найменша кількість оцінок — від 1 до ${MIN_GRADES_MAX}.` });
  }
  if (!Array.isArray(body.includeKinds) || body.includeKinds.some((kind) => !(SOURCE_KINDS as readonly string[]).includes(kind))) {
    errors.push({ field: 'includeKinds', message: 'Вкажіть види стовпців.' });
  }
  const known = new Set([...gradebook.columns.values()].filter((c) => c.kind !== 'CONTROL_PERIOD').map((c) => c.id));
  const marked = body.marked ?? [];
  if (marked.some((m) => !known.has(m.columnId))) errors.push({ field: 'marked', message: 'Такого стовпця в журналі немає.' });
  if (new Set(marked.map((m) => m.columnId)).size !== marked.length) errors.push({ field: 'marked', message: 'Стовпець позначено двічі.' });
  if (body.mode === 'EXPLICIT' && !marked.some((m) => m.included)) errors.push({ field: 'marked', message: 'Позначте хоча б один стовпець.' });
  if (body.mode === 'PERIOD_AUTO' && Array.isArray(body.includeKinds) && body.includeKinds.length === 0) {
    errors.push({ field: 'includeKinds', message: 'Оберіть хоча б один вид стовпців.' });
  }
  const changes = body.overrides ?? [];
  if (new Set(changes.map((c) => c.studentId)).size !== changes.length) errors.push({ field: 'overrides', message: 'Студента вказано двічі.' });
  if (errors.length > 0) throw badRequest('Перевірте налаштування КП.', errors);
  if (body.version !== kp.version) return staleData();

  const overrides: ControlPeriodOverrideChange[] = body.overrides ?? [];
  const allowed = new Set(overridableStudents(gradebook, role, viewer, kp.endsOn));
  const members = new Set(gradebookStudents(gradebook).map((row) => row.student.id));
  const { max, min } = GRADE_SCALE_BOUNDS[gradebook.gradeScale];
  for (const change of overrides) {
    if (!members.has(change.studentId)) {
      return problem({ status: 422, slug: 'business-rule', code: 'STUDENT_NOT_IN_GRADEBOOK', detail: 'Цього студента немає в журналі.' });
    }
    if (!allowed.has(change.studentId)) {
      return problem({ status: 403, slug: 'forbidden', code: 'OTHER_SUBGROUP', detail: 'Цей студент в іншій підгрупі: його КП змінює викладач тієї підгрупи.' });
    }
    if (change.grade !== null && !change.reason?.trim()) {
      return problem({ status: 422, slug: 'business-rule', code: 'OVERRIDE_REASON_REQUIRED', detail: 'Своє значення КП ставлять лише з причиною.' });
    }
    if (change.grade !== null && (!Number.isInteger(change.grade) || change.grade < min || change.grade > max)) {
      return problem({ status: 422, slug: 'business-rule', code: 'GRADE_OUT_OF_SCALE', detail: `Оцінка в цьому журналі — ціле число від ${min} до ${max}.` });
    }
    if ((change.reason?.trim().length ?? 0) > OVERRIDE_REASON_MAX) {
      throw badRequest('Перевірте налаштування КП.', [{ field: 'overrides', message: 'Причина — не більше 300 символів.' }]);
    }
    const current = gradebook.entries.get(key(column.id, change.studentId));
    if ((change.baseVersion ?? null) !== (current?.version ?? null)) return staleData();
  }

  const before = { ...kp.rules, version: kp.version };
  kp.rules = {
    mode: body.mode,
    includeKinds: [...body.includeKinds],
    rounding: body.rounding,
    decimals: body.decimals,
    minGrades: body.minGrades,
    marked: marked.map((m) => ({ columnId: m.columnId, included: m.included })),
  };
  kp.version += 1;
  const now = mockNow().toISOString();
  for (const change of overrides) {
    const cell = key(column.id, change.studentId);
    const current = gradebook.entries.get(cell);
    if (change.grade === null) {
      if (current) gradebook.entries.delete(cell);
      continue;
    }
    gradebook.entries.set(cell, {
      id: current?.id ?? mockId('gradebook-entry', `${cell}-override`),
      columnId: column.id,
      studentId: change.studentId,
      grade: change.grade,
      markId: null,
      comment: current?.comment ?? null,
      labelId: current?.labelId ?? null,
      overrideReason: change.reason?.trim() ?? null,
      version: current ? current.version + 1 : 0,
      updatedAt: now,
      updatedBy: actorOf(viewer),
    });
  }
  bump(gradebook);
  configAudit(gradebook, viewer, column.id, before, { ...kp.rules, version: kp.version }, reason);
  return HttpResponse.json(computationOf(gradebook, column, kp, role, viewer));
}

/** Хто «в іншій вкладці» змінює клітинку в моку живого оновлення (синтетичний викладач). */
export const REMOTE_EDITOR = 'Колега Т. В.';

/**
 * Мок «інша вкладка»: інший викладач змінює клітинку (типово — першому студентові в останній пари всієї групи, що
 * почалася), ревізія росте, і всі відкриті потоки подій отримують `journal.changed` — як від `JournalSseRelay`.
 */
export function simulateRemoteEdit(
  id: Uuid,
  change: { columnId?: Uuid; studentId?: Uuid; grade?: number } = {},
): { columnId: Uuid; studentId: Uuid; grade: number; revision: number } {
  const gradebook = state().gradebooks.get(id);
  if (!gradebook) throw notFound(`Журнал з id ${id} не знайдено.`);
  const now = mockNow();
  const started = [...gradebook.columns.values()]
    .filter((c) => c.kind === 'LESSON' && c.state === 'ACTIVE' && c.subgroupNumber === 0 && pairStarted(c, now))
    .sort((a, b) => compareIsoDates(a.date, b.date) || a.position - b.position);
  const column = change.columnId ? gradebook.columns.get(change.columnId) : started.at(-1);
  const studentId =
    change.studentId ?? gradebookStudents(gradebook).find((row) => column && isMemberOn(row.student.id, gradebook.group.id, column.date))?.student.id;
  if (!column || !studentId) throw notFound('Немає клітинки для зміни.');
  const cell = key(column.id, studentId);
  const current = gradebook.entries.get(cell);
  const { max } = GRADE_SCALE_BOUNDS[gradebook.gradeScale];
  const grade = change.grade ?? (current?.grade === max ? max - 1 : max);
  gradebook.entries.set(cell, {
    id: current?.id ?? mockId('gradebook-entry', `${cell}-remote`),
    columnId: column.id,
    studentId,
    grade,
    markId: current?.markId ?? null,
    comment: current?.comment ?? null,
    labelId: current?.labelId ?? null,
    overrideReason: null,
    version: current ? current.version + 1 : 0,
    updatedAt: now.toISOString(),
    updatedBy: REMOTE_EDITOR,
  });
  gradebook.revision += 1;
  gradebook.lastEntryAt = now.toISOString();
  emitServerEvent('journal.changed', { gradebookId: gradebook.id, revision: gradebook.revision });
  return { columnId: column.id, studentId, grade, revision: gradebook.revision };
}

/** ETag: ревізія, зміни контингенту й роль (§11.4) — інша роль бачить інше тіло. */
const etagOf = (gradebook: StoredGradebook, role: GradebookRole) => `"r${gradebook.revision}-c${contingentStamp()}-${role}"`;

// ───────────────────────── Пакетний запис ─────────────────────────

function snapshot(entry: StoredEntry | null): GradebookEntrySnapshot | null {
  if (!entry) return null;
  const markCode = entry.markId ? (state().marks.find((m) => m.id === entry.markId)?.code ?? null) : null;
  return { grade: entry.grade, markCode, comment: entry.comment, labelId: entry.labelId, overrideReason: entry.overrideReason };
}

const SOURCES: readonly GradebookEntrySource[] = ['GRID', 'PASTE', 'PHONE', 'OFFLINE_SYNC'];
const has = (op: GradebookEntryOp, field: keyof GradebookEntryOp) => Object.prototype.hasOwnProperty.call(op, field) && op[field] !== undefined;

function validateBatch(body: GradebookEntryBatchRequest, role: GradebookRole): void {
  const errors: FieldErrorDto[] = [];
  if (typeof body.atomic !== 'boolean') errors.push({ field: 'atomic', message: 'Вкажіть, чи пакет атомарний' });
  if (!SOURCES.includes(body.source)) errors.push({ field: 'source', message: 'Невідоме джерело запису' });
  if (!Array.isArray(body.ops) || body.ops.length === 0) errors.push({ field: 'ops', message: 'Немає жодної дії' });
  else if (body.ops.length > BATCH_MAX_OPS) errors.push({ field: 'ops', message: `Не більше ${BATCH_MAX_OPS} дій за раз` });
  else {
    body.ops.forEach((op, index) => {
      for (const field of ['opId', 'columnId', 'studentId'] as const) {
        if (typeof op[field] !== 'string' || op[field] === '') errors.push({ field: `ops[${index}].${field}`, message: 'Обовʼязкове поле' });
      }
    });
  }
  if (role === 'ADMIN' && !body.reason?.trim()) errors.push({ field: 'reason', message: REASON_REQUIRED });
  if (errors.length > 0) throw badRequest('Перевірте пакет змін.', errors);
}

interface BatchContext {
  gradebook: StoredGradebook;
  role: GradebookRole;
  viewer: MockGradebookViewer;
  now: Date;
  entries: Map<string, StoredEntry>;
  spans: ReturnType<typeof effectiveSubgroups> | null;
  actor: string;
}

const rejected = (opId: Uuid, code: string, detail: string): GradebookEntryOpResult => ({ opId, status: 'REJECTED', problem: { code, detail } });

/** Одна дія над робочою копією клітинок; повертає результат і (для APPLIED) запис аудиту. */
function applyOp(ctx: BatchContext, op: GradebookEntryOp): { result: GradebookEntryOpResult; audit?: { before: StoredEntry | null; after: StoredEntry | null } } {
  const column = ctx.gradebook.columns.get(op.columnId);
  if (!column || (ctx.role === 'SUBSTITUTE' && !isOwnSubstituteColumn(column, ctx.viewer))) {
    return { result: rejected(op.opId, 'COLUMN_NOT_FOUND', 'Такого стовпця в журналі немає.') };
  }
  const own = ownSubgroups(ctx.gradebook, ctx.role, ctx.viewer);
  const reason = readOnlyReason(column, ctx.role, ctx.viewer, ctx.now, own);
  if (reason) return { result: rejected(op.opId, reason === 'READ_ONLY_ROLE' ? 'JOURNAL_NOT_OWNER' : reason, OP_PROBLEMS[reason] ?? 'Запис неможливий.') };
  const student = findStudent(op.studentId);
  if (!student || !isMemberOn(op.studentId, ctx.gradebook.group.id, column.date)) {
    return { result: rejected(op.opId, 'STUDENT_NOT_IN_GRADEBOOK', 'Студент не в групі на дату цього стовпця.') };
  }
  if (ctx.spans && column.subgroupNumber > 0 && subgroupOn(ctx.spans.get(op.studentId), column.date) !== column.subgroupNumber) {
    return { result: rejected(op.opId, 'STUDENT_NOT_IN_GRADEBOOK', `Студент не в ${column.subgroupNumber} підгрупі на цю дату.`) };
  }
  // стовпець усієї групи (модуль, контрольна): власник своєї підгрупи пише лише своїм студентам
  const studentSubgroup = ctx.spans ? subgroupOn(ctx.spans.get(op.studentId), column.date) : null;
  if (own && column.subgroupNumber === 0 && (studentSubgroup === null || !own.has(studentSubgroup))) {
    return { result: rejected(op.opId, 'OTHER_SUBGROUP', 'Цей студент в іншій підгрупі: його оцінки ставить викладач тієї підгрупи.') };
  }
  const cell = key(op.columnId, op.studentId);
  const current = ctx.entries.get(cell) ?? null;
  if (has(op, 'baseVersion') && (op.baseVersion ?? null) !== (current?.version ?? null)) {
    return { result: { opId: op.opId, status: 'CONFLICT', current, problem: { code: 'ENTRY_CHANGED', detail: 'Клітинку вже змінив хтось інший.' } } };
  }

  let next: StoredEntry | null;
  if (op.clear) {
    next = null;
  } else {
    let { grade, markId, comment, labelId, overrideReason } = current ?? { grade: null, markId: null, comment: null, labelId: null, overrideReason: null };
    let commentPublic = current?.commentPublic ?? false;
    if (has(op, 'grade')) {
      const value = op.grade ?? null;
      const { min, max } = GRADE_SCALE_BOUNDS[ctx.gradebook.gradeScale];
      if (value !== null && (!Number.isInteger(value) || value < min || value > max)) {
        return { result: rejected(op.opId, 'GRADE_OUT_OF_SCALE', `Оцінка в цьому журналі — ціле число від ${min} до ${max}.`) };
      }
      grade = value;
    }
    if (has(op, 'markCode')) {
      const code = op.markCode?.trim() ?? '';
      if (code === '') markId = null;
      else {
        // «Н» і «н» — та сама позначка (§11.6)
        const mark = visibleMarks(ctx.viewer).find((m) => m.active && m.code.toLocaleLowerCase('uk') === code.toLocaleLowerCase('uk'));
        if (!mark) return { result: rejected(op.opId, 'MARK_UNKNOWN', `Позначки «${code}» немає в довіднику.`) };
        markId = mark.id;
      }
    }
    if (has(op, 'comment')) {
      const text = op.comment?.trim() ?? '';
      if (text.length > COMMENT_MAX) return { result: rejected(op.opId, 'COMMENT_TOO_LONG', `Коментар — не більше ${COMMENT_MAX} символів.`) };
      comment = text || null;
    }
    // як `EntryBatchService` у core: показати можна лише коментар, без нього прапорець не тримається (DEC-16)
    if (has(op, 'commentPublic')) {
      commentPublic = op.commentPublic === true;
      if (commentPublic && comment === null) {
        return { result: rejected(op.opId, 'COMMENT_PUBLIC_WITHOUT_COMMENT', 'Студент може бачити лише коментар: спершу напишіть його.') };
      }
    }
    commentPublic = commentPublic && comment !== null;
    if (has(op, 'labelId')) {
      if (op.labelId && !visibleLabels(ctx.viewer).some((l) => l.id === op.labelId && l.target === 'CELL' && l.active)) {
        return { result: rejected(op.opId, 'LABEL_UNKNOWN', 'Такої мітки клітинки немає.') };
      }
      labelId = op.labelId ?? null;
    }
    if (has(op, 'overrideReason')) {
      if (op.overrideReason && column.kind !== 'CONTROL_PERIOD') {
        return { result: rejected(op.opId, 'OVERRIDE_NOT_ALLOWED', 'Причину ручного значення вказують лише для КП.') };
      }
      overrideReason = op.overrideReason?.trim() || null;
    }
    // ручне значення КП — лише з причиною; без оцінки причина не тримається
    if (column.kind === 'CONTROL_PERIOD') {
      if (grade === null) overrideReason = null;
      else if (!overrideReason) return { result: rejected(op.opId, 'OVERRIDE_REASON_REQUIRED', 'Своє значення КП ставлять лише з причиною.') };
    }
    const empty = grade === null && markId === null && comment === null && labelId === null;
    next = empty
      ? null
      : {
          id: current?.id ?? mockId('gradebook-entry', `${cell}-${crypto.randomUUID()}`),
          columnId: op.columnId,
          studentId: op.studentId,
          grade,
          markId,
          comment,
          commentPublic,
          labelId,
          overrideReason,
          version: current ? current.version + 1 : 0,
          updatedAt: ctx.now.toISOString(),
          updatedBy: ctx.actor,
        };
  }
  if (next) ctx.entries.set(cell, next);
  else ctx.entries.delete(cell);
  return { result: { opId: op.opId, status: 'APPLIED', entry: next }, audit: { before: current, after: next } };
}

function runBatch(id: Uuid, body: GradebookEntryBatchRequest): Response {
  const { gradebook, role, viewer } = access(id);
  validateBatch(body, role);
  if (role === 'CURATOR') return notOwner('Куратор переглядає журнал, але не вносить оцінок.');
  if (role === 'VIEWER') return notOwner('Журнал іншої дисципліни можна лише переглядати.');
  requireOpen(gradebook);
  const now = mockNow();
  const ctx: BatchContext = {
    gradebook,
    role,
    viewer,
    now,
    entries: new Map(gradebook.entries),
    spans: gradebook.split ? effectiveSubgroups(gradebook.semesterId, gradebook.group.id, gradebook.discipline.id) : null,
    actor: actorOf(viewer),
  };
  const results: GradebookEntryOpResult[] = [];
  const audits: Array<{ op: GradebookEntryOp; before: StoredEntry | null; after: StoredEntry | null }> = [];
  const seenInBatch = new Map<Uuid, GradebookEntryOpResult>();
  for (const op of body.ops) {
    const earlier = state().clientOps.get(op.opId) ?? seenInBatch.get(op.opId);
    if (earlier) {
      results.push({ opId: op.opId, status: 'DUPLICATE', entry: earlier.entry ?? null });
      continue;
    }
    const { result, audit } = applyOp(ctx, op);
    results.push(result);
    if (result.status === 'APPLIED') seenInBatch.set(op.opId, result);
    if (audit) audits.push({ op, ...audit });
  }

  const failed = results.some((r) => r.status === 'CONFLICT' || r.status === 'REJECTED');
  if (body.atomic && failed) {
    // атомарний пакет (вставка): нічого не збережено
    return problem({
      status: 422,
      slug: 'business-rule',
      code: 'GRADEBOOK_BATCH_REJECTED',
      detail: 'Пакет відхилено: частину клітинок записати не можна, нічого не збережено.',
      extensions: { results },
    });
  }
  if (audits.length > 0) {
    gradebook.entries = ctx.entries;
    gradebook.revision += 1;
    gradebook.lastEntryAt = now.toISOString();
    for (const [opId, result] of seenInBatch) state().clientOps.set(opId, result);
    for (const { op, before, after } of audits) {
      const kind: GradebookAuditOp = before === null ? 'CREATE' : after === null ? 'DELETE' : 'UPDATE';
      state().audit.push({
        id: mockId('gradebook-audit', crypto.randomUUID()),
        gradebookId: gradebook.id,
        at: now.toISOString(),
        actor: ctx.actor,
        op: kind,
        columnId: op.columnId,
        studentId: op.studentId,
        before: snapshot(before),
        after: snapshot(after),
        reason: body.reason?.trim() || null,
        source: body.source,
      });
    }
  }
  return HttpResponse.json({ revision: gradebook.revision, results, warnings: batchWarnings(body.ops, results, now) });
}

/**
 * Підказки до записаного (J-13): оцінка студентові, який зараз в академвідпустці (запис дозволено — він був у групі
 * на дату пари, — але варто перевірити).
 */
function batchWarnings(ops: readonly GradebookEntryOp[], results: readonly GradebookEntryOpResult[], now: Date): GradebookEntryWarning[] {
  const applied = new Set(results.filter((r) => r.status === 'APPLIED').map((r) => r.opId));
  const today = kyivClock(now).date;
  return ops
    .filter((op) => applied.has(op.opId) && op.grade != null && studentStatus(op.studentId, today) === 'ACADEMIC_LEAVE')
    .map((op) => ({
      opId: op.opId,
      columnId: op.columnId,
      studentId: op.studentId,
      code: 'STUDENT_ON_LEAVE',
      detail: 'Студент зараз в академвідпустці: перевірте, чи оцінка за цю дату.',
    }));
}

function teacherRefById(id: Uuid): TeacherRef | undefined {
  for (const gradebook of state().gradebooks.values()) {
    const owner = gradebook.owners.find((t) => t.id === id);
    if (owner) return owner;
  }
  return id === KRENTSIN.id ? KRENTSIN : undefined;
}

// ───────────────────────── Власні стовпці ─────────────────────────

const CUSTOM_KINDS: readonly GradebookColumnKind[] = ['CONTROL_PERIOD', 'MODULE', 'CONTROL', 'LAB', 'COURSE_PROJECT', 'EXAM', 'OTHER'];

function requireEditor(role: GradebookRole): void {
  if (role !== 'OWNER' && role !== 'ADMIN') throw notOwner('Стовпці журналу змінює лише його власник.');
}

/** Мітку студента ставить власник чи адміністратор; мітку на всю групу — ще й куратор (припущення core). */
function requireStudentLabelWriter(role: GradebookRole, wholeGroup: boolean): void {
  if (role === 'OWNER' || role === 'ADMIN') return;
  if (role === 'CURATOR' && wholeGroup) return;
  throw notOwner(role === 'CURATOR' ? 'Куратор ставить лише мітки на всю групу.' : 'Це може лише власник журналу.');
}

/** Хто в аудиті: викладач облікового запису, без нього — «Адміністратор» (як `GradebookAccess.actor` у core). */
function actorOf(viewer: MockGradebookViewer): string {
  return (viewer.teacherId ? teacherRefById(viewer.teacherId)?.shortName : null) ?? 'Адміністратор';
}

/** ADMIN пише лише з причиною: 400 на `reason` (`EntryBatchService.requireReason` у core). */
function requireReason(role: GradebookRole, reason: string | null | undefined): string | null {
  const stripped = reason?.trim() || null;
  if (role === 'ADMIN' && !stripped) throw badRequest('Перевірте запит.', [{ field: 'reason', message: REASON_REQUIRED }]);
  return stripped;
}

/** Вид власного стовпця: LESSON створює розклад (422), КП — фаза 1b (422), як `requireCustomKind` у core. */
function customKindProblem(kind: string): Response | null {
  if (kind === 'LESSON') return notCustom();
  if (kind === 'CONTROL_PERIOD') {
    return problem({
      status: 422,
      slug: 'business-rule',
      code: 'COLUMN_KIND_NOT_SUPPORTED',
      detail: 'Стовпці контрольного періоду додає календар коледжу: вони зʼявляються в кінці кожного КП самі.',
    });
  }
  return null;
}

/** Опис стовпця в аудиті CONFIG / DELETE_COLUMN (`CustomColumnService.describe` у core). */
function describeColumn(column: StoredColumn): Record<string, unknown> {
  return {
    kind: column.kind,
    title: column.title,
    shortTitle: column.shortTitle,
    date: column.date,
    pair: column.pair,
    subgroup: column.subgroupNumber,
    labelId: column.labelId,
    countsInAverage: column.countsInAverage,
    colour: column.colour ?? null,
    colourMeaning: column.colourMeaning ?? null,
  };
}

/** Опис мітки студента в аудиті CONFIG (`StudentLabelService.describe` у core). */
function describeStudentLabel(label: GradebookStudentLabelDto): Record<string, unknown> {
  return { studentLabelId: label.id, labelId: label.labelId, gradebookId: label.gradebookId, validFrom: label.validFrom, validTo: label.validTo };
}

/** Запис аудиту налаштувань: стовпець чи мітка студента. */
function configAudit(
  gradebook: StoredGradebook,
  viewer: MockGradebookViewer,
  columnId: Uuid | null,
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
  reason: string | null,
  op: 'CONFIG' | 'DELETE_COLUMN' = 'CONFIG',
  studentId: Uuid | null = null,
): void {
  state().audit.push({
    id: mockId('gradebook-audit', crypto.randomUUID()),
    gradebookId: gradebook.id,
    at: mockNow().toISOString(),
    actor: actorOf(viewer),
    op,
    columnId,
    studentId,
    before,
    after,
    reason,
    source: null,
  });
}

function validateColumn(gradebook: StoredGradebook, body: GradebookColumnRequest): void {
  const errors: FieldErrorDto[] = [];
  if (!CUSTOM_KINDS.includes(body.kind)) errors.push({ field: 'kind', message: 'Оберіть вид стовпця' });
  const title = body.title?.trim() ?? '';
  if (title === '') errors.push({ field: 'title', message: 'Обовʼязкове поле' });
  else if (title.length > TITLE_MAX) errors.push({ field: 'title', message: `Не більше ${TITLE_MAX} символів` });
  if ((body.shortTitle?.trim().length ?? 0) > SHORT_TITLE_MAX) errors.push({ field: 'shortTitle', message: `Не більше ${SHORT_TITLE_MAX} символів` });
  if (!isIsoDate(body.date) || compareIsoDates(body.date, ACTIVE_SEMESTER.startsOn) < 0 || compareIsoDates(body.date, ACTIVE_SEMESTER.endsOn) > 0) {
    errors.push({ field: 'date', message: 'Дата в межах семестру' });
  }
  const subgroup = body.subgroupNumber ?? 0;
  if (subgroup !== 0 && !gradebook.subgroups.includes(subgroup)) errors.push({ field: 'subgroupNumber', message: 'Немає такої підгрупи' });
  if (body.labelId && !visibleLabels(viewerStore.get()).some((l) => l.id === body.labelId && l.target === 'COLUMN')) {
    errors.push({ field: 'labelId', message: 'Такої мітки стовпця немає' });
  }
  if (errors.length > 0) throw badRequest('Перевірте стовпець.', errors);
}

/** Відомість закрито (lane 3-1a): будь-який запис оцінок чи стовпців — 409 `FINALS_LOCKED`. */
function requireOpen(gradebook: StoredGradebook): void {
  if (!isGradebookClosed(gradebook.id)) return;
  throw problem({
    status: 409,
    slug: 'conflict',
    code: 'FINALS_LOCKED',
    title: 'Відомість закрито',
    detail: 'Відомість закрито: зміни не збережено. Відкрити її знову може адміністратор.',
  });
}

function staleData(): Response {
  return problem({
    status: 409,
    slug: 'stale-data',
    title: 'Дані змінилися',
    detail: 'Цей запис уже змінив хтось інший. Оновіть сторінку й внесіть зміни ще раз.',
  });
}

function getColumn(gradebook: StoredGradebook, columnId: string): StoredColumn {
  const column = gradebook.columns.get(columnId);
  if (!column) throw notFound(`Стовпець з id ${columnId} не знайдено.`);
  return column;
}

function notCustom(): Response {
  return problem({ status: 422, slug: 'business-rule', code: 'COLUMN_NOT_CUSTOM', detail: 'Стовпці пар створює й змінює розклад.' });
}

function bump(gradebook: StoredGradebook): void {
  gradebook.revision += 1;
}

function saveColumnColour(
  gradebook: StoredGradebook,
  current: StoredColumn,
  body: GradebookColumnColourRequest,
  role: GradebookRole,
  viewer: MockGradebookViewer,
  reason: string | null,
): Response {
  if (body.version !== current.version) return staleData();
  const errors: FieldErrorDto[] = [];
  if (body.colour !== '' && !COLUMN_COLOURS.includes(body.colour)) errors.push({ field: 'colour', message: 'Такого кольору в палітрі немає' });
  const meaning = body.colourMeaning?.trim() || null;
  if (meaning && meaning.length > COLOUR_MEANING_MAX) errors.push({ field: 'colourMeaning', message: `Не більше ${COLOUR_MEANING_MAX} символів` });
  if (errors.length > 0) throw badRequest('Перевірте колір стовпця.', errors);
  if (body.kind !== current.kind) errors.push({ field: 'kind', message: 'Вид стовпця не змінюється: створіть новий стовпець.' });
  if (errors.length > 0) throw badRequest('Перевірте колір стовпця.', errors);
  const colour = body.colour === '' ? null : body.colour;
  const next: StoredColumn = { ...current, colour, colourMeaning: colour ? meaning : null, version: current.version + 1 };
  gradebook.columns.set(next.id, next);
  bump(gradebook);
  configAudit(gradebook, viewer, next.id, describeColumn(current), describeColumn(next), reason);
  return HttpResponse.json(toColumnDto(gradebook, next, role, viewer));
}

/** Стовпець і його журнал за id стовпця (тема пари: шлях без id журналу). */
function findColumnAnywhere(columnId: string): { gradebook: StoredGradebook; column: StoredColumn } {
  for (const gradebook of state().gradebooks.values()) {
    const column = gradebook.columns.get(columnId);
    if (column) return { gradebook, column };
  }
  throw notFound(`Стовпець з id ${columnId} не знайдено.`);
}

/** PUT /me/journal/columns/{columnId}/log: тема пари з версією запису (D-F3). */
function saveLessonTopic(columnId: string, body: GradebookLessonLogRequest): Response {
  const { gradebook: found } = findColumnAnywhere(columnId);
  const { gradebook, role, viewer } = access(found.id);
  const column = gradebook.columns.get(columnId) as StoredColumn;
  // чужий журнал (VIEWER), куратор чи заміна не на своїй парі: як будь-який запис у стовпець
  const blocked = readOnlyReason(column, role, viewer, mockNow(), ownSubgroups(gradebook, role, viewer));
  if (column.kind !== 'LESSON') return problem({ status: 422, slug: 'business-rule', code: 'TOPIC_NOT_LESSON', detail: 'Тему має лише пара розкладу.' });
  if (blocked === 'READ_ONLY_ROLE') return notOwner(OP_PROBLEMS.READ_ONLY_ROLE as string);
  // тему планують наперед і тримають у прихованому стовпці (`LessonLogService.TOPIC_ALLOWED` у core)
  if (blocked && blocked !== 'PAIR_NOT_STARTED' && blocked !== 'COLUMN_HIDDEN') return problem({ status: 422, slug: 'business-rule', code: blocked, detail: OP_PROBLEMS[blocked] ?? 'Запис неможливий.' });
  const reason = requireReason(role, body.reason);
  const current = gradebook.log.get(columnId) ?? null;
  if ((body.version ?? null) !== (current?.version ?? null)) return staleData();
  const topic = body.topic?.trim() || null;
  if (topic && topic.length > TOPIC_MAX) throw badRequest('Перевірте тему.', [{ field: 'topic', message: `Не більше ${TOPIC_MAX} символів` }]);
  const next: GradebookLessonLogDto = {
    columnId,
    topic,
    version: current ? current.version + 1 : 0,
    updatedAt: new Date().toISOString(),
    updatedBy: viewer.admin ? 'Адміністратор' : 'Викладач',
  };
  gradebook.log.set(columnId, next);
  bump(gradebook);
  configAudit(gradebook, viewer, columnId, current ? { topic: current.topic ?? null } : null, { topic }, reason);
  return HttpResponse.json(next);
}

function toColumnDto(gradebook: StoredGradebook, column: StoredColumn, role: GradebookRole, viewer: MockGradebookViewer): GradebookColumnDto {
  const reason = readOnlyReason(column, role, viewer, mockNow(), ownSubgroups(gradebook, role, viewer));
  const entryCount = [...gradebook.entries.values()].filter((e) => e.columnId === column.id).length;
  return { ...column, writable: reason === null, readOnlyReason: reason, entryCount };
}

// ───────────────────────── Мітки студентів, CSV ─────────────────────────

function gradebookStudentLabels(gradebook: StoredGradebook): GradebookStudentLabelDto[] {
  const studentIds = new Set(groupMembers(gradebook.group.id, ACTIVE_SEMESTER.startsOn, ACTIVE_SEMESTER.endsOn).map((m) => m.student.id));
  return state().studentLabels.filter((l) => studentIds.has(l.studentId) && (l.gradebookId === null || l.gradebookId === gradebook.id));
}

/** CSV як у core (`GradebookCsv`): BOM, «;», CRLF, «19.10 п.1», клітинка — «5 в». */
const EXPORT_TYPES = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pdf: 'application/pdf',
} as const;

/** Файл вивантаження: тип, назва в `Content-Disposition` і ETag ревізії, як у core (вміст — заглушка моку). */
function exportFile(name: string, format: keyof typeof EXPORT_TYPES, revision: number): Response {
  const safe = name.replace(/[\\/:*?"<>|]/g, '_');
  return new HttpResponse(new Blob([`MSW: ${safe}`], { type: EXPORT_TYPES[format] }), {
    headers: {
      'Content-Type': EXPORT_TYPES[format],
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(safe)}`,
      ETag: `"r${revision}"`,
      'Cache-Control': 'no-cache, private',
    },
  });
}

export function gradebookCsv(gradebook: GradebookDto): string {
  const codes = new Map(gradebook.marks.map((m) => [m.id, m.code]));
  const cells = new Map(gradebook.entries.map((e) => [key(e.columnId, e.studentId), e]));
  const day = (date: IsoDate) => `${date.slice(8, 10)}.${date.slice(5, 7)}`;
  const title = (column: GradebookColumnDto) => {
    const base = column.kind === 'LESSON' ? `${day(column.date)} п.${column.pair ?? ''}` : (column.shortTitle ?? column.title ?? '');
    return column.subgroupNumber > 0 ? `${base} пг.${column.subgroupNumber}` : base;
  };
  const quote = (value: string) => (/[;"\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value);
  const lines = [['№', 'Студент', ...gradebook.columns.map(title)]];
  for (const row of gradebook.students) {
    lines.push([
      String(row.position),
      row.student.fullName,
      ...gradebook.columns.map((column) => {
        const entry = cells.get(key(column.id, row.student.id));
        if (!entry) return '';
        const code = entry.markId ? codes.get(entry.markId) : undefined;
        return [entry.grade === null ? null : String(entry.grade), code ?? null].filter((part) => part !== null).join(' ');
      }),
    ]);
  }
  return `\uFEFF${lines.map((line) => line.map(quote).join(';')).join('\r\n')}\r\n`;
}

// ───────────────────────── Довідники викладача ─────────────────────────

const COLOR_TOKENS: readonly string[] = ['neutral', 'accent', 'change', 'cancel', 'add', 'room', 'danger'];

function requireLinkedTeacher(): MockGradebookViewer {
  const viewer = viewerStore.get();
  if (!viewer.teacherId) throw problem({ status: 403, slug: 'forbidden', code: 'teacher-not-linked', detail: 'Обліковий запис не повʼязаний з викладачем.' });
  return viewer;
}

/** Своя позначка чи мітка: коледжу — 403, чужа чи невідома — 404. */
function ownItem<T extends { id: Uuid; scope: string }>(items: T[], id: Uuid, viewer: MockGradebookViewer, noun: string): T {
  const item = items.find((i) => i.id === id);
  if (!item || (item.scope === 'TEACHER' && !ownedBy(id, viewer))) throw notFound(`${noun} з id ${id} не знайдено.`);
  if (item.scope === 'COLLEGE') throw notOwner(`${noun} коледжу змінює адміністратор.`);
  return item;
}

function saveMark(id: Uuid | null, body: GradebookMarkRequest): Response {
  const viewer = requireLinkedTeacher();
  const current = id ? ownItem(state().marks, id, viewer, 'Позначку') : null;
  const errors: FieldErrorDto[] = [];
  const code = body.code?.trim() ?? '';
  if (!/^\S{1,8}$/.test(code)) errors.push({ field: 'code', message: 'Код — від 1 до 8 символів без пробілів.' });
  if (!body.meaning?.trim()) errors.push({ field: 'meaning', message: 'Обовʼязкове поле' });
  const mode = body.averageMode ?? 'IGNORE';
  if (mode === 'VALUE' && (body.numericValue == null || body.numericValue < 0 || body.numericValue > 12)) {
    errors.push({ field: 'numericValue', message: 'Для режиму «своє значення» вкажіть число від 0 до 12.' });
  }
  if (mode !== 'VALUE' && body.numericValue != null) errors.push({ field: 'numericValue', message: 'Число вказують лише для режиму «своє значення».' });
  if (!body.absence && body.absenceHours != null) errors.push({ field: 'absenceHours', message: 'Години вказують лише для позначки пропуску.' });
  if (!body.absence && body.excused === true) errors.push({ field: 'excused', message: 'Поважною може бути лише позначка пропуску.' });
  if (body.colorToken && !COLOR_TOKENS.includes(body.colorToken)) errors.push({ field: 'colorToken', message: 'Невідомий колір' });
  // код унікальний без огляду на регістр серед того, що бачить викладач (§11.6)
  const clash = visibleMarks(viewer).find((m) => m.id !== id && m.code.toLocaleLowerCase('uk') === code.toLocaleLowerCase('uk'));
  if (code && clash) {
    errors.push({
      field: 'code',
      message:
        clash.scope === 'COLLEGE' ? `Код «${clash.code}» уже має позначка коледжу «${clash.meaning}».` : `Код «${clash.code}» уже має ваша позначка «${clash.meaning}».`,
    });
  }
  if (errors.length > 0) throw badRequest('Перевірте позначку.', errors);
  if (current && body.version !== current.version) return staleData();
  const saved: GradebookMarkDto = {
    id: current?.id ?? mockId('gradebook-mark', crypto.randomUUID()),
    scope: 'TEACHER',
    code,
    meaning: body.meaning.trim(),
    absence: body.absence ?? false,
    absenceHours: body.absence ? (body.absenceHours ?? null) : null,
    // як `MarkService.apply` у core: відсутній прапорець у PUT лишає попередній
    excused: Boolean(body.absence) && (body.excused ?? current?.excused ?? false),
    averageMode: mode,
    numericValue: mode === 'VALUE' ? (body.numericValue ?? null) : null,
    colorToken: body.colorToken ?? null,
    builtin: false,
    active: body.active ?? true,
    position: body.position ?? current?.position ?? 100 + state().marks.length,
    version: current ? current.version + 1 : 0,
  };
  if (current) state().marks.splice(state().marks.indexOf(current), 1, saved);
  else {
    state().marks.push(saved);
    state().dictionaryOwners.set(saved.id, viewer.teacherId as Uuid);
  }
  return HttpResponse.json(saved, { status: current ? 200 : 201 });
}

function saveLabel(id: Uuid | null, body: GradebookLabelRequest): Response {
  const viewer = requireLinkedTeacher();
  const current = id ? ownItem(state().labels, id, viewer, 'Мітку') : null;
  const errors: FieldErrorDto[] = [];
  const name = body.name?.trim() ?? '';
  if (!['STUDENT', 'CELL', 'COLUMN'].includes(body.target)) errors.push({ field: 'target', message: 'Оберіть, що позначає мітка' });
  if (!name) errors.push({ field: 'name', message: 'Обовʼязкове поле' });
  else if (name.length > 60) errors.push({ field: 'name', message: 'Не більше 60 символів' });
  if (!body.meaning?.trim()) errors.push({ field: 'meaning', message: 'Обовʼязкове поле: це легенда журналу' });
  if (body.colorToken && !COLOR_TOKENS.includes(body.colorToken)) errors.push({ field: 'colorToken', message: 'Невідомий колір' });
  const clash = visibleLabels(viewer).find((l) => l.id !== id && l.name.toLocaleLowerCase('uk') === name.toLocaleLowerCase('uk'));
  if (name && clash) {
    errors.push({ field: 'name', message: clash.scope === 'COLLEGE' ? `Мітка «${clash.name}» уже є в коледжі.` : `Мітка «${clash.name}» у вас уже є.` });
  }
  if (errors.length > 0) throw badRequest('Перевірте мітку.', errors);
  if (current && body.version !== current.version) return staleData();
  const saved: GradebookLabelDto = {
    id: current?.id ?? mockId('gradebook-label', crypto.randomUUID()),
    scope: 'TEACHER',
    target: body.target,
    name,
    meaning: body.meaning.trim(),
    colorToken: body.colorToken ?? null,
    visibleToStudent: body.visibleToStudent ?? current?.visibleToStudent ?? false,
    active: body.active ?? true,
    position: body.position ?? current?.position ?? 100 + state().labels.length,
    version: current ? current.version + 1 : 0,
  };
  if (current) state().labels.splice(state().labels.indexOf(current), 1, saved);
  else {
    state().labels.push(saved);
    state().dictionaryOwners.set(saved.id, viewer.teacherId as Uuid);
  }
  return HttpResponse.json(saved, { status: current ? 200 : 201 });
}

/** Видалити свою позначку чи мітку; уже використану — 409 («можна вимкнути»). */
function deleteDictionaryItem(kind: 'mark' | 'label', id: Uuid, request: Request): Response {
  const viewer = requireLinkedTeacher();
  const items: Array<GradebookMarkDto | GradebookLabelDto> = kind === 'mark' ? state().marks : state().labels;
  const item = ownItem(items, id, viewer, kind === 'mark' ? 'Позначку' : 'Мітку');
  const version = new URL(request.url).searchParams.get('version');
  if (version !== null && Number(version) !== item.version) return staleData();
  const inGradebooks = [...state().gradebooks.values()].some(
    (g) => [...g.entries.values()].some((e) => e.markId === id || e.labelId === id) || [...g.columns.values()].some((c) => c.labelId === id),
  );
  if (inGradebooks || state().studentLabels.some((l) => l.labelId === id)) {
    const what = 'code' in item ? `Позначку «${item.code}»` : `Мітку «${item.name}»`;
    return problem({ status: 409, slug: 'conflict', detail: `${what} уже використано в журналах: її можна вимкнути.` });
  }
  items.splice(items.indexOf(item), 1);
  state().dictionaryOwners.delete(id);
  return new HttpResponse(null, { status: 204 });
}

// ───────────────────────── Обробники ─────────────────────────

export const handlers = [
  http.get(apiPath('/me/journal/gradebooks'), ({ request }) => {
    // без semesterId — активний семестр; без повʼязаного викладача — порожньо (як `GradebookReadService.mine`)
    const semesterId = new URL(request.url).searchParams.get('semesterId') ?? ACTIVE_SEMESTER.id;
    const viewer = viewerStore.get();
    if (!viewer.teacherId) return HttpResponse.json([]);
    const list = [...state().gradebooks.values()]
      .filter((g) => g.semesterId === semesterId)
      .flatMap((g) => {
        // «мої» журнали: власні, заміна, куратор; права адміністратора й перегляд групи (D-F2) тут не рахуються
        const role = roleOf(g, viewer, false, false);
        return role ? [summary(g, role, viewer)] : [];
      });
    return HttpResponse.json(list);
  }),

  http.get(apiPath('/admin/journal/gradebooks'), ({ request }) => {
    const url = new URL(request.url);
    const semesterId = url.searchParams.get('semesterId') ?? ACTIVE_SEMESTER.id;
    const groupId = url.searchParams.get('groupId');
    const viewer = viewerStore.get();
    if (!viewer.admin) return problem({ status: 403, detail: 'Список усіх журналів бачить лише адміністратор.' });
    const list = [...state().gradebooks.values()]
      .filter((g) => g.semesterId === semesterId && (!groupId || g.group.id === groupId))
      .map((g) => summary(g, 'ADMIN', viewer));
    return HttpResponse.json(list);
  }),

  http.get(apiPath('/me/journal/groups/:groupId/gradebooks'), ({ params, request }) => {
    // D-F2: усі журнали групи, якщо я її викладач чи куратор цього семестру; інакше — 404, як чужі дані
    const semesterId = new URL(request.url).searchParams.get('semesterId') ?? ACTIVE_SEMESTER.id;
    const groupId = String(params.groupId);
    const viewer = viewerStore.get();
    const ofGroup = [...state().gradebooks.values()].filter((g) => g.group.id === groupId && g.semesterId === semesterId);
    const roles = ofGroup.map((g) => ({ g, role: roleOf(g, viewer, false) }));
    if (!viewer.teacherId || roles.length === 0 || roles.every(({ role }) => role === null)) throw notFound('Журналів цієї групи для вас немає.');
    return HttpResponse.json(roles.map(({ g, role }) => summary(g, role ?? 'VIEWER', viewer)));
  }),

  http.put(apiPath('/me/journal/columns/:columnId/log'), async ({ params, request }) =>
    saveLessonTopic(String(params.columnId), await readJson<GradebookLessonLogRequest>(request)),
  ),

  http.get(apiPath('/me/journal/columns/:columnId/computation'), ({ params }) => {
    const { gradebook, column, kp, role, viewer } = controlPeriodOf(String(params.columnId));
    return HttpResponse.json(computationOf(gradebook, column, kp, role, viewer));
  }),

  http.put(apiPath('/me/journal/columns/:columnId/computation'), async ({ params, request }) =>
    saveComputation(String(params.columnId), await readJson<ControlPeriodComputationRequest>(request)),
  ),

  http.put(apiPath('/me/journal/gradebooks/:id/grade-scale'), async ({ params, request }) =>
    saveGradeScale(String(params.id), await readJson<GradebookScaleRequest>(request)),
  ),

  // лише мок: «інша вкладка» змінює клітинку й шле journal.changed (e2e живого оновлення)
  http.post(apiPath('/__mock/journal/gradebooks/:id/remote-edit'), async ({ params, request }) => {
    const text = await request.text();
    const change = text ? (JSON.parse(text) as Parameters<typeof simulateRemoteEdit>[1]) : {};
    return HttpResponse.json(simulateRemoteEdit(String(params.id), change));
  }),

  http.get(apiPath('/me/journal/gradebooks/:id'), ({ params, request }) => {
    const { gradebook, role, viewer } = access(String(params.id));
    const etag = etagOf(gradebook, role);
    const headers = { ETag: etag, 'Cache-Control': 'no-cache, private', Vary: 'Authorization' };
    if (request.headers.get('If-None-Match') === etag) return new HttpResponse(null, { status: 304, headers });
    return HttpResponse.json(detail(gradebook, role, viewer), { headers });
  }),

  http.post(apiPath('/me/journal/gradebooks/:id/entries/batch'), async ({ params, request }) => {
    const body = await readJson<GradebookEntryBatchRequest>(request);
    return runBatch(String(params.id), body);
  }),

  http.post(apiPath('/me/journal/gradebooks/:id/columns'), async ({ params, request }) => {
    const { gradebook, role, viewer } = access(String(params.id));
    requireEditor(role);
    requireOpen(gradebook);
    const body = await readJson<GradebookColumnRequest>(request);
    const reason = requireReason(role, body.reason);
    const kindProblem = customKindProblem(body.kind);
    if (kindProblem) return kindProblem;
    validateColumn(gradebook, body);
    const sameDay = [...gradebook.columns.values()].filter((c) => c.kind !== 'LESSON' && c.date === body.date).length;
    const column: StoredColumn = {
      id: mockId('gradebook-column', crypto.randomUUID()),
      kind: body.kind,
      state: 'ACTIVE',
      subgroupNumber: body.subgroupNumber ?? 0,
      date: body.date,
      pair: null,
      startsAt: null,
      endsAt: null,
      title: body.title.trim(),
      shortTitle: body.shortTitle?.trim() || null,
      position: CUSTOM_POSITION_BASE + sameDay,
      lesson: null,
      movedFrom: null,
      labelId: body.labelId ?? null,
      countsInAverage: body.countsInAverage ?? true,
      version: 0,
    };
    gradebook.columns.set(column.id, column);
    bump(gradebook);
    configAudit(gradebook, viewer, column.id, null, describeColumn(column), reason);
    return HttpResponse.json(toColumnDto(gradebook, column, role, viewer), { status: 201 });
  }),

  http.put(apiPath('/me/journal/gradebooks/:id/columns/:columnId'), async ({ params, request }) => {
    const { gradebook, role, viewer } = access(String(params.id));
    requireEditor(role);
    requireOpen(gradebook);
    const raw = await readJson<GradebookColumnRequest | GradebookColumnColourRequest>(request);
    const reason = requireReason(role, raw.reason);
    const current = getColumn(gradebook, String(params.columnId));
    // лише колір (будь-який вид стовпця, і пара): решта стовпця не змінюється
    if (!('title' in raw) && 'colour' in raw) return saveColumnColour(gradebook, current, raw, role, viewer, reason);
    const body = raw;
    if (current.kind === 'LESSON') return notCustom();
    if (body.version != null && body.version !== current.version) return staleData();
    if (body.kind !== current.kind) throw badRequest('Перевірте стовпець.', [{ field: 'kind', message: 'Вид стовпця не змінюється: створіть новий стовпець.' }]);
    validateColumn(gradebook, body);
    const next: StoredColumn = {
      ...current,
      title: body.title.trim(),
      shortTitle: body.shortTitle?.trim() || null,
      date: body.date,
      subgroupNumber: body.subgroupNumber ?? current.subgroupNumber,
      labelId: body.labelId === undefined ? current.labelId : body.labelId,
      countsInAverage: body.countsInAverage ?? current.countsInAverage,
      version: current.version + 1,
    };
    gradebook.columns.set(next.id, next);
    bump(gradebook);
    configAudit(gradebook, viewer, next.id, describeColumn(current), describeColumn(next), reason);
    return HttpResponse.json(toColumnDto(gradebook, next, role, viewer));
  }),

  http.delete(apiPath('/me/journal/gradebooks/:id/columns/:columnId'), ({ params, request }) => {
    const { gradebook, role, viewer } = access(String(params.id));
    requireEditor(role);
    requireOpen(gradebook);
    const url = new URL(request.url);
    const reason = requireReason(role, url.searchParams.get('reason'));
    const column = getColumn(gradebook, String(params.columnId));
    // стовпець пари видаляє лише синхронізація; без пари (ORPHANED) — власник
    if (column.kind === 'LESSON' && column.state === 'ACTIVE') return notCustom();
    const version = url.searchParams.get('version');
    if (version !== null && Number(version) !== column.version) return staleData();
    const entries = [...gradebook.entries.values()].filter((e) => e.columnId === column.id);
    if (entries.length > 0 && url.searchParams.get('withEntries') !== 'true') {
      return problem({
        status: 409,
        slug: 'conflict',
        code: 'COLUMN_HAS_ENTRIES',
        detail: `У стовпці є записи (${entries.length}): видаліть його разом із ними.`,
        extensions: { entries: entries.length },
      });
    }
    // як у core: порожній стовпець — CONFIG, з клітинками — DELETE_COLUMN, клітинки лишаються в `before.entries`
    const before: Record<string, unknown> = describeColumn(column);
    if (entries.length > 0) before.entries = entries.map((entry) => ({ ...snapshot(entry), studentId: entry.studentId }));
    for (const entry of entries) gradebook.entries.delete(key(entry.columnId, entry.studentId));
    gradebook.columns.delete(column.id);
    gradebook.log.delete(column.id);
    bump(gradebook);
    configAudit(gradebook, viewer, column.id, before, null, reason, entries.length > 0 ? 'DELETE_COLUMN' : 'CONFIG');
    return new HttpResponse(null, { status: 204 });
  }),

  http.get(apiPath('/me/journal/gradebooks/:id/history'), ({ params, request }) => {
    const { gradebook, role, viewer } = access(String(params.id));
    const url = new URL(request.url);
    const columnId = url.searchParams.get('columnId');
    const studentId = url.searchParams.get('studentId');
    const visible = new Set(visibleColumns(gradebook, role, viewer).map((c) => c.id));
    const rows = state()
      .audit.filter((a) => a.gradebookId === gradebook.id)
      .filter((a) => role !== 'SUBSTITUTE' || (a.columnId !== null && visible.has(a.columnId)))
      .filter((a) => (!columnId || a.columnId === columnId) && (!studentId || a.studentId === studentId))
      .reverse()
      .map(({ gradebookId: _gradebookId, ...row }) => row);
    return HttpResponse.json(paginate(rows, url, 50, 200));
  }),

  http.get(apiPath('/me/journal/gradebooks/:id/subgroups'), ({ params }) => {
    const { gradebook } = access(String(params.id));
    const group = findGroup(gradebook.group.id);
    if (!group) throw notFound('Групу журналу не знайдено.');
    return HttpResponse.json(effectiveAssignments(gradebook.semesterId, group.id, gradebook.discipline.id));
  }),

  http.put(apiPath('/me/journal/gradebooks/:id/subgroups'), async ({ params, request }) => {
    const { gradebook, role } = access(String(params.id));
    requireEditor(role);
    const body = await readJson<GradebookSubgroupsRequest>(request);
    requireReason(role, body.reason);
    if (!gradebook.split) {
      return problem({ status: 422, slug: 'business-rule', code: 'GRADEBOOK_NOT_SPLIT', detail: 'Цю дисципліну не ділять на підгрупи.' });
    }
    const group = findGroup(gradebook.group.id);
    if (!group) throw notFound('Групу журналу не знайдено.');
    assignSubgroups(group, gradebook.semesterId, { from: body.from, items: body.items ?? [] }, gradebook.discipline.id);
    bump(gradebook);
    return HttpResponse.json(effectiveAssignments(gradebook.semesterId, group.id, gradebook.discipline.id));
  }),
  http.get(apiPath('/me/journal/gradebooks/:id/export.csv'), ({ params }) => {
    const { gradebook, role, viewer } = access(String(params.id));
    const body = gradebookCsv(detail(gradebook, role, viewer));
    const name = `${gradebook.group.code} ${gradebook.discipline.shortName}.csv`.replace(/[\\/:*?"<>|]/g, '_');
    return new HttpResponse(body, {
      headers: {
        'Content-Type': 'text/csv; charset=UTF-8',
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
        'Cache-Control': 'no-store',
      },
    });
  }),

  // J-07 (lane 2-7a): справжній XLSX/DOCX/PDF формує core; мок віддає файл з тими ж заголовками й назвою
  http.get(apiPath('/me/journal/gradebooks/:id/export.:format'), ({ params }) => {
    const format = String(params.format);
    if (!(format in EXPORT_TYPES)) throw notFound('Такого формату вивантаження немає.');
    const { gradebook } = access(String(params.id));
    return exportFile(`${gradebook.group.code} ${gradebook.discipline.shortName}.${format}`, format as keyof typeof EXPORT_TYPES, gradebook.revision);
  }),
  http.get(apiPath('/me/journal/groups/:groupId/export.xlsx'), ({ params, request }) => {
    // як `GradebookExportController`: викладач — свої дисципліни групи, куратор — усі; чужа група — 404
    const semesterId = new URL(request.url).searchParams.get('semesterId') ?? ACTIVE_SEMESTER.id;
    const viewer = viewerStore.get();
    const readable = [...state().gradebooks.values()].filter((g) => g.group.id === String(params.groupId) && g.semesterId === semesterId && roleOf(g, viewer, false) !== null);
    const first = readable[0];
    if (!first) throw notFound('Журналів цієї групи для вас немає.');
    return exportFile(`${first.group.code} журнал.xlsx`, 'xlsx', Math.max(...readable.map((g) => g.revision)));
  }),

  // як `JournalHistoryService.restore` у core: атомарний пакет з однієї дії, відмова — 422 GRADEBOOK_BATCH_REJECTED
  http.post(apiPath('/me/journal/gradebooks/:id/history/:auditId/restore'), async ({ params, request }) => {
    const { gradebook, role } = access(String(params.id));
    if (role === 'CURATOR') return notOwner('Цей журнал ви можете лише переглядати.');
    const text = await request.text();
    const body = (text ? JSON.parse(text) : {}) as { reason?: string | null };
    requireReason(role, body.reason);
    const row = state().audit.find((a) => a.id === String(params.auditId) && a.gradebookId === gradebook.id);
    if (!row) throw notFound(`Запис історії з id ${String(params.auditId)} не знайдено.`);
    if (row.columnId === null || row.studentId === null || !['CREATE', 'UPDATE', 'DELETE'].includes(row.op)) {
      return problem({ status: 422, slug: 'business-rule', code: 'AUDIT_NOT_RESTORABLE', detail: 'Відновити можна лише зміну клітинки.' });
    }
    const before = row.before as GradebookEntrySnapshot | null;
    const restore: GradebookEntryOp = before
      ? {
          opId: crypto.randomUUID(),
          columnId: row.columnId,
          studentId: row.studentId,
          grade: before.grade,
          markCode: before.markCode,
          comment: before.comment,
          labelId: before.labelId,
          overrideReason: before.overrideReason,
        }
      : { opId: crypto.randomUUID(), columnId: row.columnId, studentId: row.studentId, clear: true };
    const response = runBatch(gradebook.id, { atomic: true, source: 'GRID', reason: body.reason ?? null, ops: [restore] });
    if (response.status !== 200) return response;
    const { results } = (await response.json()) as { results: GradebookEntryOpResult[] };
    return HttpResponse.json(results[0]);
  }),

  http.get(apiPath('/me/journal/gradebooks/:id/student-labels'), ({ params }) => {
    const { gradebook } = access(String(params.id));
    return HttpResponse.json(gradebookStudentLabels(gradebook));
  }),

  http.post(apiPath('/me/journal/gradebooks/:id/student-labels'), async ({ params, request }) => {
    const { gradebook, role, viewer } = access(String(params.id));
    const body = await readJson<GradebookStudentLabelRequest>(request);
    requireStudentLabelWriter(role, Boolean(body.wholeGroup));
    const reason = requireReason(role, body.reason);
    const errors: FieldErrorDto[] = [];
    const studentIds = new Set(groupMembers(gradebook.group.id, ACTIVE_SEMESTER.startsOn, ACTIVE_SEMESTER.endsOn).map((m) => m.student.id));
    if (!body.studentId || !studentIds.has(body.studentId)) errors.push({ field: 'studentId', message: 'Такого студента в журналі немає' });
    if (!visibleLabels(viewer).some((l) => l.id === body.labelId && l.target === 'STUDENT' && l.active)) {
      errors.push({ field: 'labelId', message: 'Такої мітки студента немає' });
    }
    if (errors.length > 0) throw badRequest('Перевірте мітку студента.', errors);
    const created: GradebookStudentLabelDto = {
      id: mockId('gradebook-student-label', crypto.randomUUID()),
      studentId: body.studentId as Uuid,
      labelId: body.labelId,
      gradebookId: body.wholeGroup ? null : gradebook.id,
      validFrom: body.validFrom ?? ACTIVE_SEMESTER.startsOn,
      validTo: body.validTo ?? null,
      version: 0,
    };
    state().studentLabels.push(created);
    bump(gradebook);
    configAudit(gradebook, viewer, null, null, describeStudentLabel(created), reason, 'CONFIG', created.studentId);
    return HttpResponse.json(created, { status: 201 });
  }),

  http.delete(apiPath('/me/journal/gradebooks/:id/student-labels/:labelId'), ({ params, request }) => {
    const { gradebook, role, viewer } = access(String(params.id));
    const list = state().studentLabels;
    const index = list.findIndex((l) => l.id === String(params.labelId) && (l.gradebookId === null || l.gradebookId === gradebook.id));
    if (index < 0) throw notFound(`Мітку студента з id ${String(params.labelId)} не знайдено.`);
    const label = list[index] as GradebookStudentLabelDto;
    requireStudentLabelWriter(role, label.gradebookId === null);
    const url = new URL(request.url);
    const reason = requireReason(role, url.searchParams.get('reason'));
    const version = url.searchParams.get('version');
    if (version !== null && Number(version) !== label.version) return staleData();
    list.splice(index, 1);
    bump(gradebook);
    configAudit(gradebook, viewer, null, describeStudentLabel(label), null, reason, 'CONFIG', label.studentId);
    return new HttpResponse(null, { status: 204 });
  }),

  http.get(apiPath('/me/journal/marks'), () => HttpResponse.json(visibleMarks(requireLinkedTeacher()))),
  http.post(apiPath('/me/journal/marks'), async ({ request }) => saveMark(null, await readJson<GradebookMarkRequest>(request))),
  http.put(apiPath('/me/journal/marks/:markId'), async ({ params, request }) => saveMark(String(params.markId), await readJson<GradebookMarkRequest>(request))),
  http.delete(apiPath('/me/journal/marks/:markId'), ({ params, request }) => deleteDictionaryItem('mark', String(params.markId), request)),

  http.get(apiPath('/me/journal/labels'), () => HttpResponse.json(visibleLabels(requireLinkedTeacher()))),
  http.post(apiPath('/me/journal/labels'), async ({ request }) => saveLabel(null, await readJson<GradebookLabelRequest>(request))),
  http.put(apiPath('/me/journal/labels/:labelId'), async ({ params, request }) => saveLabel(String(params.labelId), await readJson<GradebookLabelRequest>(request))),
  http.delete(apiPath('/me/journal/labels/:labelId'), ({ params, request }) => deleteDictionaryItem('label', String(params.labelId), request)),
];
