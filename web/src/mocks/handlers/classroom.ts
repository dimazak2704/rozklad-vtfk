/**
 * Мок-API Google Classroom (I-01, контракт — `api/classroom.ts`; бекенд — лейн 3-8a, провайдер `fake`). Журнали — пари
 * група × дисципліна з базового розкладу активного семестру, id як у мок-журналі (`gradebook.ts`), тож посилання на
 * журнал 4КІ1 ведуть у справжній мок-журнал. Мок-користувач персоналу — Кренцін: власник своїх журналів, куратор 4КІ1
 * (`curator.ts`), викладач групи для читання решти журналів своїх груп; адміністратор бачить усе.
 *
 * Класи ДЕМО: детерміновані id курсу й 7-символьні коди з id журналу, як у `FakeClassroomGateway`. Засіяно два класи
 * 4КІ1 (один свій, один колеги) і два «наявні» класи Кренціна в Google, які можна привʼязати.
 *
 * Збої для тестів і e2e: `setMockClassroomFailure(gradebookId, 'row' | 'rate-limit')` або прапорець сторінки
 * `?mockClassroomFail=rate-limit` (друге створення в сесії отримає 429) / `row` (перше створення — помилка рядка).
 */
import { http, HttpResponse } from 'msw';
import type {
  ClassroomCourseDto,
  ClassroomCreateResultDto,
  ClassroomLinkDto,
  ClassroomOverviewDto,
  ClassroomProvider,
  ClassroomRowDto,
  ClassroomRowRole,
  ClassroomSettingsDto,
  ClassroomSettingsRequest,
} from '@/api/classroom';
import type { DisciplineRef, FieldErrorDto, GroupRef, TeacherRef, Uuid } from '@/api/types';
import { DEV_ROLES } from '@/auth/devUser';
import { DEFAULT_NAME_TEMPLATE, DEFAULT_SECTION_TEMPLATE, renderTemplate, templateProblem, yearsLabel } from '@/components/classroom/model';
import { ACADEMIC_YEAR, ACTIVE_SEMESTER, findGroup, groupNamed, teacherNamed, teacherRef, TEMPLATE_LESSONS } from '../fixtures';
import { mockId } from '../ids';
import { apiPath, badRequest, businessRule, notFound, problem, readJson } from '../kit';
import { createMockStore } from '../store';
import { mockCuratedGroups } from './curator';
import { mockNow } from './meta';

// ───────────────────────── Журнали ─────────────────────────

interface MockGradebook {
  id: Uuid;
  group: GroupRef;
  discipline: DisciplineRef;
  owners: TeacherRef[];
}

const KRENTSIN = teacherRef(teacherNamed('Кренцін'));
const UK = new Intl.Collator('uk');

let gradebookCache: MockGradebook[] | null = null;

/** Усі журнали активного семестру: група × дисципліна з базового розкладу. */
function gradebooks(): MockGradebook[] {
  if (gradebookCache) return gradebookCache;
  const byKey = new Map<string, MockGradebook & { ownerMap: Map<Uuid, TeacherRef> }>();
  for (const lesson of TEMPLATE_LESSONS) {
    if (!lesson.discipline) continue;
    const key = `${lesson.group.id}|${lesson.discipline.id}`;
    const item = byKey.get(key) ?? {
      id: mockId('gradebook', `${ACTIVE_SEMESTER.id}|${lesson.group.id}|${lesson.discipline.id}`),
      group: {
        id: lesson.group.id,
        code: lesson.group.code,
        course: lesson.group.course,
      },
      discipline: lesson.discipline,
      owners: [],
      ownerMap: new Map<Uuid, TeacherRef>(),
    };
    if (lesson.teacher) item.ownerMap.set(lesson.teacher.id, lesson.teacher);
    byKey.set(key, item);
  }
  gradebookCache = [...byKey.values()]
    .map(({ ownerMap, ...gradebook }) => ({
      ...gradebook,
      owners: [...ownerMap.values()].sort((a, b) => UK.compare(a.shortName, b.shortName)),
    }))
    .sort((a, b) => UK.compare(a.group.code, b.group.code) || UK.compare(a.discipline.name, b.discipline.name));
  return gradebookCache;
}

const isAdmin = () => DEV_ROLES.includes('ADMIN') || DEV_ROLES.length === 0;
const isStaff = () => isAdmin() || DEV_ROLES.includes('TEACHER');
const isOwner = (gradebook: MockGradebook) => gradebook.owners.some((t) => t.id === KRENTSIN.id);
const isCurator = (groupId: Uuid) => mockCuratedGroups().some((g) => g.id === groupId);
const teachesGroup = (groupId: Uuid) => gradebooks().some((g) => g.group.id === groupId && isOwner(g));

function roleOf(gradebook: MockGradebook): ClassroomRowRole | null {
  if (isOwner(gradebook)) return 'OWNER';
  if (isAdmin()) return 'ADMIN';
  if (isCurator(gradebook.group.id)) return 'CURATOR';
  return teachesGroup(gradebook.group.id) ? 'VIEWER' : null;
}

function findGradebook(id: string | undefined): MockGradebook {
  const gradebook = gradebooks().find((g) => g.id === id);
  if (!gradebook || roleOf(gradebook) === null) throw notFound('Журнал не знайдено.');
  return gradebook;
}

function requireOwner(gradebook: MockGradebook): void {
  if (!isOwner(gradebook)) {
    throw problem({
      status: 403,
      code: 'CLASSROOM_READ_ONLY',
      detail: 'Класи створює й відвʼязує лише викладач журналу; вам доступний перегляд.',
    });
  }
}

// ───────────────────────── Класи (демо Google) ─────────────────────────

interface StoredCourse {
  courseId: string;
  name: string;
  section: string | null;
  enrollmentCode: string | null;
  alternateLink: string | null;
  state: ClassroomCourseDto['state'];
}

interface StoredLink {
  course: StoredCourse;
  /** Викладач, від чийого імені створено клас. */
  teacher: TeacherRef | null;
  /** Створений системою (з псевдонімом), а не привʼязаний наявний. */
  createdBySystem: boolean;
  curatorState: ClassroomLinkDto['curatorState'];
  provider: ClassroomProvider;
  createdAt: string;
  createdBy: string;
  version: number;
}

const CODE_ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789';

/** Детермінований 7-символьний код і числовий id курсу з ключа (як `FakeClassroomGateway`). */
function fakeCourse(key: string, name: string, section: string | null, state: StoredCourse['state'] = 'ACTIVE'): StoredCourse {
  const hex = mockId('classroom-course', key).replace(/-/g, '');
  let code = '';
  for (let i = 0; i < 7; i += 1) code += CODE_ALPHABET[Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16) % CODE_ALPHABET.length];
  const courseId = String((BigInt(`0x${hex.slice(0, 12)}`) % 900_000_000_000n) + 100_000_000_000n);
  return {
    courseId,
    name,
    section,
    enrollmentCode: state === 'ACTIVE' ? code : null,
    alternateLink: `https://classroom.google.com/c/${btoa(courseId).replace(/=+$/, '')}`,
    state,
  };
}

function nameValues(gradebook: MockGradebook) {
  return {
    discipline: gradebook.discipline.name,
    group: gradebook.group.code,
    years: yearsLabel(ACADEMIC_YEAR.name),
  };
}

function proposedName(gradebook: MockGradebook): string {
  return renderTemplate(settingsStore.get().nameTemplate, nameValues(gradebook));
}

function proposedSection(gradebook: MockGradebook): string {
  return renderTemplate(settingsStore.get().sectionTemplate, nameValues(gradebook));
}

interface ClassroomState {
  /** За id журналу. */
  links: Map<Uuid, StoredLink>;
  /** Класи Кренціна в Google, які не привʼязані до журналів (ДЕМО). */
  looseCourses: StoredCourse[];
  /** Скільки запитів створення вже було (для прапорця `rate-limit`). */
  createCalls: number;
  failures: Map<Uuid, MockClassroomFailure>;
  sendAvailable: boolean;
}

export type MockClassroomFailure = 'row' | 'rate-limit' | 'unavailable';

function seedState(): ClassroomState {
  const group = groupNamed('4КІ1');
  const own = gradebooks().filter((g) => g.group.id === group.id && isOwner(g));
  const colleague = gradebooks().find((g) => g.group.id === group.id && !isOwner(g));
  const links = new Map<Uuid, StoredLink>();
  const seedLink = (gradebook: MockGradebook | undefined, createdBy: string, curatorState: StoredLink['curatorState']) => {
    if (!gradebook) return;
    const name = renderTemplate(DEFAULT_NAME_TEMPLATE, nameValues(gradebook));
    links.set(gradebook.id, {
      course: fakeCourse(gradebook.id, name, gradebook.group.code),
      teacher: gradebook.owners[0] ?? null,
      createdBySystem: true,
      curatorState,
      provider: 'FAKE',
      createdAt: '2026-09-02T07:40:00Z',
      createdBy,
      version: 0,
    });
  };
  seedLink(own[0], 'krentsin', 'SKIPPED');
  seedLink(colleague, 'colleague', 'ADDED');
  return {
    links,
    looseCourses: [
      fakeCourse('loose-methodical', 'Методичне обʼєднання викладачів', null),
      fakeCourse('loose-archive', 'Проєктування ІС · 4КІ1 · 2025/26', '4КІ1', 'ARCHIVED'),
    ],
    createCalls: 0,
    failures: new Map(),
    sendAvailable: false,
  };
}

const store = createMockStore<ClassroomState | null>(() => null);

function state(): ClassroomState {
  const current = store.get();
  if (current) return current;
  const created = seedState();
  store.set(created);
  return created;
}

/** Збій створення для журналу (скидається після кожного тесту). */
export function setMockClassroomFailure(gradebookId: Uuid, failure: MockClassroomFailure | null): void {
  if (failure) state().failures.set(gradebookId, failure);
  else state().failures.delete(gradebookId);
}

/** Чи є відправник кодів через бота (до 4-4b — ні). */
export function setMockClassroomSend(available: boolean): void {
  state().sendAvailable = available;
}

/** Журнали Кренціна (для тестів і e2e). */
export function mockOwnClassroomGradebooks(): Array<{
  id: Uuid;
  group: string;
  discipline: string;
  linked: boolean;
}> {
  return gradebooks()
    .filter(isOwner)
    .map((g) => ({
      id: g.id,
      group: g.group.code,
      discipline: g.discipline.name,
      linked: state().links.has(g.id),
    }));
}

function pageFlag(name: string): string | null {
  return typeof location === 'undefined' ? null : new URLSearchParams(location.search).get(name);
}

// ───────────────────────── Відповіді ─────────────────────────

function linkDto(link: StoredLink): ClassroomLinkDto {
  return {
    courseId: link.course.courseId,
    name: link.course.name,
    enrollmentCode: link.course.enrollmentCode,
    alternateLink: link.course.alternateLink,
    state: link.course.state,
    provider: link.provider,
    demo: link.provider === 'FAKE',
    createdBySystem: link.createdBySystem,
    curatorState: link.curatorState,
    teacher: link.teacher ? { id: link.teacher.id, shortName: link.teacher.shortName } : null,
    createdAt: link.createdAt,
    createdBy: link.createdBy,
    version: link.version,
  };
}

function rowDto(gradebook: MockGradebook): ClassroomRowDto {
  const role = roleOf(gradebook) ?? 'VIEWER';
  const link = state().links.get(gradebook.id);
  return {
    gradebookId: gradebook.id,
    group: { id: gradebook.group.id, code: gradebook.group.code },
    discipline: { id: gradebook.discipline.id, name: gradebook.discipline.name, shortName: gradebook.discipline.shortName },
    role,
    canManage: isOwner(gradebook),
    plannedName: proposedName(gradebook),
    link: link ? linkDto(link) : null,
  };
}

function overview(rows: MockGradebook[], group: GroupRef | null): ClassroomOverviewDto {
  const provider = settingsStore.get().provider;
  return {
    semester: {
      id: ACTIVE_SEMESTER.id,
      name: ACTIVE_SEMESTER.name,
      years: ACADEMIC_YEAR.name,
    },
    provider,
    demo: provider === 'FAKE',
    canSend: state().sendAvailable,
    group: group ? { id: group.id, code: group.code } : null,
    rows: rows.map(rowDto),
  };
}

function groupRows(groupId: string): {
  rows: MockGradebook[];
  group: GroupRef;
} {
  const group = findGroup(groupId);
  if (!group) throw notFound('Групу не знайдено.');
  if (!isAdmin() && !isCurator(group.id) && !teachesGroup(group.id)) {
    throw problem({
      status: 403,
      code: 'CLASSROOM_NOT_TEACHING',
      detail: 'Ви не викладаєте в цьому журналі чи групі в цьому семестрі.',
    });
  }
  return {
    rows: gradebooks().filter((g) => g.group.id === group.id),
    group: { id: group.id, code: group.code, course: group.course },
  };
}

function rateLimited(): Response {
  return problem({
    status: 429,
    code: 'CLASSROOM_RATE_LIMITED',
    detail: 'Google Classroom тимчасово обмежив кількість запитів. Спробуйте за хвилину.',
    extensions: {},
  });
}

function createOne(gradebook: MockGradebook): ClassroomCreateResultDto | Response {
  const current = state();
  const existing = current.links.get(gradebook.id);
  if (existing)
    return {
      gradebookId: gradebook.id,
      status: 'ALREADY_LINKED',
      link: linkDto(existing),
      code: null,
      message: null,
    };
  const failure = current.failures.get(gradebook.id);
  if (failure === 'rate-limit') return rateLimited();
  if (failure === 'unavailable') {
    return problem({
      status: 503,
      code: 'CLASSROOM_UNAVAILABLE',
      detail: 'Google Classroom зараз не відповідає. Спробуйте трохи пізніше.',
    });
  }
  if (failure === 'row') {
    return {
      gradebookId: gradebook.id,
      status: 'FAILED',
      link: null,
      code: 'CLASSROOM_OWNER_EMAIL',
      message: 'У вашій картці викладача немає пошти коледжу в Google Workspace: попросіть адміністратора її вказати.',
    };
  }
  const name = proposedName(gradebook);
  const curatorState: StoredLink['curatorState'] = !settingsStore.get().addCurator || isCurator(gradebook.group.id) ? 'SKIPPED' : 'ADDED';
  const link: StoredLink = {
    course: fakeCourse(gradebook.id, name, proposedSection(gradebook) || null),
    teacher: KRENTSIN,
    createdBySystem: true,
    curatorState,
    provider: settingsStore.get().provider,
    createdAt: mockNow().toISOString(),
    createdBy: 'krentsin',
    version: 0,
  };
  current.links.set(gradebook.id, link);
  return {
    gradebookId: gradebook.id,
    status: 'CREATED',
    link: linkDto(link),
    code: null,
    message: null,
  };
}

function courseDto(course: StoredCourse): Omit<ClassroomCourseDto, 'linkedGradebookId'> {
  return {
    courseId: course.courseId,
    name: course.name,
    enrollmentCode: course.enrollmentCode,
    alternateLink: course.alternateLink,
    state: course.state,
  };
}

function teacherCourses(): ClassroomCourseDto[] {
  const current = state();
  const linked: ClassroomCourseDto[] = [...current.links.entries()]
    .filter(([gradebookId]) => {
      const gradebook = gradebooks().find((g) => g.id === gradebookId);
      return gradebook !== undefined && isOwner(gradebook);
    })
    .map(([gradebookId, link]) => ({
      ...courseDto(link.course),
      linkedGradebookId: gradebookId,
    }));
  const loose = current.looseCourses.map((course) => ({
    ...courseDto(course),
    linkedGradebookId: null,
  }));
  return [...loose, ...linked].sort((a, b) => UK.compare(a.name, b.name));
}

function ifMatchVersion(request: Request): number | null {
  const raw = request.headers.get('If-Match');
  if (!raw) return null;
  const version = Number(raw.replace(/^W\//, '').replace(/"/g, ''));
  return Number.isInteger(version) ? version : Number.NaN;
}

// ───────────────────────── Налаштування ─────────────────────────

const settingsStore = createMockStore<ClassroomSettingsDto>(() => ({
  version: 0,
  nameTemplate: DEFAULT_NAME_TEMPLATE,
  sectionTemplate: DEFAULT_SECTION_TEMPLATE,
  addCurator: true,
  provider: 'FAKE',
  providerOverride: null,
  configuredProvider: 'FAKE',
  providers: [
    { provider: 'FAKE', ready: true },
    { provider: 'DOMAIN', ready: false },
    { provider: 'TEACHER', ready: false },
  ],
  placeholders: ['{discipline}', '{group}', '{years}'],
  example: { name: 'Проєктування ІС · 4КІ1 · 2026/27', section: '4КІ1' },
  updatedBy: null,
  updatedAt: null,
}));

function requireAdmin(): void {
  if (!isAdmin()) throw problem({ status: 403, detail: 'Недостатньо прав.' });
}

function requireStaff(): void {
  if (!isStaff()) throw problem({ status: 403, detail: 'Недостатньо прав.' });
}

function exportFile(format: 'xlsx' | 'pdf', group: GroupRef, rows: MockGradebook[]): Response {
  const lines = rows.map((g) => {
    const link = state().links.get(g.id);
    return [g.group.code, g.discipline.name, g.owners.map((t) => t.shortName).join(', '), link?.course.name ?? '', link?.course.enrollmentCode ?? ''].join(
      '\t',
    );
  });
  const body = `Група\tДисципліна\tВикладач\tКлас\tКод\n${lines.join('\n')}\n`;
  const type = format === 'xlsx' ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'application/pdf';
  const fileName = `Класи ${group.code}.${format}`;
  return new HttpResponse(new Blob([body], { type }), {
    status: 200,
    headers: {
      'Content-Type': type,
      'Content-Disposition': `attachment; filename="classes.${format}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
    },
  });
}

// ───────────────────────── Обробники ─────────────────────────

export const handlers = [
  http.get(apiPath('/me/classroom'), ({ request }) => {
    requireStaff();
    const groupId = new URL(request.url).searchParams.get('groupId');
    if (groupId) {
      const { rows, group } = groupRows(groupId);
      return HttpResponse.json(overview(rows, group));
    }
    return HttpResponse.json(overview(gradebooks().filter(isOwner), null));
  }),

  http.get(apiPath('/me/classroom/courses'), () => {
    requireStaff();
    const provider = settingsStore.get().provider;
    return HttpResponse.json({ provider, demo: provider === 'FAKE', courses: teacherCourses() });
  }),

  http.post(apiPath('/me/classroom/create'), async ({ request }) => {
    requireStaff();
    const body = await readJson<{ gradebookIds?: unknown }>(request);
    const ids = Array.isArray(body.gradebookIds) ? body.gradebookIds.filter((id): id is string => typeof id === 'string') : [];
    if (ids.length === 0 || ids.length > 100) {
      return badRequest('Оберіть від 1 до 100 журналів.', [{ field: 'gradebookIds', message: 'Від 1 до 100 журналів' }]);
    }
    const targets = ids.map((id) => findGradebook(id));
    targets.forEach(requireOwner);
    const current = state();
    current.createCalls += 1;
    const flag = pageFlag('mockClassroomFail');
    if (flag === 'rate-limit' && current.createCalls === 2) return rateLimited();
    const results: ClassroomCreateResultDto[] = [];
    for (const gradebook of targets) {
      if (flag === 'row' && current.createCalls === 1 && results.length === 0 && !current.links.has(gradebook.id)) {
        current.failures.set(gradebook.id, 'row');
      }
      const result = createOne(gradebook);
      if (result instanceof Response) {
        if (results.length === 0) return result;
        const body = (await result.json()) as Record<string, unknown>;
        return HttpResponse.json(
          { ...body, results },
          {
            status: result.status,
            headers: { 'Content-Type': 'application/problem+json' },
          },
        );
      }
      if (flag === 'row') current.failures.delete(gradebook.id);
      results.push(result);
    }
    const count = (status: ClassroomCreateResultDto['status']) => results.filter((r) => r.status === status).length;
    return HttpResponse.json({
      created: count('CREATED'),
      linked: count('LINKED_EXISTING'),
      alreadyLinked: count('ALREADY_LINKED'),
      failed: count('FAILED'),
      results,
    });
  }),

  http.post(apiPath('/me/classroom/link'), async ({ request }) => {
    requireStaff();
    const body = await readJson<{ gradebookId?: string; courseId?: string }>(request);
    const errors: FieldErrorDto[] = [];
    if (!body.gradebookId) errors.push({ field: 'gradebookId', message: 'Оберіть журнал' });
    if (!body.courseId) errors.push({ field: 'courseId', message: 'Оберіть клас' });
    if (errors.length) return badRequest('Оберіть журнал і клас.', errors);
    const gradebook = findGradebook(body.gradebookId);
    requireOwner(gradebook);
    const current = state();
    if (current.links.has(gradebook.id)) {
      return problem({
        status: 409,
        code: 'CLASSROOM_ALREADY_LINKED',
        detail: 'Журнал уже має клас. Відвʼяжіть його, щоб привʼязати інший.',
      });
    }
    const course = teacherCourses().find((c) => c.courseId === body.courseId);
    if (!course) {
      return problem({
        status: 404,
        code: 'CLASSROOM_COURSE_NOT_FOUND',
        detail: 'Клас не знайдено серед ваших класів Google Classroom.',
      });
    }
    if (course.linkedGradebookId) {
      return problem({
        status: 409,
        code: 'CLASSROOM_ALREADY_LINKED',
        detail: 'Цей клас уже привʼязано до іншого журналу.',
      });
    }
    if (course.state !== 'ACTIVE' && course.state !== 'PROVISIONED') {
      return businessRule('CLASSROOM_COURSE_NOT_LINKABLE', 'Цей клас архівовано, відхилено чи призупинено: привʼязати можна лише активний клас.');
    }
    const stored = current.looseCourses.find((c) => c.courseId === course.courseId);
    if (!stored) return notFound('Клас не знайдено.');
    current.looseCourses = current.looseCourses.filter((c) => c !== stored);
    current.links.set(gradebook.id, {
      course: stored,
      teacher: KRENTSIN,
      createdBySystem: false,
      curatorState: null,
      provider: settingsStore.get().provider,
      createdAt: mockNow().toISOString(),
      createdBy: 'krentsin',
      version: 0,
    });
    return HttpResponse.json(rowDto(gradebook));
  }),

  http.get(apiPath('/me/classroom/export.:format'), ({ request, params }) => {
    requireStaff();
    const format = params.format;
    if (format !== 'xlsx' && format !== 'pdf') return notFound('Формат не підтримується.');
    const groupId = new URL(request.url).searchParams.get('groupId');
    if (!groupId) return badRequest('Не вказано параметр groupId.', [{ field: 'groupId', message: 'Обовʼязковий параметр' }]);
    const group = findGroup(groupId);
    if (!group) return notFound('Групу не знайдено.');
    if (!isAdmin() && !isCurator(group.id)) {
      return problem({
        status: 403,
        code: 'CLASSROOM_CURATOR_ONLY',
        detail: 'Список класів групи доступний куратору групи та адміністратору.',
      });
    }
    return exportFile(
      format,
      { id: group.id, code: group.code, course: group.course },
      gradebooks().filter((g) => g.group.id === group.id),
    );
  }),

  http.post(apiPath('/me/classroom/send'), async ({ request }) => {
    requireStaff();
    const body = await readJson<{ groupId?: string }>(request);
    if (!body.groupId) return badRequest('Не вказано групу.', [{ field: 'groupId', message: 'Обовʼязкове поле' }]);
    const { rows } = groupRows(body.groupId);
    if (!isAdmin() && !isCurator(body.groupId) && !rows.some(isOwner)) {
      return problem({
        status: 403,
        code: 'CLASSROOM_NOT_TEACHING',
        detail: 'Ви не викладаєте в цій групі.',
      });
    }
    if (!state().sendAvailable) return HttpResponse.json({ capability: false, codes: 0, chats: 0 });
    if (!rows.some((g) => state().links.get(g.id)?.course.enrollmentCode)) {
      return businessRule('CLASSROOM_NO_CODES', 'У групи ще немає класів з кодом: спершу створіть класи.');
    }
    const codes = rows.filter((g) => state().links.get(g.id)?.course.enrollmentCode).length;
    return HttpResponse.json({ capability: true, codes, chats: 3 });
  }),

  http.delete(apiPath('/me/classroom/:gradebookId'), ({ request, params }) => {
    requireStaff();
    const gradebook = findGradebook(String(params.gradebookId));
    requireOwner(gradebook);
    const current = state();
    const link = current.links.get(gradebook.id);
    if (!link) return notFound('Журнал не має привʼязаного класу.');
    const version = ifMatchVersion(request);
    if (version === null) {
      return problem({
        status: 428,
        code: 'IF_MATCH_REQUIRED',
        detail: 'Не вказано версію запису (заголовок If-Match). Оновіть сторінку та повторіть дію.',
      });
    }
    if (version !== link.version) {
      return problem({
        status: 409,
        code: 'CLASSROOM_LINK_CHANGED',
        detail: 'Клас журналу щойно змінив інший користувач. Оновіть сторінку та повторіть дію.',
      });
    }
    current.links.delete(gradebook.id);
    // клас у Google лишається: його знову можна привʼязати
    current.looseCourses = [...current.looseCourses, link.course];
    return new HttpResponse(null, { status: 204 });
  }),

  http.get(apiPath('/admin/classroom'), ({ request }) => {
    requireAdmin();
    // як `ClassroomDtos.AdminOverviewDto` ядра: лише привʼязані класи та їхня кількість по групах
    const groupId = new URL(request.url).searchParams.get('groupId');
    const linked = gradebooks().filter((g) => state().links.has(g.id) && (!groupId || g.group.id === groupId));
    const perGroup = new Map<Uuid, { id: Uuid; code: string; linked: number }>();
    for (const g of linked) {
      const row = perGroup.get(g.group.id) ?? { id: g.group.id, code: g.group.code, linked: 0 };
      row.linked += 1;
      perGroup.set(g.group.id, row);
    }
    const provider = settingsStore.get().provider;
    return HttpResponse.json({
      semester: { id: ACTIVE_SEMESTER.id, name: ACTIVE_SEMESTER.name, years: ACADEMIC_YEAR.name },
      provider,
      demo: provider === 'FAKE',
      groups: [...perGroup.values()].sort((a, b) => UK.compare(a.code, b.code)),
      items: linked.map((g) => {
        const row = rowDto(g);
        return { gradebookId: row.gradebookId, group: row.group, discipline: row.discipline, link: row.link };
      }),
    });
  }),

  http.get(apiPath('/admin/classroom/settings'), () => {
    requireAdmin();
    return HttpResponse.json(settingsStore.get());
  }),

  http.put(apiPath('/admin/classroom/settings'), async ({ request }) => {
    requireAdmin();
    const body = await readJson<Partial<ClassroomSettingsRequest>>(request);
    const current = settingsStore.get();
    const errors: FieldErrorDto[] = [];
    const nameProblem = templateProblem(body.nameTemplate ?? '');
    if (nameProblem) errors.push({ field: 'nameTemplate', message: nameProblem });
    const sectionProblem = templateProblem(body.sectionTemplate ?? '', {
      required: false,
    });
    if (sectionProblem) errors.push({ field: 'sectionTemplate', message: sectionProblem });
    if (typeof body.addCurator !== 'boolean') errors.push({ field: 'addCurator', message: 'Оберіть так чи ні' });
    if (typeof body.version !== 'number') errors.push({ field: 'version', message: 'Обовʼязкове поле' });
    if (errors.length) return badRequest('Перевірте налаштування класів.', errors);
    if (body.version !== current.version) {
      return problem({
        status: 409,
        code: 'CLASSROOM_SETTINGS_CHANGED',
        detail: 'Налаштування класів щойно змінив інший адміністратор. Оновіть сторінку та повторіть дію.',
      });
    }
    const provider = body.provider ?? null;
    if (provider !== null && !current.providers.some((p) => p.provider === provider && p.ready)) {
      return businessRule('CLASSROOM_PROVIDER_NOT_READY', 'Цей спосіб підключення до Google Classroom не налаштовано на сервері.');
    }
    const saved: ClassroomSettingsDto = {
      ...current,
      nameTemplate: (body.nameTemplate ?? '').trim(),
      sectionTemplate: (body.sectionTemplate ?? '').trim(),
      addCurator: body.addCurator as boolean,
      provider: provider ?? current.configuredProvider,
      providerOverride: provider,
      version: current.version + 1,
      updatedAt: mockNow().toISOString(),
      updatedBy: 'admin',
    };
    settingsStore.set(saved);
    return HttpResponse.json(saved);
  }),
];
