import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import type { GroupAccountsDto, GroupAccountStatesDto, StudentAccountDto } from '@/api/contingent';
import { ApiError } from '@/api/errors';
import type { GroupStudentDto, StudentDetailDto } from '@/api/types';
import { groupNamed } from '../fixtures';

const group = groupNamed('4КІ1');
const path = `/admin/groups/${group.id}/student-accounts`;

async function failure(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ApiError) return error;
    throw error;
  }
  throw new Error('expected a failure');
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-19T08:00:00Z'));
});
afterEach(() => vi.useRealTimers());

describe('mock: student accounts (lane 1-3a contract)', () => {
  it('states of today\'s roster: demo has signed-in, granted, admin-disabled and no-account students', async () => {
    const states = await api.get<GroupAccountStatesDto>(path);
    expect(states.groupCode).toBe('4КІ1');
    expect(states.students).toHaveLength(24);
    const count = (s: string) => states.students.filter((r) => r.accountState === s).length;
    expect([count('SIGNED_IN'), count('GRANTED'), count('DISABLED')]).toEqual([5, 2, 1]);
    expect(count('NONE')).toBe(16);
  });

  it('dry run changes nothing; counts list every action; a rerun after the real run only keeps', async () => {
    const plan = await api.post<GroupAccountsDto>(path, undefined, { query: { dryRun: true } });
    expect(plan.dryRun).toBe(true);
    expect(Object.keys(plan.counts)).toHaveLength(10);
    expect(plan.counts).toMatchObject({ KEEP: 7, KEEP_DISABLED: 1, NO_EMAIL: 2, STAFF_EMAIL: 1, CREATE: 13, LINK: 0, FAILED: 0 });
    expect((await api.get<GroupAccountStatesDto>(path)).students.filter((r) => r.accountState === 'NONE')).toHaveLength(16);

    const done = await api.post<GroupAccountsDto>(path, undefined, { query: { dryRun: false } });
    expect(done.counts.CREATE).toBe(13);
    expect(done.students.find((r) => r.action === 'CREATE')?.accountState).toBe('GRANTED');

    const again = await api.post<GroupAccountsDto>(path);
    expect(again.dryRun).toBe(true);
    expect(again.counts).toMatchObject({ CREATE: 0, KEEP: 20, KEEP_DISABLED: 1, NO_EMAIL: 2, STAFF_EMAIL: 1 });
  });

  it('one student: grant, disable by the admin (sticks for the group), enable again', async () => {
    const roster = await api.get<GroupStudentDto[]>(`/admin/groups/${group.id}/students`);
    const states = await api.get<GroupAccountStatesDto>(path);
    const withoutAccount = roster.find((r) => states.students.find((s) => s.studentId === r.student.id)?.accountState === 'NONE' && r.student.email && !r.student.email.endsWith('@vtc.vn.ua'));
    const id = withoutAccount!.student.id;

    const granted = await api.post<StudentAccountDto>(`/admin/students/${id}/account`);
    expect(granted).toMatchObject({ studentId: id, accountState: 'GRANTED', action: 'CREATE' });
    expect(granted.accountId).toBeTruthy();
    expect((await api.post<StudentAccountDto>(`/admin/students/${id}/account`)).action).toBe('KEEP');

    const disabled = await api.delete<StudentAccountDto>(`/admin/students/${id}/account`);
    expect(disabled).toMatchObject({ accountState: 'DISABLED', action: 'DISABLE', accountId: granted.accountId });
    const plan = await api.post<GroupAccountsDto>(path);
    expect(plan.students.find((r) => r.studentId === id)?.action).toBe('KEEP_DISABLED');

    expect(await api.post<StudentAccountDto>(`/admin/students/${id}/account`)).toMatchObject({ accountState: 'GRANTED', action: 'ENABLE' });
  });

  it('refusals: no e-mail 422, staff e-mail 409, not studying 422; disabling without an account is NONE', async () => {
    const roster = await api.get<GroupStudentDto[]>(`/admin/groups/${group.id}/students`);
    const states = await api.get<GroupAccountStatesDto>(path);
    const none = (r: GroupStudentDto) => states.students.find((s) => s.studentId === r.student.id)?.accountState === 'NONE';
    const noEmail = roster.find((r) => none(r) && !r.student.email)!;
    const staff = roster.find((r) => r.student.email?.endsWith('@vtc.vn.ua'))!;

    const missing = await failure(api.post(`/admin/students/${noEmail.student.id}/account`));
    expect([missing.status, missing.code]).toEqual([422, 'STUDENT_EMAIL_REQUIRED']);
    const isStaff = await failure(api.post(`/admin/students/${staff.student.id}/account`));
    expect([isStaff.status, isStaff.code]).toEqual([409, 'ACCOUNT_IS_STAFF']);

    expect(await api.delete<StudentAccountDto>(`/admin/students/${noEmail.student.id}/account`)).toMatchObject({ accountState: 'NONE', action: 'DISABLE', accountId: null });

    // студент в академвідпустці: не в списку групи сьогодні
    const all = await api.get<{ items: Array<{ id: string; status: string }> }>('/admin/students', { size: 200 });
    const onLeave = all.items.find((s) => s.status === 'ACADEMIC_LEAVE')!;
    const detail = await api.get<StudentDetailDto>(`/admin/students/${onLeave.id}`);
    expect(states.students.some((s) => s.studentId === onLeave.id)).toBe(false);
    const notStudying = await failure(api.post(`/admin/students/${detail.student.id}/account`));
    expect([notStudying.status, notStudying.code]).toEqual([422, 'STUDENT_NOT_STUDYING']);
  });

  it('unknown group and student are 404', async () => {
    expect((await failure(api.get('/admin/groups/00000000-0000-0000-0000-000000000000/student-accounts'))).status).toBe(404);
    expect((await failure(api.post('/admin/students/00000000-0000-0000-0000-000000000000/account'))).status).toBe(404);
  });
});
