import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import type { IssuedClaimDto } from '@/api/claims';
import type { GroupAccessDto } from '@/api/curator-access';
import type { ApiError } from '@/api/errors';
import { setMockTelegram } from '../features';
import { groupNamed } from '../fixtures';

const failure = (promise: Promise<unknown>) => promise.then(() => null, (e: unknown) => e as ApiError);
const group = groupNamed('4КІ1');
const path = `/me/curator/groups/${group.id}/students/access`;

// форма відповідей — контракт 3-3b (`StudentAccessDtos` у core)

describe('мок-API: доступи групи куратора', () => {
  it('кожен стан є в демо-групі, підсумки збігаються зі списком, без бота Telegram не перевіряється', async () => {
    const data = await api.get<GroupAccessDto>(path);
    expect(data.group.code).toBe('4КІ1');
    expect(data.telegram).toBe('OFF');
    expect(new Set(data.students.map((row) => row.stage))).toEqual(new Set(['CONNECTED', 'INVITED', 'NO_ACCESS', 'DISABLED']));
    const count = (stage: string) => data.students.filter((row) => row.stage === stage).length;
    expect(data.counts).toMatchObject({
      total: data.students.length,
      connected: count('CONNECTED'),
      invited: count('INVITED'),
      noAccess: count('NO_ACCESS'),
      disabled: count('DISABLED'),
      telegram: 0,
    });
    expect(data.students.every((row) => row.telegram === null)).toBe(true);
  });

  it('з ботом — у кого він підключений (лише серед тих, хто входить)', async () => {
    setMockTelegram(true);
    const data = await api.get<GroupAccessDto>(path);
    expect(data.telegram).toBe('CHECKED');
    expect(data.counts.telegram).toBeGreaterThan(0);
    expect(data.students.filter((row) => row.telegram).every((row) => row.stage === 'CONNECTED')).toBe(true);
  });

  it('код для студента без доступу робить його запрошеним; тому, хто входить, — 409; чужому — 404', async () => {
    const before = await api.get<GroupAccessDto>(path);
    const noAccess = before.students.find((row) => row.stage === 'NO_ACCESS');
    const connected = before.students.find((row) => row.stage === 'CONNECTED');
    if (!noAccess || !connected) throw new Error('demo states missing');

    const issued = await api.post<IssuedClaimDto>(`/me/curator/students/${noAccess.student.id}/claim-code`);
    expect(issued.formattedCode).toMatch(/^[0-9A-Z]{5}-[0-9A-Z]{5}$/);
    expect(issued.groupCode).toBe('4КІ1');
    const after = await api.get<GroupAccessDto>(path);
    expect(after.students.find((row) => row.student.id === noAccess.student.id)).toMatchObject({ stage: 'INVITED', claim: { state: 'OPEN' } });

    const signedIn = await failure(api.post(`/me/curator/students/${connected.student.id}/claim-code`));
    expect(signedIn?.status).toBe(409);
    const stranger = await failure(api.post('/me/curator/students/00000000-0000-4000-8000-000000000000/claim-code'));
    expect(stranger?.status).toBe(404);
    const unknownGroup = await failure(api.get('/me/curator/groups/00000000-0000-4000-8000-000000000000/students/access'));
    expect(unknownGroup?.status).toBe(404);
  });
});
