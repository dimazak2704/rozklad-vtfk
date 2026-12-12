/**
 * Mock of the rating configuration (core `rating`, lane 1-7a): `GET/PUT /api/admin/rating/scheme` and
 * `GET/PUT /api/admin/rating/coefficients?semesterId&specialtyId&course`, following core `AdminRatingController`,
 * `RatingSchemeService` and `RatingCoefficientService`: the invariants are 400 field errors under `scheme.` (the
 * same `schemeProblems` the page runs, a port of `RatingScheme.problems()`), stale versions are 409 `stale-data`
 * with `RATING_SCHEME_CHANGED` / `RATING_COEFFICIENT_CHANGED`, a coefficient `null` removes the row.
 *
 * A cohort's disciplines are the ones its groups have in the published timetable plus every stored row. The demo
 * values (0,6 / 0,4 for the 4th course of КІ in the first semester) are synthetic.
 */
import { http, HttpResponse } from 'msw';
import type {
  RatingCoefficientRow,
  RatingCoefficientsDto,
  RatingCoefficientsUpdate,
  RatingSchemeDto,
  RatingSchemeUpdate,
} from '@/api/rating';
import type { DisciplineRef, FieldErrorDto, Uuid } from '@/api/types';
import { schemeProblems } from '@/components/rating/calculator';
import { COEFFICIENT_MAX, COEFFICIENT_SCALE, RATING_COEFFICIENT_CHANGED, RATING_SCHEME_CHANGED, SCHEME_FIELD_PREFIX } from '@/components/rating/constants';
import { DEFAULT_CONVERSION, DEFAULT_SCHEME } from '@/components/rating/defaults';
import { DISCIPLINES, GROUPS, SEMESTERS, SPECIALTIES, TEMPLATE_LESSONS } from '../fixtures';
import { apiPath, badRequest, notFound, problem, readJson, requiredParam } from '../kit';
import { createMockStore } from '../store';

const ADMIN_NAME = 'admin';
const MIN_COURSE = 1;
const MAX_COURSE = 6;
const DEFAULT_COEFFICIENT = 1;

const scheme = createMockStore<RatingSchemeDto>(() => ({
  scheme: structuredClone(DEFAULT_SCHEME),
  conversion: structuredClone(DEFAULT_CONVERSION),
  fivePointMax: 5,
  version: 0,
  updatedAt: null,
  updatedBy: null,
}));

interface StoredCoefficient {
  coefficient: number;
  version: number;
  updatedAt: string;
  updatedBy: string;
}

const cohortKey = (semesterId: Uuid, specialtyId: Uuid, course: number) => `${semesterId}|${specialtyId}|${course}`;

const BY_ORDER = [...SEMESTERS].sort((a, b) => a.startsOn.localeCompare(b.startsOn));
const FIRST = BY_ORDER[0]!;
const KI = SPECIALTIES.find((s) => s.letters === 'КІ');
const DISCIPLINE_BY_ID = new Map(DISCIPLINES.map((d) => [d.id, d]));

function ref(id: Uuid): DisciplineRef {
  const found = DISCIPLINE_BY_ID.get(id);
  return found ? { id, shortName: found.shortName, name: found.name, color: found.color ?? null } : { id, shortName: '?', name: 'Невідома дисципліна', color: null };
}

/** Disciplines a cohort has gradebooks of: what its groups have in the published timetable. */
function timetableDisciplines(specialtyId: Uuid, course: number): Set<Uuid> {
  const groups = new Set(GROUPS.filter((g) => g.specialty?.id === specialtyId && g.course === course).map((g) => g.id));
  return new Set(TEMPLATE_LESSONS.filter((lesson) => groups.has(lesson.group.id)).map((lesson) => lesson.discipline.id));
}

// ДЕМО: синтетичні коефіцієнти 0,6 / 0,4 для 4 курсу КІ в першому семестрі (частина дисциплін ще типова)
const coefficients = createMockStore(() => {
  const store = new Map<string, Map<Uuid, StoredCoefficient>>();
  if (!KI) return store;
  const rows = new Map<Uuid, StoredCoefficient>();
  [...timetableDisciplines(KI.id, 4)]
    .map(ref)
    .sort((a, b) => a.name.localeCompare(b.name, 'uk'))
    .slice(0, 4)
    .forEach((discipline, index) =>
      rows.set(discipline.id, { coefficient: index % 2 === 0 ? 0.6 : 0.4, version: 0, updatedAt: '2026-09-01T07:00:00Z', updatedBy: ADMIN_NAME }),
    );
  store.set(cohortKey(FIRST.id, KI.id, 4), rows);
  return store;
});

/** The latest earlier semester with any stored coefficient of the same specialty and course. */
function previousSemester(semesterId: Uuid, specialtyId: Uuid, course: number) {
  const index = BY_ORDER.findIndex((s) => s.id === semesterId);
  for (let i = index - 1; i >= 0; i -= 1) {
    const candidate = BY_ORDER[i]!;
    if ((coefficients.get().get(cohortKey(candidate.id, specialtyId, course))?.size ?? 0) > 0) return candidate;
  }
  return null;
}

function coefficientsDto(semesterId: Uuid, specialtyId: Uuid, course: number): RatingCoefficientsDto {
  const semester = SEMESTERS.find((s) => s.id === semesterId)!;
  const specialty = SPECIALTIES.find((s) => s.id === specialtyId)!;
  const own = coefficients.get().get(cohortKey(semesterId, specialtyId, course)) ?? new Map<Uuid, StoredCoefficient>();
  const previous = previousSemester(semesterId, specialtyId, course);
  const before = previous ? coefficients.get().get(cohortKey(previous.id, specialtyId, course)) : undefined;
  const inGradebooks = timetableDisciplines(specialtyId, course);
  const ids = new Set([...inGradebooks, ...own.keys()]);
  const rows = [...ids]
    .map((id): RatingCoefficientRow => {
      const stored = own.get(id);
      return {
        discipline: ref(id),
        coefficient: stored?.coefficient ?? DEFAULT_COEFFICIENT,
        stored: stored !== undefined,
        version: stored?.version ?? null,
        previousCoefficient: before?.get(id)?.coefficient ?? null,
        inGradebooks: inGradebooks.has(id),
        updatedAt: stored?.updatedAt ?? null,
        updatedBy: stored?.updatedBy ?? null,
      };
    })
    .sort((a, b) => a.discipline.name.localeCompare(b.discipline.name, 'uk'));
  return {
    semester: { id: semester.id, name: semester.name },
    specialty: { id: specialty.id, code: specialty.code ?? '', letters: specialty.letters, name: specialty.name },
    course,
    groups: GROUPS.filter((g) => g.specialty?.id === specialtyId && g.course === course).map((g) => ({ id: g.id, code: g.code, course: g.course })),
    previous: previous ? { id: previous.id, name: previous.name } : null,
    defaultCoefficient: DEFAULT_COEFFICIENT,
    rows,
  };
}

/** The three query parameters, or a ready 400/404 response. */
function readFilter(url: URL): { semesterId: Uuid; specialtyId: Uuid; course: number } | Response {
  const semesterId = requiredParam(url, 'semesterId');
  const specialtyId = requiredParam(url, 'specialtyId');
  const course = Number(requiredParam(url, 'course'));
  if (!Number.isInteger(course) || course < MIN_COURSE || course > MAX_COURSE) {
    const message = `Курс — від ${MIN_COURSE} до ${MAX_COURSE}.`;
    return badRequest(message, [{ field: 'course', message }]);
  }
  if (!SEMESTERS.some((s) => s.id === semesterId)) return notFound('Семестр не знайдено.');
  if (!SPECIALTIES.some((s) => s.id === specialtyId)) return notFound('Спеціальність не знайдено.');
  return { semesterId, specialtyId, course };
}

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const decimals = (value: number) => (String(value).split('.')[1] ?? '').length;

function coefficientErrors(body: Partial<RatingCoefficientsUpdate> | null, known: ReadonlySet<Uuid>): FieldErrorDto[] {
  if (!body || !Array.isArray(body.rows)) return [{ field: 'rows', message: 'Не має бути порожнім.' }];
  const errors: FieldErrorDto[] = [];
  const seen = new Set<Uuid>();
  body.rows.forEach((row, i) => {
    if (!row || typeof row.disciplineId !== 'string') {
      errors.push({ field: `rows[${i}].disciplineId`, message: 'Не має бути порожнім.' });
      return;
    }
    if (seen.has(row.disciplineId)) errors.push({ field: `rows[${i}].disciplineId`, message: 'Дисципліну вказано двічі.' });
    seen.add(row.disciplineId);
    const value = row.coefficient;
    if (value !== null && (!isNumber(value) || value <= 0 || value > COEFFICIENT_MAX || decimals(value) > COEFFICIENT_SCALE)) {
      errors.push({ field: `rows[${i}].coefficient`, message: 'Коефіцієнт — число більше 0 і не більше 10, до трьох знаків після коми.' });
    }
    if (!known.has(row.disciplineId) && !DISCIPLINE_BY_ID.has(row.disciplineId)) {
      errors.push({ field: `rows[${i}].disciplineId`, message: 'Дисципліну не знайдено.' });
    }
  });
  return errors;
}

export const handlers = [
  http.get(apiPath('/admin/rating/scheme'), () => HttpResponse.json(scheme.get())),

  http.put(apiPath('/admin/rating/scheme'), async ({ request }) => {
    const body = await readJson<Partial<RatingSchemeUpdate> | null>(request);
    if (!body || typeof body !== 'object' || !body.scheme || !isNumber(body.version)) {
      return badRequest('Перевірте формулу рейтингу.', [
        ...(!body?.scheme ? [{ field: 'scheme', message: 'Не має бути порожнім.' }] : []),
        ...(!isNumber(body?.version) ? [{ field: 'version', message: 'Не має бути порожнім.' }] : []),
      ]);
    }
    const update = body as RatingSchemeUpdate;
    const problems = schemeProblems(update.scheme);
    if (problems.length > 0) {
      return badRequest(
        'Перевірте формулу рейтингу.',
        problems.map((p) => ({ field: `${SCHEME_FIELD_PREFIX}${p.field}`, message: p.message })),
      );
    }
    const current = scheme.get();
    if (update.version !== current.version) {
      return problem({
        status: 409,
        slug: 'stale-data',
        title: 'Дані змінилися',
        code: RATING_SCHEME_CHANGED,
        detail: 'Формулу рейтингу щойно змінив інший адміністратор. Оновіть сторінку та повторіть дію.',
      });
    }
    const saved: RatingSchemeDto = {
      ...current,
      scheme: update.scheme,
      version: current.version + 1,
      updatedAt: new Date().toISOString(),
      updatedBy: ADMIN_NAME,
    };
    scheme.set(saved);
    return HttpResponse.json(saved);
  }),

  http.get(apiPath('/admin/rating/coefficients'), ({ request }) => {
    const filter = readFilter(new URL(request.url));
    if (filter instanceof Response) return filter;
    return HttpResponse.json(coefficientsDto(filter.semesterId, filter.specialtyId, filter.course));
  }),

  http.put(apiPath('/admin/rating/coefficients'), async ({ request }) => {
    const filter = readFilter(new URL(request.url));
    if (filter instanceof Response) return filter;
    const body = await readJson<Partial<RatingCoefficientsUpdate> | null>(request);
    const key = cohortKey(filter.semesterId, filter.specialtyId, filter.course);
    const stored = coefficients.get().get(key) ?? new Map<Uuid, StoredCoefficient>();
    const errors = coefficientErrors(body, timetableDisciplines(filter.specialtyId, filter.course));
    if (errors.length > 0) return badRequest('Перевірте коефіцієнти.', errors);
    const rows = (body as RatingCoefficientsUpdate).rows;
    const stale = rows.find((row) => (stored.get(row.disciplineId)?.version ?? null) !== row.version);
    if (stale) {
      return problem({
        status: 409,
        slug: 'stale-data',
        title: 'Дані змінилися',
        code: RATING_COEFFICIENT_CHANGED,
        detail: 'Коефіцієнт дисципліни щойно змінив інший адміністратор. Оновіть сторінку та повторіть дію.',
        extensions: { disciplineId: stale.disciplineId },
      });
    }
    const now = new Date().toISOString();
    coefficients.update((store) => {
      const next = new Map(store);
      const own = new Map(next.get(key) ?? []);
      for (const row of rows) {
        const current = own.get(row.disciplineId);
        if (row.coefficient === null) own.delete(row.disciplineId);
        else if (!current) own.set(row.disciplineId, { coefficient: row.coefficient, version: 0, updatedAt: now, updatedBy: ADMIN_NAME });
        else if (current.coefficient !== row.coefficient) {
          own.set(row.disciplineId, { coefficient: row.coefficient, version: current.version + 1, updatedAt: now, updatedBy: ADMIN_NAME });
        }
      }
      next.set(key, own);
      return next;
    });
    return HttpResponse.json(coefficientsDto(filter.semesterId, filter.specialtyId, filter.course));
  }),
];
