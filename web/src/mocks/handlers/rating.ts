/**
 * Mock of the rating configuration (core `rating`, lane 1-7a): `GET/PUT /api/admin/rating/scheme` and
 * `GET/PUT /api/admin/rating/coefficients?semesterId&specialtyId&course`. Validation, optimistic locking and the
 * invariant errors follow the contract in `src/api/rating.ts`; the invariants are the same function the page uses
 * (`schemeProblems`), so the mock and the live check cannot drift apart.
 *
 * Disciplines of a specialty and course are the ones its groups have in the published timetable. The demo values
 * (0,6 / 0,4 for the 4th course of КІ) are synthetic.
 */
import { http, HttpResponse } from 'msw';
import type {
  CoefficientSource,
  CreditPolicy,
  LimitRounding,
  RatingCoefficientRowDto,
  RatingCoefficientsDto,
  RatingCoefficientsUpdate,
  RatingSchemeDto,
  RatingSchemeUpdate,
  TieBreakKey,
} from '@/api/rating';
import type { FieldErrorDto, Uuid } from '@/api/types';
import { schemeProblems } from '@/components/rating/calculator';
import { COEFFICIENT_MAX, COEFFICIENT_MIN, RATING_SCHEME_INVALID } from '@/components/rating/constants';
import { GROUPS, SEMESTERS, SPECIALTIES, TEMPLATE_LESSONS } from '../fixtures';
import { apiPath, badRequest, notFound, problem, readJson, requiredParam } from '../kit';
import { createMockStore } from '../store';

const CREDIT_POLICIES: readonly CreditPolicy[] = ['EXCLUDE', 'AS_MAX'];
const ROUNDINGS: readonly LimitRounding[] = ['FLOOR', 'HALF_UP', 'CEILING'];
const TIE_BREAKS: readonly TieBreakKey[] = ['ACADEMIC', 'EXTRA_OVERFLOW', 'FEWER_LOW_GRADES'];

/** College defaults (DEC-13 and the vision): 90 + 10 = 100, «на» = 0, «зар» left out, 40 % / 10 % FLOOR. */
const defaultScheme = (): RatingSchemeDto => ({
  version: 0,
  scaleMax: 5,
  academicMax: 90,
  extraCap: 10,
  totalCap: 100,
  notAttestedAsZero: true,
  creditPolicy: 'EXCLUDE',
  admission: { excludeNotAttested: true, excludeFailing: true },
  limits: { scholarshipPercent: 40, specialPercent: 10, rounding: 'FLOOR' },
  tieBreak: ['ACADEMIC', 'EXTRA_OVERFLOW', 'FEWER_LOW_GRADES'],
  updatedAt: null,
  updatedBy: null,
});

const scheme = createMockStore<RatingSchemeDto>(defaultScheme);

interface StoredCoefficient {
  coefficient: number;
  version: number;
}

const coefficientKey = (semesterId: Uuid, specialtyId: Uuid, course: number) => `${semesterId}|${specialtyId}|${course}`;

const ACTIVE = SEMESTERS.find((s) => s.active) ?? SEMESTERS[0]!;
const KI = SPECIALTIES.find((s) => s.letters === 'КІ');

/** Disciplines of a specialty and course: what its groups have in the published timetable, by name. */
function disciplinesOf(specialtyId: Uuid, course: number): Array<{ id: Uuid; name: string }> {
  const groups = new Set(GROUPS.filter((g) => g.specialty?.id === specialtyId && g.course === course).map((g) => g.id));
  const found = new Map<Uuid, string>();
  for (const lesson of TEMPLATE_LESSONS) {
    if (groups.has(lesson.group.id)) found.set(lesson.discipline.id, lesson.discipline.name);
  }
  return [...found].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'uk'));
}

// ДЕМО: синтетичні коефіцієнти 0,6 / 0,4 для 4 курсу КІ в активному семестрі (частина дисциплін ще типова)
const seedCoefficients = (): Map<string, Map<Uuid, StoredCoefficient>> => {
  const store = new Map<string, Map<Uuid, StoredCoefficient>>();
  if (!KI) return store;
  const rows = new Map<Uuid, StoredCoefficient>();
  disciplinesOf(KI.id, 4)
    .slice(0, 4)
    .forEach((discipline, index) => rows.set(discipline.id, { coefficient: index % 2 === 0 ? 0.6 : 0.4, version: 0 }));
  store.set(coefficientKey(ACTIVE.id, KI.id, 4), rows);
  return store;
};

const coefficients = createMockStore(seedCoefficients);

/** The semester before this one in the calendar (by start date), whose values carry over. */
function previousSemesterId(semesterId: Uuid): Uuid | null {
  const ordered = [...SEMESTERS].sort((a, b) => a.startsOn.localeCompare(b.startsOn));
  const index = ordered.findIndex((s) => s.id === semesterId);
  return index > 0 ? ordered[index - 1]!.id : null;
}

function coefficientsDto(semesterId: Uuid, specialtyId: Uuid, course: number): RatingCoefficientsDto {
  const store = coefficients.get();
  const own = store.get(coefficientKey(semesterId, specialtyId, course));
  const previousId = previousSemesterId(semesterId);
  const previous = previousId ? store.get(coefficientKey(previousId, specialtyId, course)) : undefined;
  const rows = disciplinesOf(specialtyId, course).map((discipline): RatingCoefficientRowDto => {
    const stored = own?.get(discipline.id);
    const carried = previous?.get(discipline.id);
    const source: CoefficientSource = stored ? 'SET' : carried ? 'PREVIOUS' : 'DEFAULT';
    return {
      disciplineId: discipline.id,
      disciplineName: discipline.name,
      coefficient: stored?.coefficient ?? carried?.coefficient ?? 1,
      version: stored?.version ?? null,
      source,
    };
  });
  return { semesterId, specialtyId, course, rows };
}

/** The three query parameters, or a ready 400/404 response. */
function readFilter(url: URL): { semesterId: Uuid; specialtyId: Uuid; course: number } | Response {
  const semesterId = requiredParam(url, 'semesterId');
  const specialtyId = requiredParam(url, 'specialtyId');
  const course = Number(requiredParam(url, 'course'));
  if (!Number.isInteger(course) || course < 1 || course > 4) {
    return badRequest('Курс — від 1 до 4.', [{ field: 'course', message: 'Курс — від 1 до 4.' }]);
  }
  if (!SEMESTERS.some((s) => s.id === semesterId)) return notFound('Семестр не знайдено.');
  if (!SPECIALTIES.some((s) => s.id === specialtyId)) return notFound('Спеціальність не знайдено.');
  return { semesterId, specialtyId, course };
}

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** Shape errors of a scheme body (types and enums); the invariants come after, from `schemeProblems`. */
function shapeErrors(body: Partial<RatingSchemeUpdate> | null): FieldErrorDto[] {
  const errors: FieldErrorDto[] = [];
  if (!body || typeof body !== 'object') return [{ field: 'body', message: 'Надішліть формулу рейтингу.' }];
  if (!isNumber(body.version) || body.version < 0) errors.push({ field: 'version', message: 'Вкажіть версію формули.' });
  for (const field of ['academicMax', 'extraCap', 'totalCap'] as const) {
    if (!isNumber(body[field])) errors.push({ field, message: 'Вкажіть число.' });
  }
  if (typeof body.notAttestedAsZero !== 'boolean') errors.push({ field: 'notAttestedAsZero', message: 'Вкажіть, як рахувати «на».' });
  if (!body.creditPolicy || !CREDIT_POLICIES.includes(body.creditPolicy)) errors.push({ field: 'creditPolicy', message: 'Вкажіть, як рахувати «зар».' });
  if (!body.admission || typeof body.admission.excludeNotAttested !== 'boolean' || typeof body.admission.excludeFailing !== 'boolean') {
    errors.push({ field: 'admission', message: 'Вкажіть правила допуску.' });
  }
  if (!body.limits || !isNumber(body.limits.scholarshipPercent) || !isNumber(body.limits.specialPercent) || !ROUNDINGS.includes(body.limits.rounding)) {
    errors.push({ field: 'limits', message: 'Вкажіть ліміти й округлення.' });
  }
  if (!Array.isArray(body.tieBreak) || body.tieBreak.some((key) => !TIE_BREAKS.includes(key))) {
    errors.push({ field: 'tieBreak', message: 'Невідоме правило порядку.' });
  }
  return errors;
}

function coefficientErrors(body: Partial<RatingCoefficientsUpdate> | null, known: ReadonlySet<Uuid>): FieldErrorDto[] {
  if (!body || !Array.isArray(body.rows) || body.rows.length === 0) return [{ field: 'rows', message: 'Немає змінених коефіцієнтів.' }];
  const errors: FieldErrorDto[] = [];
  const seen = new Set<Uuid>();
  body.rows.forEach((row, index) => {
    if (!row || typeof row.disciplineId !== 'string' || !known.has(row.disciplineId)) {
      errors.push({ field: `rows[${index}].disciplineId`, message: 'Цієї дисципліни немає в навантаженні курсу.' });
    } else if (seen.has(row.disciplineId)) {
      errors.push({ field: `rows[${index}].disciplineId`, message: 'Дисципліну вказано двічі.' });
    } else {
      seen.add(row.disciplineId);
    }
    const value = row?.coefficient;
    if (!isNumber(value) || value < COEFFICIENT_MIN || value > COEFFICIENT_MAX) {
      errors.push({ field: `rows[${index}].coefficient`, message: 'Коефіцієнт — від 0,01 до 10.' });
    } else if (Math.abs(value * 100 - Math.round(value * 100)) > 1e-9) {
      errors.push({ field: `rows[${index}].coefficient`, message: 'Не більше двох знаків після коми.' });
    }
    if (row?.version !== null && (!isNumber(row?.version) || row.version < 0)) {
      errors.push({ field: `rows[${index}].version`, message: 'Вкажіть версію рядка.' });
    }
  });
  return errors;
}

export const handlers = [
  http.get(apiPath('/admin/rating/scheme'), () => HttpResponse.json(scheme.get())),

  http.put(apiPath('/admin/rating/scheme'), async ({ request }) => {
    const body = await readJson<Partial<RatingSchemeUpdate> | null>(request);
    const shape = shapeErrors(body);
    if (shape.length > 0) return badRequest('Перевірте формулу рейтингу.', shape);
    const update = body as RatingSchemeUpdate;
    const invariants = schemeProblems(update);
    if (invariants.length > 0) {
      return problem({ status: 400, code: RATING_SCHEME_INVALID, detail: invariants[0]!.message, errors: invariants });
    }
    const current = scheme.get();
    if (update.version !== current.version) {
      return problem({ status: 409, slug: 'stale-data', detail: 'Формулу рейтингу вже змінив хтось інший. Оновіть сторінку й повторіть.' });
    }
    const saved: RatingSchemeDto = {
      ...update,
      scaleMax: current.scaleMax,
      version: current.version + 1,
      updatedAt: new Date().toISOString(),
      updatedBy: 'Адміністратор',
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
    const current = coefficientsDto(filter.semesterId, filter.specialtyId, filter.course);
    const errors = coefficientErrors(body, new Set(current.rows.map((row) => row.disciplineId)));
    if (errors.length > 0) return badRequest('Перевірте коефіцієнти.', errors);
    const rows = (body as RatingCoefficientsUpdate).rows;
    const stale = rows.filter((row) => current.rows.find((r) => r.disciplineId === row.disciplineId)?.version !== row.version);
    if (stale.length > 0) {
      return problem({
        status: 409,
        slug: 'stale-data',
        detail: 'Частину коефіцієнтів уже змінив хтось інший. Оновіть список і повторіть.',
        extensions: { disciplineIds: stale.map((row) => row.disciplineId) },
      });
    }
    const key = coefficientKey(filter.semesterId, filter.specialtyId, filter.course);
    coefficients.update((store) => {
      const next = new Map(store);
      const own = new Map(next.get(key) ?? []);
      for (const row of rows) own.set(row.disciplineId, { coefficient: row.coefficient, version: (row.version ?? -1) + 1 });
      next.set(key, own);
      return next;
    });
    return HttpResponse.json(coefficientsDto(filter.semesterId, filter.specialtyId, filter.course));
  }),
];
