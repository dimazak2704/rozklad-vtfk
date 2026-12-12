import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { isApiError, type ApiError } from '@/api/errors';
import type { RatingCoefficientsDto, RatingSchemeDto } from '@/api/rating';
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

const FIRST = SEMESTERS.find((s) => s.active)!;
const SECOND = SEMESTERS.find((s) => !s.active)!;
const KI = SPECIALTIES.find((s) => s.letters === 'КІ')!;
const query = (semesterId = FIRST.id, course = 4) => ({ semesterId, specialtyId: KI.id, course });

describe('rating scheme mock', () => {
  it('serves the college defaults with the conversion table and saves a valid formula with a new version', async () => {
    const dto = await api.get<RatingSchemeDto>('/admin/rating/scheme');
    expect(dto).toMatchObject({ version: 0, fivePointMax: 5, updatedBy: null });
    expect(dto.scheme).toMatchObject({ academicMax: 90, extraCap: 10, totalCap: 100, notCertified: 'ZERO', credit: 'EXCLUDE' });
    expect(dto.conversion.twelve[0]).toEqual({ from: 1, to: 3, value: 2 });

    const saved = await api.put<RatingSchemeDto>('/admin/rating/scheme', {
      scheme: { ...dto.scheme, extraCap: 8, credit: 'AS_MAX' },
      version: dto.version,
    });
    expect(saved).toMatchObject({ version: 1, updatedBy: 'admin' });
    expect(saved.scheme).toMatchObject({ extraCap: 8, credit: 'AS_MAX' });
    expect((await api.get<RatingSchemeDto>('/admin/rating/scheme')).version).toBe(1);
  });

  it('answers 400 with field errors under scheme. for a broken invariant', async () => {
    const dto = await api.get<RatingSchemeDto>('/admin/rating/scheme');
    const error = await failure(api.put('/admin/rating/scheme', { scheme: { ...dto.scheme, academicMax: 80, extraCap: 20 }, version: 0 }));
    expect(error.status).toBe(400);
    expect(error.fieldErrors()['scheme.academicMax']).toContain('щонайменше 90%');
  });

  it('answers 400 for a missing body and 409 RATING_SCHEME_CHANGED for a stale version', async () => {
    expect((await failure(api.put('/admin/rating/scheme', {}))).fieldErrors()).toHaveProperty('scheme');
    const dto = await api.get<RatingSchemeDto>('/admin/rating/scheme');
    await api.put('/admin/rating/scheme', { scheme: dto.scheme, version: 0 });
    const stale = await failure(api.put('/admin/rating/scheme', { scheme: dto.scheme, version: 0 }));
    expect(stale.isStaleData).toBe(true);
    expect(stale.code).toBe('RATING_SCHEME_CHANGED');
  });
});

describe('rating coefficients mock', () => {
  it('lists the cohort by name with stored and default rows', async () => {
    const dto = await api.get<RatingCoefficientsDto>('/admin/rating/coefficients', query());
    expect(dto).toMatchObject({ course: 4, previous: null, defaultCoefficient: 1 });
    expect(dto.specialty.letters).toBe('КІ');
    expect(dto.groups.length).toBeGreaterThan(0);
    const names = dto.rows.map((row) => row.discipline.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, 'uk')));
    expect(dto.rows.filter((row) => row.stored).map((row) => row.coefficient)).toEqual([0.6, 0.4, 0.6, 0.4]);
    expect(dto.rows.find((row) => !row.stored)).toMatchObject({ coefficient: 1, version: null });
  });

  it('shows the previous semester values in the next one', async () => {
    const dto = await api.get<RatingCoefficientsDto>('/admin/rating/coefficients', query(SECOND.id));
    expect(dto.previous).toEqual({ id: FIRST.id, name: FIRST.name });
    expect(dto.rows.every((row) => !row.stored)).toBe(true);
    expect(dto.rows.filter((row) => row.previousCoefficient !== null)).toHaveLength(4);
  });

  it('creates, changes and removes rows with versions', async () => {
    const before = await api.get<RatingCoefficientsDto>('/admin/rating/coefficients', query());
    const stored = before.rows.find((row) => row.stored)!;
    const fresh = before.rows.find((row) => !row.stored)!;
    const saved = await api.put<RatingCoefficientsDto>(
      '/admin/rating/coefficients',
      { rows: [{ disciplineId: stored.discipline.id, coefficient: 0.75, version: stored.version }, { disciplineId: fresh.discipline.id, coefficient: 1.5, version: null }] },
      { query: query() },
    );
    expect(saved.rows.find((r) => r.discipline.id === stored.discipline.id)).toMatchObject({ coefficient: 0.75, version: 1, stored: true });
    expect(saved.rows.find((r) => r.discipline.id === fresh.discipline.id)).toMatchObject({ coefficient: 1.5, version: 0, stored: true });

    const removed = await api.put<RatingCoefficientsDto>(
      '/admin/rating/coefficients',
      { rows: [{ disciplineId: fresh.discipline.id, coefficient: null, version: 0 }] },
      { query: query() },
    );
    expect(removed.rows.find((r) => r.discipline.id === fresh.discipline.id)).toMatchObject({ coefficient: 1, stored: false, version: null });
  });

  it('answers 409 RATING_COEFFICIENT_CHANGED for a stale row and writes nothing', async () => {
    const before = await api.get<RatingCoefficientsDto>('/admin/rating/coefficients', query());
    const [a, b] = before.rows.filter((row) => row.stored);
    const error = await failure(
      api.put('/admin/rating/coefficients', { rows: [{ disciplineId: a!.discipline.id, coefficient: 2, version: a!.version }, { disciplineId: b!.discipline.id, coefficient: 2, version: 7 }] }, { query: query() }),
    );
    expect(error.isStaleData).toBe(true);
    expect(error.code).toBe('RATING_COEFFICIENT_CHANGED');
    const after = await api.get<RatingCoefficientsDto>('/admin/rating/coefficients', query());
    expect(after.rows.find((r) => r.discipline.id === a!.discipline.id)?.coefficient).toBe(0.6);
  });

  it('answers 400 for bad values, a repeated discipline and a bad course, 404 for an unknown semester', async () => {
    const before = await api.get<RatingCoefficientsDto>('/admin/rating/coefficients', query());
    const id = before.rows[0]!.discipline.id;
    const bad = await failure(
      api.put('/admin/rating/coefficients', { rows: [{ disciplineId: id, coefficient: 0, version: null }, { disciplineId: id, coefficient: 1.2345, version: null }] }, { query: query() }),
    );
    expect(Object.keys(bad.fieldErrors()).sort()).toEqual(['rows[0].coefficient', 'rows[1].coefficient', 'rows[1].disciplineId']);
    expect((await failure(api.get('/admin/rating/coefficients', query(FIRST.id, 7)))).fieldErrors()).toHaveProperty('course');
    expect((await failure(api.get('/admin/rating/coefficients', { ...query(), semesterId: '00000000-0000-4000-8000-00000000dead' }))).status).toBe(404);
  });
});
