import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CalendarSemester } from '@/api/calendar';
import { api } from '@/api/client';
import { ApiError } from '@/api/errors';
import type { LoadItem } from '@/api/load';
import type { ChangeDto, CreateChangeRequest, LessonView, OrderDto, PublicGroupDto, ScheduleDto, TeacherAvailabilityDto } from '@/api/types';
import { buildSchedule, ROOMS } from '@/mocks/fixtures';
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
 * Пари обох підгруп групи на одній парі цього ранку без рішення, дисципліна групи, якої ці пари не мають, і вільний
 * на цій парі викладач (не з цих пар).
 */
async function joinCase() {
  const semester = (await api.get<CalendarSemester[]>('/admin/semesters')).find((s) => s.active) as CalendarSemester;
  for (const group of await api.get<PublicGroupDto[]>('/public/groups')) {
    const schedule = await api.get<ScheduleDto>(`/public/schedule/group/${group.id}`, { from: DAY, to: DAY });
    const lessons = schedule.days.flatMap((day) => day.lessons).filter((l) => l.kind === 'REGULAR' && l.changeId === null);
    for (const first of lessons) {
      if (first.subgroup !== 1 || first.pair < 3) continue;
      const second = lessons.find((l) => l.pair === first.pair && l.subgroup === 2);
      if (!second) continue;
      const load = await api.get<LoadItem[]>('/admin/load', { semesterId: semester.id, groupId: group.id });
      const item = load.find((entry) => entry.discipline.id !== first.discipline.id && entry.discipline.id !== second.discipline.id);
      if (!item) continue;
      const free = (await api.get<TeacherAvailabilityDto[]>(`/admin/lessons/${first.id}/teacher-availability`, { q: '' }))
        .filter((a) => a.status === 'FREE')
        .map((a) => a.teacher);
      const teacher = free[0];
      if (!teacher) continue;
      return { group, first, second, discipline: item.discipline, teacher };
    }
  }
  throw new Error('У демо-даних має бути пара, яку ведуть дві підгрупи, і вільний викладач');
}

type Case = Awaited<ReturnType<typeof joinCase>>;

function body(c: Case, patch: Partial<CreateChangeRequest> = {}): CreateChangeRequest {
  return {
    kind: 'REPLACE_DISCIPLINE',
    date: DAY,
    pairFrom: c.first.pair,
    groupId: c.group.id,
    subgroup: c.first.subgroup,
    originalLessonId: c.first.id,
    newDisciplineId: c.discipline.id,
    newTeacherId: c.teacher.id,
    newRoomId: null,
    joinLessonId: c.second.id,
    reasonCode: 'MUTUAL',
    reasonText: null,
    absenceId: null,
    ...patch,
  };
}

describe('мок: пари обох підгруп → одна пара всієї групи (joinLessonId)', () => {
  it('приймає й повертає обʼєднання; у розпорядженні — один рядок, ліворуч обидві підгрупи; у розкладі — одна пара групи', async () => {
    const c = await joinCase();
    const created = await api.post<ChangeDto>('/admin/changes', body(c));
    // як core: subgroup 0, original — обрана пара, new — пара групи, swap* — пара іншої підгрупи на тій самій парі
    expect(created).toMatchObject({
      kind: 'REPLACE_DISCIPLINE',
      subgroup: 0,
      originalLessonId: c.first.id,
      joinLessonId: c.second.id,
      swapLessonId: c.second.id,
      swapFromPair: c.first.pair,
      secondSubgroup: null,
    });
    expect(created.original).toMatchObject({ discipline: { id: c.first.discipline.id }, teacher: { id: c.first.teacher?.id } });
    expect(created.joinedOriginal).toMatchObject({ discipline: { id: c.second.discipline.id }, teacher: { id: c.second.teacher?.id } });
    // аудиторія не вказана — лишається аудиторія обраної пари
    expect(created.new).toMatchObject({ discipline: { id: c.discipline.id }, teacher: { id: c.teacher.id }, room: { id: c.first.room?.id } });
    // як будь-яка заміна одним викладачем: режим демо — CONFIRM, тож чекаємо відповіді
    expect(created.status).toBe('PENDING_CONFIRMATION');

    // у чернетку розпорядження йде підтверджена зміна
    await api.post(`/admin/changes/${created.id}/confirm`);
    const draft = await api.get<OrderDto>('/admin/orders/draft', { date: DAY });
    const rows = draft.items.filter((item) => item.changeId === created.id);
    expect(rows).toHaveLength(1);
    const pairOf = (a: string | null | undefined, b: string | null | undefined) => (a === b ? a : `${a}/${b}`);
    expect(rows[0]).toMatchObject({
      rowType: 'REPLACEMENT',
      fromDiscipline: pairOf(c.first.discipline.shortName, c.second.discipline.shortName),
      fromTeacher: pairOf(c.first.teacher?.displayName, c.second.teacher?.displayName),
      toDiscipline: c.discipline.shortName,
      toTeacher: c.teacher.displayName,
      reasonText: 'Зв.зам.',
      roomText: c.first.room?.name ?? null,
    });

    const applied: ChangeDto = { ...created, status: 'APPLIED' };
    const lessons = applyChanges(DAY, [c.first, c.second], [applied]);
    expect(lessons.map((l) => [l.subgroup, l.kind, l.teacher?.id ?? null, l.discipline.id])).toEqual([
      [0, 'SUBSTITUTED', c.teacher.id, c.discipline.id],
      [2, 'CANCELLED', c.second.teacher?.id ?? null, c.second.discipline.id],
    ]);
    expect(lessons[1]?.changeId).toBe(created.id);
    expect(toChangeView(applied)).toMatchObject({
      rowType: 'REPLACEMENT',
      from: { teacher: pairOf(c.first.teacher?.displayName, c.second.teacher?.displayName) },
      to: { discipline: c.discipline.shortName, teacher: c.teacher.displayName },
      subgroupNote: null,
    });
  });

  it('розклад групи ховає скасовану пару іншої підгрупи, а її викладач бачить, що пари немає', async () => {
    const c = await joinCase();
    const created = await api.post<ChangeDto>('/admin/changes', body(c));
    const overlay = (_date: string, lessons: LessonView[]) => applyChanges(DAY, lessons, [{ ...created, status: 'APPLIED' }]);
    const group = buildSchedule('GROUP', c.group.id, DAY, DAY, { overlay });
    const atPair = group?.days[0]?.lessons.filter((l) => l.pair === c.first.pair) ?? [];
    expect(atPair.map((l) => [l.subgroup, l.kind])).toEqual([[0, 'SUBSTITUTED']]);
    const other = buildSchedule('TEACHER', c.second.teacher?.id as string, DAY, DAY, { overlay });
    const mine = other?.days[0]?.lessons.find((l) => l.pair === c.first.pair && l.group.id === c.group.id);
    expect(mine).toMatchObject({ kind: 'CANCELLED', changeId: created.id });
  });

  it('аудиторію для всієї групи можна вказати', async () => {
    const c = await joinCase();
    const room = ROOMS.find((r) => r.id !== c.first.room?.id) as (typeof ROOMS)[number];
    const created = await api.post<ChangeDto>('/admin/changes', body(c, { newRoomId: room.id }));
    expect(created.new.room?.id).toBe(room.id);
  });

  it('пара іншої підгрупи вже вирішена: обʼєднати — 409, а нове рішення про обʼєднану пару — теж 409', async () => {
    const c = await joinCase();
    await api.post<ChangeDto>('/admin/changes', {
      kind: 'CANCEL',
      date: DAY,
      pairFrom: c.second.pair,
      groupId: c.group.id,
      originalLessonId: c.second.id,
      reasonCode: 'OTHER',
      reasonText: 'Тест',
    });
    const taken = await failure(api.post('/admin/changes', body(c)));
    expect(taken.status).toBe(409);
    expect(taken.message).toMatch(/^Для цього заняття вже є рішення: /);

    resetMockStores();
    await api.post<ChangeDto>('/admin/changes', body(c));
    const reverse = await failure(
      api.post('/admin/changes', { kind: 'CANCEL', date: DAY, pairFrom: c.second.pair, groupId: c.group.id, originalLessonId: c.second.id, reasonCode: 'OTHER', reasonText: 'Тест' }),
    );
    expect(reverse.status).toBe(409);
  });

  it('відмовляє, як core: інший вид, разом з поділом, та сама пара, пара всієї групи, підгрупа 0', async () => {
    const c = await joinCase();
    const fields = async (patch: Partial<CreateChangeRequest>) => {
      const error = await failure(api.post('/admin/changes', body(c, patch)));
      expect(error.status).toBe(400);
      return error.errors.filter((e) => e.field === 'joinLessonId').map((e) => e.message);
    };
    expect(await fields({ kind: 'REPLACE_TEACHER', newDisciplineId: null })).toEqual(['Приєднати пару іншої підгрупи можна лише під час заміни дисципліни']);
    expect(await fields({ secondTeacherId: c.teacher.id })).toEqual(["Пару не можна водночас поділити на підгрупи й об'єднати для всієї групи"]);
    expect(await fields({ joinLessonId: c.first.id })).toEqual(['Оберіть пару іншої підгрупи']);
    expect(await fields({ joinLessonId: '00000000-0000-0000-0000-000000000000' })).toEqual(['Заняття не знайдено.']);

    const mismatch = await failure(api.post('/admin/changes', body(c, { subgroup: 0 })));
    expect(mismatch.status).toBe(422);
    expect(mismatch.code).toBe('CHANGE_LESSON_MISMATCH');
  });
});
