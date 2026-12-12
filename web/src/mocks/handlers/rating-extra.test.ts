import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import type { ApiError } from '@/api/errors';
import {
  claimForm,
  claimIfMatch,
  type ClaimDto,
  type ClaimQueueDto,
  type ExtraTypesDto,
  type ForecastDto,
  type MyClaimsDto,
  type SimulationDto,
  type StudentExtraTypesDto,
} from '@/api/rating';
import { todayInKyiv } from '@/lib/date';
import { setMockStandTime } from './meta';

/**
 * jsdom replaces File and FormData with its own, which Node's fetch cannot serialise (the body does not match
 * Content-Length): put the native ones back, as roster-import.test.ts does.
 */
beforeEach(async () => {
  setMockStandTime('2026-11-19T08:00:00Z');
  const nodeBuffer = 'node:buffer';
  const { File: NodeFile } = (await import(/* @vite-ignore */ nodeBuffer)) as { File: typeof File };
  const native = await new Request('http://localhost/', { method: 'POST', body: new URLSearchParams('a=1') }).formData();
  vi.stubGlobal('File', NodeFile);
  vi.stubGlobal('FormData', native.constructor);
});
afterEach(() => vi.unstubAllGlobals());

const failure = (promise: Promise<unknown>) => promise.then(() => null, (e: unknown) => e as ApiError);
const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC'), (c) => c.charCodeAt(0));
const png = (name = 'dyplom.png') => new File([PNG], name, { type: 'image/png' });

async function catalogue() {
  return api.get<ExtraTypesDto>('/admin/rating/extra-types');
}

describe('extra-points catalogue (mock of 3-2a)', () => {
  it('saves with the version, deactivates dropped types and rejects a stale version', async () => {
    const before = await catalogue();
    const [first, ...rest] = before.types;
    const saved = await api.put<ExtraTypesDto>('/admin/rating/extra-types', {
      version: before.version,
      claimWindowDays: 30,
      types: [...rest.map((t) => ({ id: t.id, name: t.name, points: t.points })), { name: 'Хакатон', points: 2.5 }],
    });
    expect(saved.version).toBe(before.version + 1);
    expect(saved.claimWindowDays).toBe(30);
    expect(saved.types.find((t) => t.id === first!.id)).toMatchObject({ active: false });
    expect(saved.types.find((t) => t.name === 'Хакатон')).toMatchObject({ active: true, evidenceRequired: true, points: 2.5 });

    const stale = await failure(api.put('/admin/rating/extra-types', { version: before.version, claimWindowDays: 1, types: [] }));
    expect(stale).toMatchObject({ status: 409, code: 'RATING_EXTRA_TYPES_CHANGED' });
  });

  it('names the row of every invalid field', async () => {
    const { version } = await catalogue();
    const error = await failure(
      api.put('/admin/rating/extra-types', {
        version,
        claimWindowDays: 181,
        types: [
          { name: 'Олімпіада', points: 5 },
          { name: 'олімпіада', points: 0 },
          { name: ' ', points: 1.234 },
        ],
      }),
    );
    expect(error?.status).toBe(400);
    expect(error?.errors.map((e) => e.field).sort()).toEqual(['claimWindowDays', 'types[1].name', 'types[1].points', 'types[2].name', 'types[2].points']);
  });

  it('shows students only active types in order', async () => {
    const { types } = await api.get<StudentExtraTypesDto>('/student/me/rating/extra-types');
    expect(types.every((t) => t.active)).toBe(true);
    expect(types.map((t) => t.position)).toEqual([...types.map((t) => t.position)].sort((a, b) => a - b));
  });
});

describe('forecast and what-if (mock of 3-2a)', () => {
  it('raises the score when a grade goes up and offers the shortest path', async () => {
    const forecast = await api.get<ForecastDto>('/student/me/rating');
    expect(forecast.label).toBe('прогноз');
    const low = forecast.disciplines.find((d) => d.kind === 'GRADE' && d.grade !== null && d.grade < 5)!;
    const result = await api.post<SimulationDto>('/student/me/rating/simulate', {
      grades: [{ gradebookId: low.gradebookId, grade: 5 }],
      target: 95,
    });
    expect(result.forecast.score.total).toBeGreaterThan(forecast.score.total);
    expect(result.forecast.disciplines.find((d) => d.gradebookId === low.gradebookId)).toMatchObject({ source: 'SIMULATED', grade: 5 });
    expect(result.path).not.toBeNull();
    // the path never lowers a grade and lists a discipline once
    const ids = result.path!.steps.map((s) => s.gradebookId);
    expect(new Set(ids).size).toBe(ids.length);
    expect(result.path!.steps.every((s) => s.toGrade > s.fromGrade)).toBe(true);
  });

  it('validates the body and refuses another semester', async () => {
    const bad = await failure(api.post('/student/me/rating/simulate', { grades: [{ gradebookId: 'nope', grade: 5 }], target: 101 }));
    expect(bad?.status).toBe(400);
    expect(bad?.errors.map((e) => e.field)).toEqual(['grades[0].gradebookId', 'target']);
    expect((await failure(api.get('/student/me/rating', { semesterId: crypto.randomUUID() })))?.status).toBe(404);
  });

  it('limits simulations to 60 a minute', async () => {
    for (let i = 0; i < 60; i++) await api.post('/student/me/rating/simulate', { grades: [] });
    expect(await failure(api.post('/student/me/rating/simulate', { grades: [] }))).toMatchObject({ status: 429, code: 'RATING_SIMULATION_LIMIT' });
  });
});

describe('claims (mock of 3-2a)', () => {
  const typeOf = async (evidenceRequired: boolean) =>
    (await api.get<StudentExtraTypesDto>('/student/me/rating/extra-types')).types.find((t) => t.evidenceRequired === evidenceRequired)!;

  it('accepts a claim with a photo and shows it to the curator', async () => {
    const type = await typeOf(true);
    const created = await api.upload<ClaimDto>(
      '/student/me/rating/claims',
      claimForm({ typeId: type.id, title: 'Хакатон коледжу (демо)', achievedOn: todayInKyiv(), evidence: png() }),
    );
    expect(created).toMatchObject({ status: 'SUBMITTED', points: type.points, student: null, evidence: { contentType: 'image/png' } });
    expect((await api.get<MyClaimsDto>('/student/me/rating/claims')).items[0]!.id).toBe(created.id);
    const queue = await api.get<ClaimQueueDto>('/me/curator/claims', { status: 'SUBMITTED' });
    expect(queue.items.find((c) => c.id === created.id)?.student).not.toBeNull();
    expect(queue.pending).toBe(queue.items.length);
  });

  it('requires evidence where the type says so and checks the bytes, the size and the date', async () => {
    const type = await typeOf(true);
    const base = { typeId: type.id, title: 'Олімпіада', achievedOn: todayInKyiv() };
    const missing = await failure(api.upload('/student/me/rating/claims', claimForm({ ...base, evidence: null })));
    expect(missing?.errors.map((e) => e.field)).toEqual(['evidence']);
    const fake = new File([new TextEncoder().encode('not an image')], 'x.png', { type: 'image/png' });
    expect(await failure(api.upload('/student/me/rating/claims', claimForm({ ...base, evidence: fake })))).toMatchObject({ status: 422, code: 'RATING_EVIDENCE_UNSUPPORTED' });
    const huge = new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'big.png', { type: 'image/png' });
    expect(await failure(api.upload('/student/me/rating/claims', claimForm({ ...base, evidence: huge })))).toMatchObject({ status: 413, code: 'RATING_EVIDENCE_TOO_LARGE' });
    const future = await failure(api.upload('/student/me/rating/claims', claimForm({ ...base, achievedOn: '2099-01-01', evidence: png() })));
    expect(future?.errors.map((e) => e.field)).toEqual(['achievedOn']);
    const old = await failure(api.upload('/student/me/rating/claims', claimForm({ ...base, achievedOn: '2020-01-10', evidence: png() })));
    expect(old).toMatchObject({ status: 422, code: 'RATING_CLAIM_OUTSIDE_SEMESTER' });
  });

  it('decides with If-Match: stale, already decided, reason required', async () => {
    const [claim] = (await api.get<ClaimQueueDto>('/me/curator/claims', { status: 'SUBMITTED' })).items;
    const path = `/me/curator/claims/${claim!.id}`;
    expect(await failure(api.post(`${path}/approve`, {}))).toMatchObject({ status: 428, code: 'IF_MATCH_REQUIRED' });
    expect(await failure(api.post(`${path}/approve`, {}, { headers: claimIfMatch(claim!.version + 1) }))).toMatchObject({
      status: 409,
      code: 'RATING_CLAIM_CHANGED',
    });
    const noReason = await failure(api.post(`${path}/reject`, { note: '  ' }, { headers: claimIfMatch(claim!.version) }));
    expect(noReason?.errors.map((e) => e.field)).toEqual(['note']);
    const approved = await api.post<ClaimDto>(`${path}/approve`, {}, { headers: claimIfMatch(claim!.version) });
    expect(approved).toMatchObject({ status: 'APPROVED', version: claim!.version + 1 });
    expect(await failure(api.post(`${path}/reject`, { note: 'Ні' }, { headers: claimIfMatch(approved.version) }))).toMatchObject({
      status: 409,
      code: 'RATING_CLAIM_ALREADY_DECIDED',
    });
    expect((await api.get<ClaimQueueDto>('/me/curator/claims', { status: 'APPROVED' })).items.map((c) => c.id)).toContain(claim!.id);
  });

  it('serves evidence only for an existing claim with a file', async () => {
    const { items } = await api.get<MyClaimsDto>('/student/me/rating/claims');
    const withFile = items.find((c) => c.evidence)!;
    const response = await fetch(`/api/student/me/rating/claims/${withFile.id}/evidence`);
    expect(response.headers.get('Content-Type')).toBe(withFile.evidence!.contentType);
    expect((await fetch(`/api/student/me/rating/claims/${crypto.randomUUID()}/evidence`)).status).toBe(404);
  });
});
