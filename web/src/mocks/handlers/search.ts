/**
 * Мок приватного пошуку палітри (ROADMAP 3-6a, core `search`): `/api/me/search` для персоналу й
 * `/api/student/search` для студента. Правила як у core:
 * - збіг — початок слова (прізвище, імʼя, по батькові, код групи, слово назви дисципліни); два слова — обидва;
 *   англійська розкладка («rj» → «ко») і латинські двійники в кодах груп («4ki1») теж знаходять;
 * - адміністратор бачить усі журнали семестру й усіх студентів їхніх груп; викладач — свої журнали (власні,
 *   заміни, куратор) і лише студентів цих груп; студент — лише власні дисципліни, ніколи інших студентів;
 * - до `limit` (типово 8) влучань кожного типу, журнали → студенти → викладачі; коротше 2 символів — порожньо.
 *
 * Журнали й списки студентів беруться з мока журналу (`handlers/gradebook.ts`, ЗГЕНЕРОВАНІ імена), тож кожне
 * влучання відкриває справжню сторінку мока.
 */
import { getResponse, http, HttpResponse } from 'msw';
import type { SearchHitDto } from '@/api/search';
import type { GradebookDto, GradebookRole, GradebookSummaryDto, Uuid } from '@/api/types';
import { DEV_ROLES } from '@/auth/devUser';
import { canonicalGroupCode, fromEnglishLayout, normalizeText } from '@/lib/search';
import { TEACHERS, TEMPLATE_LESSONS } from '../fixtures';
import { mockId } from '../ids';
import { apiPath, badRequest, problem } from '../kit';
import { handlers as gradebookHandlers } from './gradebook';
import { STUDENT_ME } from './me';

const MIN_LENGTH = 2;
const MAX_LENGTH = 100;
const DEFAULT_LIMIT = 8;
const MAX_LIMIT = 20;

/** Прочитання запиту: як набрано, у англійській розкладці, як код групи (лише для журналів). */
interface Readings {
  names: string[][];
  codes: string[][];
}

function words(text: string): string[] | null {
  const list = normalizeText(text).split(' ').filter(Boolean).slice(0, 2);
  return list.length > 0 ? list : null;
}

export function readingsOf(query: string): Readings | null {
  const trimmed = query.trim();
  if ([...trimmed].length < MIN_LENGTH) return null;
  const typed = words(trimmed);
  if (!typed) return null;
  const names = [typed];
  if (/[a-z]/i.test(trimmed)) {
    const layout = words(fromEnglishLayout(trimmed));
    if (layout) names.push(layout);
  }
  const code = canonicalGroupCode(trimmed.split(/\s+/)[0] ?? '');
  const codes = code ? [...names, [normalizeText(code), ...typed.slice(1)]] : names;
  return { names, codes };
}

/** Кожне слово запиту — початок якогось слова кандидата. */
function matches(readings: string[][], candidates: ReadonlyArray<string | null | undefined>): boolean {
  const pool = candidates.flatMap((text) => (text ? normalizeText(text).split(/[\s-]+/) : []));
  return readings.some((reading) => reading.every((word) => pool.some((candidate) => candidate.startsWith(word))));
}

function limitOf(url: URL): number | Response {
  const raw = url.searchParams.get('limit');
  if (raw === null) return DEFAULT_LIMIT;
  const limit = Number(raw);
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
    return badRequest('Некоректні дані запиту', [{ field: 'limit', message: `від 1 до ${MAX_LIMIT}` }]);
  }
  return limit;
}

function queryOf(url: URL): string | Response {
  const q = url.searchParams.get('q') ?? '';
  return q.length > MAX_LENGTH ? badRequest('Некоректні дані запиту', [{ field: 'q', message: `не довше ${MAX_LENGTH} символів` }]) : q;
}

/** Відповідь іншого обробника мока (журналу) як JSON; null — немає або помилка. */
async function mockJson<T>(base: string, path: string): Promise<T | null> {
  const response = await getResponse(gradebookHandlers, new Request(new URL(apiPath(path), base)));
  return response?.ok ? ((await response.json()) as T) : null;
}

const NO_STORE = { headers: { 'Cache-Control': 'no-store' } };

const HINT: Partial<Record<GradebookRole, string>> = { SUBSTITUTE: 'заміна', CURATOR: 'куратор', VIEWER: 'перегляд' };

async function staffSearch(request: Request): Promise<Response> {
  if (DEV_ROLES.includes('STUDENT') && !DEV_ROLES.some((role) => role === 'ADMIN' || role === 'TEACHER')) {
    return problem({ status: 403, detail: 'Пошук журналів і студентів — лише для викладачів і диспетчерів.' });
  }
  const url = new URL(request.url);
  const query = queryOf(url);
  if (query instanceof Response) return query;
  const limit = limitOf(url);
  if (limit instanceof Response) return limit;
  const readings = readingsOf(query);
  if (!readings) return HttpResponse.json([], NO_STORE);

  // адміністратор (як у моку журналу) — усі журнали; інакше — «мої»
  const all = await mockJson<GradebookSummaryDto[]>(request.url, '/admin/journal/gradebooks');
  const admin = all !== null;
  const books = all ?? (await mockJson<GradebookSummaryDto[]>(request.url, '/me/journal/gradebooks')) ?? [];

  const gradebooks: SearchHitDto[] = books
    .filter((book) => matches(readings.codes, [book.group.code, book.discipline.name, book.discipline.shortName]))
    .sort((a, b) => a.group.code.localeCompare(b.group.code, 'uk', { numeric: true }) || a.discipline.name.localeCompare(b.discipline.name, 'uk'))
    .slice(0, limit)
    .map((book) => ({
      type: 'GRADEBOOK',
      id: book.id,
      label: book.discipline.name,
      sublabel: book.group.code,
      hint: admin ? null : (HINT[book.role] ?? null),
      url: admin ? `/admin/journals/${book.id}` : `/me/journal/${book.id}`,
      avatarUrl: null,
    }));

  // студенти — зі списку першого журналу кожної групи в межах доступу
  const byGroup = new Map<Uuid, GradebookSummaryDto>();
  for (const book of books) {
    const known = byGroup.get(book.group.id);
    // посилання на журнал — власний чи заміна; куратор відкриває картку студента
    if (!known || (known.role === 'CURATOR' && book.role !== 'CURATOR')) byGroup.set(book.group.id, book);
  }
  const curated = new Set(books.filter((book) => book.role === 'CURATOR').map((book) => book.group.id));
  const students: SearchHitDto[] = [];
  const seen = new Set<Uuid>();
  for (const book of byGroup.values()) {
    const detail = await mockJson<GradebookDto>(request.url, `/me/journal/gradebooks/${book.id}`);
    for (const row of detail?.students ?? []) {
      const student = row.student;
      if (seen.has(student.id) || !matches(readings.names, [student.lastName, student.firstName, student.middleName])) continue;
      seen.add(student.id);
      students.push({
        type: 'STUDENT',
        id: student.id,
        label: [student.lastName, student.firstName, student.middleName].filter(Boolean).join(' '),
        sublabel: book.group.code,
        hint: null,
        url: admin
          ? `/admin/students?group=${book.group.id}&student=${student.id}`
          : curated.has(book.group.id) && book.role === 'CURATOR'
            ? `/me/curator/${book.group.id}/students/${student.id}`
            : `/me/journal/${book.id}?student=${student.id}`,
        avatarUrl: null,
      });
    }
  }
  students.sort((a, b) => a.label.localeCompare(b.label, 'uk'));

  const teachers: SearchHitDto[] = TEACHERS.filter((teacher) => teacher.active !== false)
    .filter((teacher) => matches(readings.names, [teacher.lastName, teacher.firstName, teacher.shortName]))
    .slice(0, limit)
    .map((teacher) => ({
      type: 'TEACHER',
      id: teacher.id,
      label: teacher.shortName,
      sublabel: teacher.firstName ? [teacher.lastName, teacher.firstName, teacher.middleName].filter(Boolean).join(' ') : null,
      hint: null,
      url: `/t/${teacher.id}`,
      avatarUrl: null,
    }));

  return HttpResponse.json([...gradebooks, ...students.slice(0, limit), ...teachers], NO_STORE);
}

/** Дисципліни студента з мока кабінету: ті самі id журналів, що й на сторінці «Оцінки». */
function studentDisciplines(): SearchHitDto[] {
  const student = STUDENT_ME.extensions!.student!;
  const seen = new Map<Uuid, SearchHitDto>();
  for (const lesson of TEMPLATE_LESSONS) {
    if (lesson.group.id !== student.groupId || (lesson.subgroup !== 0 && lesson.subgroup !== 1)) continue;
    if (seen.has(lesson.discipline.id)) continue;
    const id = mockId('student-gradebook', lesson.discipline.shortName);
    seen.set(lesson.discipline.id, {
      type: 'DISCIPLINE',
      id,
      label: lesson.discipline.name,
      sublabel: student.groupCode,
      hint: null,
      url: `/s/grades/${id}`,
      avatarUrl: null,
    });
  }
  return [...seen.values()].sort((a, b) => a.label.localeCompare(b.label, 'uk'));
}

export const handlers = [
  http.get(apiPath('/me/search'), ({ request }) => staffSearch(request)),

  http.get(apiPath('/student/search'), ({ request }) => {
    if (!DEV_ROLES.includes('STUDENT')) {
      return problem({ status: 403, detail: 'Ваш обліковий запис не привʼязано до студента.', code: 'ACCOUNT_NOT_LINKED_TO_STUDENT' });
    }
    const url = new URL(request.url);
    const query = queryOf(url);
    if (query instanceof Response) return query;
    const limit = limitOf(url);
    if (limit instanceof Response) return limit;
    const readings = readingsOf(query);
    if (!readings) return HttpResponse.json([], NO_STORE);
    const hits = studentDisciplines().filter((hit) => matches(readings.names, [hit.label])).slice(0, limit);
    return HttpResponse.json(hits, NO_STORE);
  }),
];
