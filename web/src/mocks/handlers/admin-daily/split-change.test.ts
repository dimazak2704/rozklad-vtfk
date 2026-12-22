import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CalendarSemester } from '@/api/calendar';
import { api } from '@/api/client';
import { ApiError } from '@/api/errors';
import type { LoadItem } from '@/api/load';
import type { ChangeDto, CreateChangeRequest, OrderDto, PublicGroupDto, ScheduleDto, TeacherAvailabilityDto } from '@/api/types';
import { ROOMS } from '@/mocks/fixtures';
import { resetMockStores } from '@/mocks/store';
import { toChangeView } from '../public';
import { applyChanges } from './change-effects';

/** Понеділок 09.11.2026, 07:40 за Києвом — демо-ранок. */
const MORNING = new Date('2026-11-09T05:40:00Z');
const DAY = '2026-11-09';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(MORNING);
  resetMockStores();
});
afterEach(() => vi.useRealTimers());

async function failure(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ApiError) return error;
    throw error;
  }
  throw new Error('Очікували помилку API');
}

/**
 * Пара всієї групи цього ранку без рішення, дисципліна групи, що йде підгрупами (інша, ніж у пари), і двоє
 * вільних на цій парі викладачів — з навантаження, а якщо хтось зайнятий, то будь-які вільні.
 */
async function splitCase() {
  const semester = (await api.get<CalendarSemester[]>('/admin/semesters')).find((s) => s.active) as CalendarSemester;
  for (const group of await api.get<PublicGroupDto[]>('/public/groups')) {
    const load = await api.get<LoadItem[]>('/admin/load', { semesterId: semester.id, groupId: group.id });
    const schedule = await api.get<ScheduleDto>(`/public/schedule/group/${group.id}`, { from: DAY, to: DAY });
    const lessons = schedule.days.flatMap((day) => day.lessons);
    for (const lesson of lessons) {
      if (lesson.kind !== 'REGULAR' || lesson.subgroup !== 0 || lesson.changeId !== null || lesson.pair < 3) continue;
      const item = load.find((entry) => entry.discipline.id !== lesson.discipline.id && entry.teachers.some((t) => t.subgroup === 2));
      if (!item) continue;
      const free = (await api.get<TeacherAvailabilityDto[]>(`/admin/lessons/${lesson.id}/teacher-availability`, { q: '' }))
        .filter((a) => a.status === 'FREE')
        .map((a) => a.teacher);
      if (free.length < 2) continue;
      return { group, lesson: lesson, discipline: item.discipline, first: free[0]!, second: free[1]! };
    }
  }
  throw new Error('У демо-даних має бути пара всієї групи й дисципліна підгрупами');
}

function body(c: Awaited<ReturnType<typeof splitCase>>, patch: Partial<CreateChangeRequest> = {}): CreateChangeRequest {
  return {
    kind: 'REPLACE_DISCIPLINE',
    date: DAY,
    pairFrom: c.lesson.pair,
    groupId: c.group.id,
    subgroup: 0,
    originalLessonId: c.lesson.id,
    newDisciplineId: c.discipline.id,
    newTeacherId: c.first.id,
    newRoomId: null,
    secondTeacherId: c.second.id,
    secondRoomId: null,
    reasonCode: 'MUTUAL',
    reasonText: null,
    absenceId: null,
    ...patch,
  };
}

describe('мок: пара всієї групи, поділена на підгрупи', () => {
  it('приймає й повертає другу підгрупу; у розпорядженні — обидва через «/», у розкладі — дві пари підгруп', async () => {
    const c = await splitCase();
    const created = await api.post<ChangeDto>('/admin/changes', body(c));
    expect(created).toMatchObject({ kind: 'REPLACE_DISCIPLINE', subgroup: 0 });
    expect(created.new).toMatchObject({ discipline: { id: c.discipline.id }, teacher: { id: c.first.id }, room: null });
    expect(created.secondSubgroup).toMatchObject({ discipline: { id: c.discipline.id }, teacher: { id: c.second.id }, room: null });
    // як ChangeWorkflow у core: поділ підтверджено одразу (AUTO), хоч демо-режим — CONFIRM
    expect(created).toMatchObject({ status: 'CONFIRMED', approvalMode: 'AUTO', confirmDeadline: null });
    expect(created.history.at(-1)?.comment).toBe('Створено і підтверджено диспетчером для обох підгруп');

    const draft = await api.get<OrderDto>('/admin/orders/draft', { date: DAY });
    const row = draft.items.find((item) => item.changeId === created.id);
    expect(row?.toTeacher).toBe(`${c.first.displayName}/${c.second.displayName}`);
    // 1 підгрупа без вказаної аудиторії — в аудиторії пари, 2-га — ще без аудиторії: «6/»
    expect(row?.roomText).toBe(`${c.lesson.room?.name}/`);

    const applied = { ...created, status: 'APPLIED' as const };
    const lessons = applyChanges(DAY, [c.lesson], [applied]);
    expect(lessons.map((l) => [l.subgroup, l.kind, l.teacher?.id, l.discipline.id, l.room?.id ?? null])).toEqual([
      [1, 'SUBSTITUTED', c.first.id, c.discipline.id, c.lesson.room?.id ?? null],
      [2, 'SUBSTITUTED', c.second.id, c.discipline.id, null],
    ]);
    expect(toChangeView(applied).to.teacher).toBe(`${c.first.displayName}/${c.second.displayName}`);
    expect(toChangeView(applied).room).toBe(`${c.lesson.room?.name}/`);

    // звичайна заміна — як і раніше, одна пара і без другої підгрупи
    expect(toChangeView({ ...applied, secondSubgroup: null }).to.teacher).toBe(c.first.displayName);
  });

  it('аудиторія 2 підгрупи — у розпорядженні через «/», як core («6/12»)', async () => {
    const c = await splitCase();
    const other = ROOMS.find((room) => room.id !== c.lesson.room?.id) as (typeof ROOMS)[number];
    const created = await api.post<ChangeDto>('/admin/changes', body(c, { secondRoomId: other.id }));
    const draft = await api.get<OrderDto>('/admin/orders/draft', { date: DAY });
    expect(draft.items.find((item) => item.changeId === created.id)?.roomText).toBe(`${c.lesson.room?.name}/${other.name}`);
  });

  it('запиту й відповіді для поділу немає, як у core: повторний запит — 422, відповідь викладача поділу — 409, чужого — 403', async () => {
    const c = await splitCase();
    const created = await api.post<ChangeDto>('/admin/changes', body(c));

    const resend = await failure(api.post(`/admin/changes/${created.id}/request-confirmation`));
    expect(resend.status).toBe(422);
    expect(resend.code).toBe('CHANGE_SPLIT_SUBGROUPS');

    for (const teacher of [c.first, c.second]) {
      const reply = await failure(api.post(`/internal/changes/${created.id}/reply`, { teacherId: teacher.id, decision: 'DECLINE', comment: null }));
      expect(reply.status).toBe(409);
    }
    const stranger = await failure(api.post(`/internal/changes/${created.id}/reply`, { teacherId: c.lesson.teacher?.id, decision: 'CONFIRM', comment: null }));
    expect(stranger.status).toBe(403);
  });

  it('відмовляє, як core: та сама людина на обидві підгрупи, пара підгрупи, не взаємна заміна', async () => {
    const c = await splitCase();
    const same = await failure(api.post('/admin/changes', body(c, { secondTeacherId: c.first.id })));
    expect(same.status).toBe(400);
    expect(same.errors.map((e) => e.message)).toContain('Підгрупи мають вести різні викладачі');
    const notMutual = await failure(api.post('/admin/changes', body(c, { kind: 'REPLACE_TEACHER', newDisciplineId: null })));
    expect(notMutual.errors.map((e) => e.field)).toContain('secondTeacherId');
  });
});
