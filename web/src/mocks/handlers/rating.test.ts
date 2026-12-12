import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { isApiError, type ApiError } from '@/api/errors';
import type { RatingCoefficientsDto, RatingSchemeDto, RatingSchemeUpdate } from '@/api/rating';
import { SEMESTERS, SPECIALTIES } from '../fixtures';

async function failure(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (error) {
    if (isApiError(error)) return error;
    throw error;
  }
  throw new Error('expected an error');
}

const toUpdate = ({ scaleMax: _scale, updatedAt: _at, updatedBy: _by, ...rest }: RatingSchemeDto): RatingSchemeUpdate => rest;

const ACTIVE = SEMESTERS.find((s) => s.active)!;
const NEXT = SEMESTERS.find((s) => !s.active)!;
const KI = SPECIALTIES.find((s) => s.letters === 'КІ')!;
const query = (semesterId = ACTIVE.id, course = 4) => ({ semesterId, specialtyId: KI.id, course });

describe('rating scheme mock', () => {
  it('serves the college defaults and saves a valid formula with a new version', async () => {
    const scheme = await api.get<RatingSchemeDto>('/admin/rating/scheme');
    expect(scheme).toMatchObject({ version: 0, scaleMax: 5, academicMax: 90, extraCap: 10, totalCap: 100, creditPolicy: 'EXCLUDE' });
    expect(scheme.limits).toEqual({ scholarshipPercent: 40, specialPercent: 10, rounding: 'FLOOR' });

    const saved = await api.put<RatingSchemeDto>('/admin/rating/scheme', { ...toUpdate(scheme), extraCap: 8, creditPolicy: 'AS_MAX' });
    expect(saved).toMatchObject({ version: 1, extraCap: 8, creditPolicy: 'AS_MAX', scaleMax: 5 });
    expect(saved.updatedAt).not.toBeNull();
  });

  it('answers 400 RATING_SCHEME_INVALID for a broken invariant', async () => {
    const scheme = await api.get<RatingSchemeDto>('/admin/rating/scheme');
    const error = await failure(api.put('/admin/rating/scheme', { ...toUpdate(scheme), academicMax: 80, extraCap: 20 }));
    expect(error.status).toBe(400);
    expect(error.code).toBe('RATING_SCHEME_INVALID');
    expect(error.fieldErrors()).toHaveProperty('academicMax');
    expect((await api.get<RatingSchemeDto>('/admin/rating/scheme')).version).toBe(0);
  });

  it('answers 400 for a malformed body and 409 for a stale version', async () => {
    const scheme = await api.get<RatingSchemeDto>('/admin/rating/scheme');
    const malformed = await failure(api.put('/admin/rating/scheme', { ...toUpdate(scheme), creditPolicy: 'MAYBE', tieBreak: ['NAME'] }));
    expect(malformed.status).toBe(400);
    expect(Object.keys(malformed.fieldErrors()).sort()).toEqual(['creditPolicy', 'tieBreak']);

    await api.put('/admin/rating/scheme', toUpdate(scheme));
    const stale = await failure(api.put('/admin/rating/scheme', toUpdate(scheme)));
    expect(stale.status).toBe(409);
    expect(stale.isStaleData).toBe(true);
  });
});

describe('rating coefficients mock', () => {
  it('lists the disciplines of the course with demo, default and carried-over values', async () => {
    const list = await api.get<RatingCoefficientsDto>('/admin/rating/coefficients', query());
    expect(list.rows.length).toBeGreaterThan(4);
    expect(list.rows.slice(0, 4).map((r) => [r.coefficient, r.source, r.version])).toEqual([
      [0.6, 'SET', 0],
      [0.4, 'SET', 0],
      [0.6, 'SET', 0],
      [0.4, 'SET', 0],
    ]);
    expect(list.rows[4]).toMatchObject({ coefficient: 1, source: 'DEFAULT', version: null });

    const next = await api.get<RatingCoefficientsDto>('/admin/rating/coefficients', query(NEXT.id));
    expect(next.rows[0]).toMatchObject({ coefficient: 0.6, source: 'PREVIOUS', version: null });
  });

  it('saves changed rows with their versions and refuses a stale one with its discipline', async () => {
    const list = await api.get<RatingCoefficientsDto>('/admin/rating/coefficients', query());
    const [first, , , , fifth] = list.rows;
    const saved = await api.put<RatingCoefficientsDto>(
      '/admin/rating/coefficients',
      {
        rows: [
          { disciplineId: first!.disciplineId, coefficient: 0.5, version: 0 },
          { disciplineId: fifth!.disciplineId, coefficient: 1.25, version: null },
        ],
      },
      { query: query() },
    );
    expect(saved.rows[0]).toMatchObject({ coefficient: 0.5, version: 1, source: 'SET' });
    expect(saved.rows[4]).toMatchObject({ coefficient: 1.25, version: 0, source: 'SET' });

    const stale = await failure(
      api.put('/admin/rating/coefficients', { rows: [{ disciplineId: first!.disciplineId, coefficient: 0.7, version: 0 }] }, { query: query() }),
    );
    expect(stale.status).toBe(409);
    expect(stale.isStaleData).toBe(true);
    // all or nothing: the stale write changed nothing
    expect((await api.get<RatingCoefficientsDto>('/admin/rating/coefficients', query())).rows[0]!.coefficient).toBe(0.5);
  });

  it('validates rows and the query', async () => {
    const list = await api.get<RatingCoefficientsDto>('/admin/rating/coefficients', query());
    const id = list.rows[5]!.disciplineId;
    const bad = await failure(
      api.put(
        '/admin/rating/coefficients',
        {
          rows: [
            { disciplineId: id, coefficient: 0.333, version: null },
            { disciplineId: id, coefficient: 0, version: null },
            { disciplineId: 'not-here', coefficient: 1, version: null },
          ],
        },
        { query: query() },
      ),
    );
    expect(bad.status).toBe(400);
    expect(bad.fieldErrors()).toEqual({
      'rows[0].coefficient': 'Не більше двох знаків після коми.',
      'rows[1].coefficient': 'Коефіцієнт — від 0,01 до 10.',
      'rows[1].disciplineId': 'Дисципліну вказано двічі.',
      'rows[2].disciplineId': 'Цієї дисципліни немає в навантаженні курсу.',
    });
    expect((await failure(api.put('/admin/rating/coefficients', { rows: [] }, { query: query() }))).status).toBe(400);
    expect((await failure(api.get('/admin/rating/coefficients', { ...query(), course: 7 }))).status).toBe(400);
    expect((await failure(api.get('/admin/rating/coefficients', { ...query(), semesterId: 'missing' }))).status).toBe(404);
    expect((await failure(api.get('/admin/rating/coefficients', { semesterId: ACTIVE.id, course: 4 }))).status).toBe(400);
  });
});
