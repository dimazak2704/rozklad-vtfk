import type { ChangeKind, DisciplineRef, GroupRef, IsoDate, IsoInstant, IsoTime, LessonKind, Nullable, TeacherRef, Uuid } from './common';

// ───────────────────────── Диплом: контингент і журнал оцінок ─────────────────────────
//
// docs/diploma/PHASE-1-JOURNAL.md §5 і §11 (§11 обовʼязковий). Контингент — як у core (docs/modules/contingent.md,
// contingent/internal/StudentDtos). Журнал — як у core (docs/modules/journal.md, journal/internal/GradebookDtos і
// DictionaryDtos): зміну API записуйте в docs/CHANGELOG-CONTRACTS.md і виправляйте тут разом з моками.
// У коді вебу — слово «gradebook», не «journal» (§11.12): «Журнал дій» — це скасування дій (lib/undo).

/** Фінансування навчання (датоване: переведення змінює базу рейтингу, §11.10). REGIONAL_ORDER — «бюджет». */
export type StudentFunding = 'REGIONAL_ORDER' | 'CONTRACT' | 'OTHER';

/**
 * Стан студента виводиться з історії навчання (§11.10), окремого поля немає: період, що покриває дату, — STUDYING;
 * інакше причина завершення останнього періоду: LEAVE — ACADEMIC_LEAVE, EXPEL — EXPELLED, GRADUATE — GRADUATED;
 * решта (і нічого раніше) — NOT_ENROLLED.
 */
export type StudentStatus = 'STUDYING' | 'ACADEMIC_LEAVE' | 'EXPELLED' | 'GRADUATED' | 'NOT_ENROLLED';

/** Чому почався період навчання в групі. PROMOTION є в схемі для переходу на новий рік, API його не пропонує. */
export type MembershipReason = 'ENROLL' | 'TRANSFER' | 'PROMOTION' | 'RETURN';
/** Чому період завершено. PROMOTION і GRADUATE — для переходу на новий рік, ще не реалізовано. */
export type MembershipEndReason = 'TRANSFER' | 'PROMOTION' | 'LEAVE' | 'EXPEL' | 'GRADUATE';
/** Дія з історією навчання (POST /api/admin/students/{id}/memberships). */
export type MembershipAction = 'ENROLL' | 'TRANSFER' | 'LEAVE' | 'EXPEL' | 'RETURN';

/** Студент у журналі: частини ПІБ, повне й коротке «Прізвище І. П.». */
export interface StudentRef {
  id: Uuid;
  lastName: string;
  firstName: string;
  middleName: Nullable<string>;
  fullName: string;
  /** «Коваленко О. П.» */
  shortName: string;
}

/**
 * Студент зі станом на дату запиту (`on`, типово сьогодні): `status`, група, де навчається (або null), і чинне
 * фінансування (або null). GET /api/admin/students?q&on&page&size&sort — Page.
 */
export interface StudentDto extends StudentRef {
  recordBookNo: Nullable<string>;
  email: Nullable<string>;
  needsReview: boolean;
  note: Nullable<string>;
  status: StudentStatus;
  group: Nullable<GroupRef>;
  funding: Nullable<StudentFunding>;
  /** Привʼязаний студентський обліковий запис (`PUT /admin/students/{id}/account`). */
  accountId?: Nullable<Uuid>;
  version: number;
}

/** Період навчання в групі; `validTo` null — досі в групі. */
export interface MembershipDto {
  id: Uuid;
  group: GroupRef;
  validFrom: IsoDate;
  validTo: Nullable<IsoDate>;
  reason: MembershipReason;
  endReason: Nullable<MembershipEndReason>;
  orderRef: Nullable<string>;
  endOrderRef: Nullable<string>;
}

/** Фінансування з дати; діє до наступного запису. */
export interface FundingDto {
  id: Uuid;
  funding: StudentFunding;
  validFrom: IsoDate;
}

/** Підгрупа студента в семестрі; `discipline` null — типова для всіх поділених дисциплін; `validTo` null — до кінця семестру. */
export interface SubgroupAssignmentDto {
  id: Uuid;
  studentId: Uuid;
  semesterId: Uuid;
  group: GroupRef;
  discipline: Nullable<DisciplineRef>;
  subgroupNumber: number;
  validFrom: IsoDate;
  validTo: Nullable<IsoDate>;
}

/** GET /api/admin/students/{id}?on і відповідь на зміни студента: студент і вся історія. */
export interface StudentDetailDto {
  student: StudentDto;
  memberships: MembershipDto[];
  funding: FundingDto[];
  subgroups: SubgroupAssignmentDto[];
}

/** GET /api/admin/groups/{id}/students?on — список групи на дату за абеткою: студент і період, що покриває дату. */
export interface GroupStudentDto {
  student: StudentDto;
  membership: MembershipDto;
}

/**
 * POST /api/admin/students (201), PUT /api/admin/students/{id} (з `version`; застаріла — 409 `stale-data`).
 * Зайнятий номер залікової книжки чи e-mail — 400 на цьому полі.
 */
export interface StudentRequest {
  lastName: string;
  firstName: string;
  middleName?: Nullable<string>;
  recordBookNo?: Nullable<string>;
  email?: Nullable<string>;
  needsReview?: Nullable<boolean>;
  note?: Nullable<string>;
  version?: Nullable<number>;
}

/** POST /api/admin/groups/{id}/students (201): новий студент, зарахований у групу з `enrolledOn`. */
export interface GroupStudentRequest {
  lastName: string;
  firstName: string;
  middleName?: Nullable<string>;
  recordBookNo?: Nullable<string>;
  email?: Nullable<string>;
  note?: Nullable<string>;
  enrolledOn: IsoDate;
  funding?: Nullable<StudentFunding>;
  orderRef?: Nullable<string>;
}

/**
 * POST /api/admin/students/{id}/memberships → StudentDetailDto. `date` — перший день нового стану (переведення з
 * 01.02 закриває старий період 31.01). `groupId` обовʼязковий для ENROLL, TRANSFER, RETURN. 422: `STUDENT_ALREADY_STUDYING`,
 * `STUDENT_NOT_STUDYING`, `TRANSFER_SAME_GROUP`, `MEMBERSHIP_TOO_EARLY`, `MEMBERSHIP_LATER_EXISTS`,
 * `RETURN_WITHOUT_BREAK`, `MEMBERSHIP_OVERLAP`.
 */
export interface MembershipChangeRequest {
  action: MembershipAction;
  groupId?: Nullable<Uuid>;
  date: IsoDate;
  orderRef?: Nullable<string>;
}

/** POST /api/admin/students/{id}/funding → StudentDetailDto; запис на ту саму дату замінюється. */
export interface FundingRequest {
  funding: StudentFunding;
  validFrom: IsoDate;
}

/**
 * PUT /api/admin/groups/{id}/student-subgroups?semesterId (≤ 500 рядків) → SubgroupAssignmentDto[] групи.
 * `from` — типово початок семестру; рядки від `from` замінюються, попередній закривається днем раніше.
 * `subgroupNumber` null — студент поза поділом з цієї дати. (`/subgroups` групи — це довідник підгруп каталогу.)
 */
export interface SubgroupAssignmentRequest {
  from?: Nullable<IsoDate>;
  items: SubgroupAssignmentItem[];
}

export interface SubgroupAssignmentItem {
  studentId: Uuid;
  /** null — типова підгрупа для всіх поділених дисциплін. */
  disciplineId?: Nullable<Uuid>;
  subgroupNumber?: Nullable<number>;
}

/**
 * POST /api/admin/students/bulk?dryRun — вставка списку групи з Google Таблиць. Стовпці: ПІБ, № залікової книжки,
 * e-mail, фінансування, підгрупа (заголовок задає порядок; без нього — за позицією). Стовпець підгрупи потребує
 * семестру: `semesterId` або семестр, що містить `enrolledOn`.
 */
export interface BulkStudentsRequest {
  groupId: Uuid;
  enrolledOn: IsoDate;
  semesterId?: Nullable<Uuid>;
  orderRef?: Nullable<string>;
  text: string;
}

export type BulkRowAction = 'CREATE' | 'UPDATE' | 'UNCHANGED' | 'ERROR';

/** Помилка рядка вставки; `column` — `name`, `recordBookNo`, `email`, `funding`, `subgroup`. */
export interface BulkErrorDto {
  column: string;
  message: string;
}

/** Рядок вставки: що зроблено або буде зроблено. `changes` — оновлення українською. */
export interface BulkRowDto {
  line: number;
  action: BulkRowAction;
  /** null — новий студент у dryRun або рядок з помилками. */
  studentId: Nullable<Uuid>;
  lastName: Nullable<string>;
  firstName: Nullable<string>;
  middleName: Nullable<string>;
  recordBookNo: Nullable<string>;
  email: Nullable<string>;
  funding: Nullable<StudentFunding>;
  subgroup: Nullable<number>;
  changes: string[];
  errors: BulkErrorDto[];
}

/**
 * Результат вставки. `canApply` false — є рядки з помилками: справжній запуск нічого не збереже й відповість 422
 * `STUDENT_PASTE_INVALID` з тими самими `rows` (у `ApiError.pasteRows`).
 */
export interface BulkStudentsResultDto {
  dryRun: boolean;
  canApply: boolean;
  group: GroupRef;
  enrolledOn: IsoDate;
  created: number;
  updated: number;
  unchanged: number;
  errors: number;
  rows: BulkRowDto[];
}

/**
 * GET/PUT /api/me/journal/gradebooks/{id}/subgroups (журнал, §11.12): поділ для дисципліни журналу. Відповідь —
 * чинні рядки (дисципліни, а для студента без них — типові); PUT пише рядки саме цієї дисципліни.
 */
export interface GradebookSubgroupsRequest {
  from?: Nullable<IsoDate>;
  items: Array<{ studentId: Uuid; subgroupNumber?: Nullable<number> }>;
  /** Обовʼязкова для ADMIN (`writeNeedsReason`), інакше 400 на `reason`. */
  reason?: Nullable<string>;
}

/**
 * Хто я в журналі (§11.2): власник, заміна на своїй парі, куратор (лише читання), адміністратор; VIEWER — викладач
 * групи, який дивиться журнал іншої дисципліни (OWNER-FEEDBACK D-F2, лише читання).
 */
export type GradebookRole = 'OWNER' | 'SUBSTITUTE' | 'CURATOR' | 'ADMIN' | 'VIEWER';

/**
 * Шкала оцінок журналу (OWNER-FEEDBACK D-F1): FIVE — 1–5, TWELVE — 1–12, HUNDRED — 0–100. Типова — коледжу, далі
 * дисципліни, далі журналу. Середні, КП і підсумки — у шкалі журналу.
 */
export type GradeScale = 'FIVE' | 'TWELVE' | 'HUNDRED';

/**
 * Колір стовпця, як заливка стовпця в Sheets (OWNER-FEEDBACK §3, lane 1f-1: `journal_column.colour`): одна з восьми назв палітри
 * дизайн-системи, не hex. Тон кольору — у `components/gradebook/column-colours.css`.
 */
export type ColumnColour = 'red' | 'orange' | 'yellow' | 'green' | 'teal' | 'blue' | 'violet' | 'pink';

/**
 * Вид стовпця: LESSON — з пари розкладу; CONTROL_PERIOD і SEMESTER_FINAL рахуються самі (КП, підсумкова семестру —
 * lane 3-1a); EXAM — оцінка за екзамен; решта — власні стовпці викладача.
 */
export type GradebookColumnKind =
  | 'LESSON'
  | 'CONTROL_PERIOD'
  | 'SEMESTER_FINAL'
  | 'EXAM'
  | 'MODULE'
  | 'CONTROL'
  | 'LAB'
  | 'COURSE_PROJECT'
  | 'OTHER';

/** ORPHANED — пари вже немає, а дані є: лише читання, «Перенести на іншу пару» чи «Видалити». */
export type GradebookColumnState = 'ACTIVE' | 'ORPHANED' | 'HIDDEN';

/**
 * Звідки пара стовпця (`LessonOrigin` розкладу): з шаблону, зі зміни розпорядження (заміна, перенесення, обмін),
 * додаткова пара чи блок. Усе, крім TEMPLATE, — з розпорядження (`changeId` заповнено).
 */
export type GradebookLessonOrigin = 'TEMPLATE' | 'CHANGE' | 'ADDITIONAL' | 'BLOCK';

/** Звідки запис клітинки (аудит): сітка, вставка діапазону, телефон, офлайн-черга. */
/** `IMPORT` і `AI_ASSISTED` — джерела аудиту з 1-9 (імпорт і запис з підказкою ШІ). */
export type GradebookEntrySource = 'GRID' | 'PASTE' | 'PHONE' | 'OFFLINE_SYNC' | 'IMPORT' | 'AI_ASSISTED';

/** Як позначка рахується в середньому: не рахується, як 0, як `numericValue`. */
export type MarkAverageMode = 'IGNORE' | 'ZERO' | 'VALUE';
export type DictionaryScope = 'COLLEGE' | 'TEACHER';
export type GradebookLabelTarget = 'STUDENT' | 'CELL' | 'COLUMN';
/** Колір довідника — назва тону дизайн-системи (як `BadgeTone`), не hex (§3). */
export type GradebookColorToken = 'neutral' | 'accent' | 'change' | 'cancel' | 'add' | 'room' | 'danger';

/** Рядок списку журналів: GET /api/me/journal/gradebooks?semesterId і /api/admin/journal/gradebooks. */
export interface GradebookSummaryDto {
  id: Uuid;
  semesterId: Uuid;
  group: GroupRef;
  discipline: DisciplineRef;
  /** Власники (викладачі з навантаження й розкладу), за абеткою. */
  teachers: TeacherRef[];
  role: GradebookRole;
  /** Чи дисципліну ділять на підгрупи; тоді `subgroups` — номери підгруп у стовпцях. */
  split: boolean;
  subgroups: number[];
  studentCount: number;
  columnCount: number;
  /** Скільки стовпців без пари, але з даними: потребують рішення власника. */
  orphanedCount: number;
  lastEntryAt: Nullable<IsoInstant>;
  revision: number;
  /** Шкала журналу (D-F1). Відсутня — сервер ще не віддає шкалу: межі перевіряє лише він. */
  gradeScale?: GradeScale;
}

/** Період у підгрупі студента всередині журналу. */
export interface GradebookSubgroupSpan {
  number: number;
  validFrom: IsoDate;
  validTo: Nullable<IsoDate>;
}

/** Період навчання в групі всередині семестру; `to` null — досі в групі. */
export interface GradebookMembershipPeriod {
  from: IsoDate;
  to: Nullable<IsoDate>;
}

/**
 * Рядок студента в журналі. Клітинка поза періодами `memberships` (між ними — академвідпустка чи переведення) чи
 * поза підгрупою стовпця — «не в групі / не для цієї підгрупи»: сіра, без запису (§11.1).
 */
export interface GradebookStudentDto {
  student: StudentRef;
  /** Номер у списку (за абеткою, з 1). */
  position: number;
  /** Початок першого періоду в групі. */
  memberFrom: IsoDate;
  /** Кінець останнього періоду; null — досі в групі. */
  memberTo: Nullable<IsoDate>;
  /** Усі періоди в групі за семестр, за датою. */
  memberships: GradebookMembershipPeriod[];
  status: StudentStatus;
  /** Порожньо, коли дисципліну не ділять. */
  subgroups: GradebookSubgroupSpan[];
}

/** Пара стовпця LESSON: знімок на момент синхронізації. */
export interface GradebookLessonSnapshot {
  /** null — пари вже немає (ORPHANED). */
  lessonId: Nullable<Uuid>;
  origin: GradebookLessonOrigin;
  lessonKind: LessonKind;
  teacher: Nullable<TeacherRef>;
  online: boolean;
  changeId: Nullable<Uuid>;
  changeKind: Nullable<ChangeKind>;
}

export interface GradebookColumnDto {
  id: Uuid;
  kind: GradebookColumnKind;
  state: GradebookColumnState;
  /** 0 — уся група; 1..n — підгрупа (§11.1). */
  subgroupNumber: number;
  /** Дата пари (LESSON) або дата, біля якої стоїть власний стовпець. */
  date: IsoDate;
  /** Пара (лише LESSON). */
  pair: Nullable<number>;
  startsAt: Nullable<IsoTime>;
  endsAt: Nullable<IsoTime>;
  /** Назва власного стовпця («Модуль 1»); для LESSON — null. */
  title: Nullable<string>;
  shortTitle: Nullable<string>;
  /** Порядок серед стовпців однієї дати: LESSON — номер пари, власні — після пар дня. */
  position: number;
  lesson: Nullable<GradebookLessonSnapshot>;
  /** Звідки перенесено стовпець разом з даними (SWAP, перенесена пара, §11.3). */
  movedFrom: Nullable<{ date: IsoDate; pair: number }>;
  labelId: Nullable<Uuid>;
  countsInAverage: boolean;
  /** Чи можу я зараз писати в цей стовпець (роль, стан, пара почалася, строк заміни). */
  writable: boolean;
  /**
   * Чому не можна писати: `PAIR_NOT_STARTED`, `COLUMN_ORPHANED`, `COLUMN_HIDDEN`, `READ_ONLY_ROLE`,
   * `SUBSTITUTE_EXPIRED`.
   */
  readOnlyReason: Nullable<string>;
  entryCount: number;
  version: number;
  /** Колір стовпця (заливка шапки й клітинок); null чи відсутній — без кольору. Невідома назва не малюється. */
  colour?: Nullable<ColumnColour>;
  /** Що означає колір — для легенди (≤ 100 символів); null — колір без пояснення в легенді. */
  colourMeaning?: Nullable<string>;
}

/** Клітинка (розріджено: лише заповнені). Оцінка й позначка можуть стояти разом («5 в»). */
export interface GradebookEntryDto {
  id: Uuid;
  columnId: Uuid;
  studentId: Uuid;
  grade: Nullable<number>;
  markId: Nullable<Uuid>;
  comment: Nullable<string>;
  labelId: Nullable<Uuid>;
  /** Причина ручного значення КП (лише CONTROL_PERIOD). */
  overrideReason: Nullable<string>;
  version: number;
  updatedAt: IsoInstant;
  /** Хто змінив востаннє: «Кренцін М. Д.» або «Адміністратор». */
  updatedBy: Nullable<string>;
  /** Коментар бачить студент (DEC-16, 1-9). Відсутнє (старіший core) — ні. */
  commentPublic?: boolean;
}

export interface GradebookMarkDto {
  id: Uuid;
  scope: DictionaryScope;
  code: string;
  meaning: string;
  /** Пропуск: рахує години пари (або `absenceHours`). */
  absence: boolean;
  absenceHours: Nullable<number>;
  /** Пропуск з поважної причини (DEC-14, 1-9; лише для `absence`). Відсутнє — ні. */
  excused?: boolean;
  averageMode: MarkAverageMode;
  numericValue: Nullable<number>;
  colorToken: Nullable<GradebookColorToken>;
  builtin: boolean;
  active: boolean;
  position: number;
  version: number;
  /**
   * Позначка іншого викладача, яку тримає клітинка журналу (лише в читанні журналу): її показують, але не
   * пропонують для введення. Відсутнє — false.
   */
  foreign?: boolean;
}

export interface GradebookLabelDto {
  id: Uuid;
  scope: DictionaryScope;
  target: GradebookLabelTarget;
  name: string;
  /** Що означає мітка — це легенда, тому поле обовʼязкове. */
  meaning: string;
  colorToken: Nullable<GradebookColorToken>;
  /** Мітку видно студентові (1-9). Відсутнє — ні. */
  visibleToStudent?: boolean;
  active: boolean;
  position: number;
  version: number;
  /** Мітка іншого викладача, яку вживає журнал (лише в читанні журналу): видно, але не пропонується. */
  foreign?: boolean;
}

/** Мітка студента: `gradebookId` null — у всіх журналах групи. */
export interface GradebookStudentLabelDto {
  id: Uuid;
  studentId: Uuid;
  labelId: Uuid;
  gradebookId: Nullable<Uuid>;
  validFrom: IsoDate;
  validTo: Nullable<IsoDate>;
  version: number;
}

/**
 * Запис про пару (`lesson_log`, D-F3): `topic` — вільний текст теми пари (≤ 500, null — тему прибрано), його пише
 * PUT /api/me/journal/columns/{columnId}/log; `version` — версія запису для наступного PUT; хто й коли змінив.
 * План тем (2-1a) додасть сюди вид пари, години й тему з програми.
 */
export interface GradebookLessonLogDto {
  columnId: Uuid;
  topic: Nullable<string>;
  /** Тема плану, з якої прийнято запис (J-02); null — тема написана вручну. */
  planItemId?: Nullable<Uuid>;
  version: number;
  updatedAt: Nullable<IsoInstant>;
  updatedBy: Nullable<string>;
}

/** Звідки шкала журналу: свій вибір журналу, типова шкала дисципліни чи коледжу. */
export type GradeScaleSource = 'GRADEBOOK' | 'DISCIPLINE' | 'COLLEGE';

/**
 * Шкала журналу в читанні (D-F1): межі оцінок, звідки вона, чи є вже оцінки, чи може читач змінити її зараз
 * (`changeable`: власник, поки оцінок немає; ADMIN — з причиною) і версія журналу для PUT …/grade-scale.
 */
export interface GradebookScaleDto {
  scale: GradeScale;
  min: number;
  max: number;
  source: GradeScaleSource;
  hasGrades: boolean;
  changeable: boolean;
  version: number;
}

/**
 * GET /api/me/journal/gradebooks/{id}: увесь журнал одним запитом. `ETag: "r<revision>-<hash>"` (хеш — контингент,
 * довідники, роль і час: пара відкривається з початку), `Cache-Control: no-cache, private`; з `If-None-Match` — 304.
 * SUBSTITUTE бачить лише список студентів і свої стовпці.
 */
export interface GradebookDto {
  gradebook: GradebookSummaryDto;
  students: GradebookStudentDto[];
  columns: GradebookColumnDto[];
  entries: GradebookEntryDto[];
  log: GradebookLessonLogDto[];
  /** Видимі мені позначки: коледжу й мої. */
  marks: GradebookMarkDto[];
  labels: GradebookLabelDto[];
  studentLabels: GradebookStudentLabelDto[];
  /** Запис від ADMIN потребує причини (`reason` у пакеті), її пише аудит. */
  writeNeedsReason: boolean;
  revision: number;
  /** Академічних годин в одній парі (для годин пропусків у підсумку рядка). */
  hoursPerPair: number;
  /** Шкала журналу з межами (D-F1); якщо її немає — з `gradebook.gradeScale`. */
  scale?: GradebookScaleDto;
  /** Підгрупи, студентам яких я можу ставити оцінки (D-F2); порожньо — без обмеження. */
  writeSubgroups?: number[];
  /**
   * Значення стовпців КП (`GradebookDtos.DerivedValueDto`, lane 1-1a): розріджено, як `entries`, рахуються під час
   * читання. Відсутнє — сервер ще не рахує КП: сітка показує лише клітинки стовпця.
   */
  derived?: GradebookDerivedDto[];
  /** Усі КП журналу (для фільтра «КП1 / КП2 / увесь семестр»), хоч би який діапазон прочитано. */
  controlPeriods?: GradebookControlPeriodRef[];
  /** Прочитаний діапазон (`?range=`): `all` або `kp<N>`. */
  range?: string;
}

/** Як вийшло значення КП студента (`ControlPeriodStatus` у core, lane 1-1a). */
export type ControlPeriodStatus = 'COMPUTED' | 'TOO_FEW_GRADES' | 'NO_GRADES' | 'OVERRIDDEN';

/**
 * Значення стовпця КП для студента (`DerivedValueDto`): `value` у шкалі журналу (null — «н/а — замало оцінок»; з
 * одним знаком, якщо так налаштовано КП), `overridden` і `reason` — своє значення викладача з причиною. Студента,
 * якому нічого рахувати, сервер пропускає.
 */
export interface GradebookDerivedDto {
  columnId: Uuid;
  studentId: Uuid;
  value: Nullable<number>;
  status: ControlPeriodStatus;
  overridden: boolean;
  reason: Nullable<string>;
}

/**
 * КП журналу (`ControlPeriodRefDto`): стовпець, номер у семестрі групи («КП1»), межі періоду календаря.
 * `detached` — період у календарі видалили чи звузили: стовпець лишається лише для читання з останніми межами.
 * `range` — значення `?range=`, що читає лише цей КП.
 */
export interface GradebookControlPeriodRef {
  columnId: Uuid;
  number: number;
  title: string;
  periodTitle: string;
  startsOn: IsoDate;
  endsOn: IsoDate;
  detached: boolean;
  range: string;
}

/** Які стовпці бере КП: усі оцінки періоду (з поправками викладача) чи лише позначені викладачем. */
export type ControlPeriodSourceMode = 'PERIOD_AUTO' | 'EXPLICIT';
/** Округлення КП: до найближчого (половина — вгору), вниз, вгору. */
export type ControlPeriodRounding = 'HALF_UP' | 'FLOOR' | 'CEIL';
/** Чому клітинка стовпця-джерела нічого не додала: позначка без числа («н») чи лише коментар або мітка. */
export type ControlPeriodSkipReason = 'MARK_IGNORED' | 'NO_VALUE';
/** Чому стовпець не береться в КП (`ControlPeriodCalculator.Exclusion` у core). */
export type ControlPeriodExclusion = 'CONTROL_PERIOD' | 'HIDDEN' | 'OUTSIDE_PERIOD' | 'KIND_EXCLUDED' | 'NOT_COUNTED' | 'UNTICKED' | 'NOT_TICKED';
/** Види стовпців, які КП може брати (сам КП — ні). */
export type ControlPeriodSourceKind = Exclude<GradebookColumnKind, 'CONTROL_PERIOD' | 'SEMESTER_FINAL' | 'EXAM'>;

/** Стовпець, який викладач позначив сам: `included` true — додати, false — прибрати з «усіх оцінок періоду». */
export interface ControlPeriodMarkedColumn {
  columnId: Uuid;
  included: boolean;
}

/**
 * Стовпець журналу як джерело КП (`SourceColumnDto`): `included` — рахується; інакше `exclusion` каже чому.
 * `ticked` — вибір викладача (true — позначив, false — зняв, null — вирішує спосіб вибору).
 */
export interface ControlPeriodSourceColumnDto {
  id: Uuid;
  kind: GradebookColumnKind;
  state: GradebookColumnState;
  date: IsoDate;
  pair: Nullable<number>;
  title: Nullable<string>;
  shortTitle: Nullable<string>;
  countsInAverage: boolean;
  included: boolean;
  exclusion: Nullable<ControlPeriodExclusion>;
  ticked: Nullable<boolean>;
}

/** Оцінка, що увійшла в КП: стовпець і число, яким вона рахується (оцінка, «на» — 0, позначка VALUE — її значення). */
export interface ControlPeriodUsedDto {
  columnId: Uuid;
  value: number;
}

/** Своє значення КП студента: оцінка й причина (null — значення, записане ще до обовʼязкових причин). */
export interface ControlPeriodOverrideDto {
  grade: number;
  reason: Nullable<string>;
}

/**
 * КП одного студента з розкладом («4 = (5+4+3+4)/4 = 4,00 → 4», `StudentComputationDto`): `value` — що показує КП
 * (своє значення, інакше розрахунок; null — «н/а» чи нічого рахувати), `computed` — округлене середнє (і під своїм
 * значенням), `average` — точне середнє з двома знаками; `entryVersion` — версія клітинки КП для зміни свого
 * значення (null — клітинки ще немає).
 */
export interface ControlPeriodStudentDto {
  studentId: Uuid;
  status: ControlPeriodStatus;
  value: Nullable<number>;
  computed: Nullable<number>;
  average: Nullable<number>;
  used: ControlPeriodUsedDto[];
  skipped: Array<{ columnId: Uuid; reason: ControlPeriodSkipReason }>;
  override: Nullable<ControlPeriodOverrideDto>;
  entryId: Nullable<Uuid>;
  entryVersion: Nullable<number>;
}

/**
 * GET /api/me/journal/columns/{columnId}/computation (`ComputationDto`, lane 1-1a): період, налаштування, джерела й
 * КП кожного студента. `editable` — читач може змінити налаштування й свої значення (власник, ADMIN з причиною;
 * не відʼєднаний КП); `overridable` — студенти, яким читач може поставити своє значення (власник частини підгруп —
 * лише своїм, D-F2). `version` — для PUT (застаріла → 409).
 */
export interface ControlPeriodComputationDto {
  columnId: Uuid;
  gradebookId: Uuid;
  number: number;
  title: string;
  periodTitle: string;
  startsOn: IsoDate;
  endsOn: IsoDate;
  detached: boolean;
  mode: ControlPeriodSourceMode;
  includeKinds: ControlPeriodSourceKind[];
  rounding: ControlPeriodRounding;
  decimals: number;
  minGrades: number;
  scale: GradeScale;
  editable: boolean;
  writeNeedsReason: boolean;
  overridable: Uuid[];
  version: number;
  columns: ControlPeriodSourceColumnDto[];
  students: ControlPeriodStudentDto[];
}

/**
 * Зміна свого значення КП одного студента: `grade` з `reason` ставить його, `grade` null прибирає (знову видно
 * розрахунок). `baseVersion` — версія клітинки КП з GET (null — клітинки ще немає); інша → 409. Оцінка без причини →
 * 422 `OVERRIDE_REASON_REQUIRED`.
 */
export interface ControlPeriodOverrideChange {
  studentId: Uuid;
  grade: Nullable<number>;
  reason: Nullable<string>;
  baseVersion: Nullable<number>;
}

/**
 * PUT /api/me/journal/columns/{columnId}/computation (`ComputationRequest`): налаштування цілком (з версією GET),
 * `marked` замінює збережені позначки цілком, `overrides` — зміни своїх значень окремих студентів (інші лишаються).
 * `reason` — для ADMIN. Відповідь — новий `ControlPeriodComputationDto`.
 */
export interface ControlPeriodComputationRequest {
  version: number;
  mode: ControlPeriodSourceMode;
  includeKinds: ControlPeriodSourceKind[];
  rounding: ControlPeriodRounding;
  decimals: number;
  minGrades: number;
  marked: Nullable<ControlPeriodMarkedColumn[]>;
  overrides: Nullable<ControlPeriodOverrideChange[]>;
  reason?: Nullable<string>;
}

/** PUT /api/me/journal/gradebooks/{id}/grade-scale (D-F1): null — знову типова шкала дисципліни чи коледжу. */
export interface GradebookScaleRequest {
  gradeScale: Nullable<GradeScale>;
  version: number;
  reason?: Nullable<string>;
}

/**
 * PUT /api/me/journal/columns/{columnId}/log — тема пари (D-F3). `version` — версія запису, яку бачив клієнт;
 * null — запису ще не було. Застаріла версія → 409. Порожня тема (null) прибирає її. `reason` — для ADMIN.
 */
export interface GradebookLessonLogRequest {
  topic: Nullable<string>;
  version: Nullable<number>;
  reason?: Nullable<string>;
  /** Прив'язати запис до теми плану (J-02). */
  planItemId?: Nullable<Uuid>;
  /** Зняти прив'язку до теми плану, лишивши текст. */
  unlinkPlanItem?: boolean;
}

/**
 * PUT /api/me/journal/gradebooks/{id}/columns/{columnId} лише з кольором (будь-який вид стовпця, і LESSON):
 * без полів опису (назва, дата, підгрупа…) інші поля стовпця не змінюються. `kind` — вид цього стовпця.
 * Порожній рядок `colour` прибирає колір разом із поясненням; порожнє `colourMeaning` прибирає пояснення.
 * `version` — версія стовпця (застаріла → 409), `reason` — для ADMIN.
 */
export interface GradebookColumnColourRequest {
  kind: GradebookColumnKind;
  colour: ColumnColour | '';
  colourMeaning: string;
  version: number;
  reason?: Nullable<string>;
}

/**
 * Одна дія над клітинкою. Відсутнє поле не змінюється; `null` — очистити поле; `clear: true` — видалити
 * клітинку цілком. `baseVersion` — версія, яку бачив клієнт (null — клітинки ще не було; не передано — без
 * перевірки); розбіжність → CONFLICT.
 */
export interface GradebookEntryOp {
  /** `crypto.randomUUID()`: повтор того самого `opId` повертає DUPLICATE з першим результатом. */
  opId: Uuid;
  columnId: Uuid;
  studentId: Uuid;
  baseVersion?: Nullable<number>;
  grade?: Nullable<number>;
  markCode?: Nullable<string>;
  comment?: Nullable<string>;
  labelId?: Nullable<Uuid>;
  /** Оцінка в стовпці КП без причини — відмова 422 `OVERRIDE_REASON_REQUIRED`. */
  overrideReason?: Nullable<string>;
  /** Показати коментар студентові; без коментаря — відмова `COMMENT_PUBLIC_WITHOUT_COMMENT`. */
  commentPublic?: boolean;
  clear?: boolean;
}

/**
 * POST /api/me/journal/gradebooks/{id}/entries/batch, не більше 500 дій. `atomic: true` (вставка): будь-яка
 * відмова чи конфлікт відкочує все — 422 `GRADEBOOK_BATCH_REJECTED` з `results`. `atomic: false` (офлайн-черга):
 * кожна дія окремо. `reason` обовʼязкова для ADMIN.
 */
export interface GradebookEntryBatchRequest {
  atomic: boolean;
  source: GradebookEntrySource;
  reason?: Nullable<string>;
  ops: GradebookEntryOp[];
}

export type GradebookOpStatus = 'APPLIED' | 'DUPLICATE' | 'CONFLICT' | 'REJECTED';

/** Код і пояснення відмови однієї дії (коди — §5 «Errors»). */
export interface GradebookOpProblem {
  code: string;
  detail: string;
}

export interface GradebookEntryOpResult {
  opId: Uuid;
  status: GradebookOpStatus;
  /** Клітинка після дії (APPLIED, DUPLICATE); null — клітинку видалено. */
  entry?: Nullable<GradebookEntryDto>;
  /** CONFLICT: що зараз на сервері (null — клітинки немає), щоб показати обидва значення. */
  current?: Nullable<GradebookEntryDto>;
  problem?: Nullable<GradebookOpProblem>;
}

export interface GradebookEntryBatchResponse {
  /** Ревізія журналу після пакета (не змінюється, якщо нічого не застосовано). */
  revision: number;
  results: GradebookEntryOpResult[];
  /**
   * Підказки до пакета (J-13, lane 3-1a, `BatchWarningDto`): `PAIR_CANCELLED`, `STUDENT_ON_LEAVE` — запис уже
   * відбувся, це не відмова; `REPEATED_DIGIT` — «55» у 5-бальному журналі відхилено як поза шкалою, `suggestion` —
   * мабуть, 5. Відсутнє — підказок немає.
   */
  warnings?: GradebookEntryWarning[];
}

/** Підказка до однієї клітинки пакета: код, речення українською й (для `REPEATED_DIGIT`) що, мабуть, мали на увазі. */
export interface GradebookEntryWarning {
  opId: Nullable<Uuid>;
  columnId: Uuid;
  studentId: Uuid;
  code: string;
  detail: string;
  suggestion?: Nullable<number>;
}

/**
 * POST /api/me/journal/gradebooks/{id}/columns і PUT …/columns/{columnId} — власний стовпець (не LESSON;
 * CONTROL_PERIOD — 422 `COLUMN_KIND_NOT_SUPPORTED` до фази 1b). Вид після створення не змінюється (400 на `kind`).
 * Назва ≤ 100, коротка ≤ 20 символів, дата в межах семестру.
 */
export interface GradebookColumnRequest {
  kind: Exclude<GradebookColumnKind, 'LESSON'>;
  title: string;
  shortTitle?: Nullable<string>;
  date: IsoDate;
  subgroupNumber?: number;
  labelId?: Nullable<Uuid>;
  countsInAverage?: boolean;
  /** Лише PUT. */
  version?: number;
  /** Обовʼязкова для ADMIN (`writeNeedsReason`), інакше 400 на `reason`. */
  reason?: Nullable<string>;
}

/**
 * POST /api/me/journal/marks і PUT …/marks/{id} — власна позначка викладача (коледжу — /api/admin/journal/marks).
 * Код унікальний без огляду на регістр серед видимих: коледжу й моїх (§11.6). `absenceHours` — лише з `absence`,
 * `numericValue` — лише й завжди з VALUE.
 */
export interface GradebookMarkRequest {
  code: string;
  meaning: string;
  absence?: boolean;
  absenceHours?: Nullable<number>;
  /** Пропуск з поважної причини (лише з `absence`; інакше 400 на полі `excused`). Відсутнє в PUT — не змінюється. */
  excused?: boolean;
  averageMode?: MarkAverageMode;
  numericValue?: Nullable<number>;
  colorToken?: Nullable<GradebookColorToken>;
  active?: boolean;
  position?: number;
  /** Лише PUT. */
  version?: number;
}

/** POST /api/me/journal/labels і PUT …/labels/{id} — власна мітка: значення обовʼязкове (це легенда). */
export interface GradebookLabelRequest {
  target: GradebookLabelTarget;
  name: string;
  meaning: string;
  colorToken?: Nullable<GradebookColorToken>;
  /** Мітку видно студентові в кабінеті. Відсутнє в PUT — не змінюється, у POST — ні. */
  visibleToStudent?: boolean;
  active?: boolean;
  position?: number;
  version?: number;
}

/**
 * POST /api/me/journal/gradebooks/{id}/student-labels і PUT …/{labelId}: мітка студента. `wholeGroup` — в усіх
 * журналах групи (інакше лише в цьому); `validFrom` — типово початок семестру. Студент і `wholeGroup` після
 * створення не змінюються. `reason` — для ADMIN.
 */
export interface GradebookStudentLabelRequest {
  studentId?: Uuid;
  labelId: Uuid;
  wholeGroup?: boolean;
  validFrom?: Nullable<IsoDate>;
  validTo?: Nullable<IsoDate>;
  version?: number;
  reason?: Nullable<string>;
}

/** POST /api/me/journal/gradebooks/{id}/history/{auditId}/restore — клітинка знову як до цієї зміни аудиту. */
export interface GradebookRestoreRequest {
  reason?: Nullable<string>;
}

/** Що змінила дія аудиту (§11.9). */
export type GradebookAuditOp = 'CREATE' | 'UPDATE' | 'DELETE' | 'MOVE' | 'DELETE_COLUMN' | 'CONFIG';

/** Значення клітинки в аудиті («до» і «після») для CREATE, UPDATE, DELETE. */
export interface GradebookEntrySnapshot {
  grade: Nullable<number>;
  markCode: Nullable<string>;
  comment: Nullable<string>;
  labelId: Nullable<Uuid>;
  overrideReason: Nullable<string>;
}

/**
 * «До» і «після» інших дій аудиту: MOVE — слот `{date, pair, subgroup}`, CONFIG — стовпець чи мітка студента,
 * DELETE_COLUMN — стовпець з `entries`. Форма залежить від `op`, тому без точного типу.
 */
export type GradebookAuditDetails = Record<string, unknown>;

/** GET /api/me/journal/gradebooks/{id}/history?columnId&studentId&page&size — Page, нові спершу. */
export interface GradebookAuditDto {
  id: Uuid;
  at: IsoInstant;
  actor: string;
  op: GradebookAuditOp;
  columnId: Nullable<Uuid>;
  studentId: Nullable<Uuid>;
  /** Значення клітинки для CREATE, UPDATE, DELETE (`isCellAudit`); для інших `op` — `GradebookAuditDetails`. */
  before: Nullable<GradebookEntrySnapshot | GradebookAuditDetails>;
  after: Nullable<GradebookEntrySnapshot | GradebookAuditDetails>;
  reason: Nullable<string>;
  source: Nullable<GradebookEntrySource>;
}

