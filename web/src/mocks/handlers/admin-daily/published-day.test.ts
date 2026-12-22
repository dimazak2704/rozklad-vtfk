/**
 * Пара, яку вже поставило опубліковане розпорядження, — звичайна пара: як у core, її можна змінити ще раз, а нове
 * рішення йде у виправлення того самого розпорядження.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AffectedLesson } from '@/api/admin-daily';
import { api } from '@/api/client';
import { ApiError } from '@/api/errors';
import type { AbsenceDto, ChangeDto, CreateChangeRequest, LessonView, OrderDto, PublicChangesDto, ScheduleDto, TeacherDto } from '@/api/types';
import { ROOMS, TEACHERS } from '@/mocks/fixtures';
import { resetMockStores } from '@/mocks/store';
import { changesOn } from '../public';
import { templateLessons } from './lessons';
import { isTeacherFree } from './rules';
import { world } from './state';

/** Понеділок 09.11.2026, 07:40 за Києвом. Четвер — день без демо-відсутностей і демо-змін. */
const NOW = new Date('2026-11-09T05:40:00Z');
const MONDAY = '2026-11-09';
const DAY = '2026-11-12';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  resetMockStores();
});
afterEach(() => vi.useRealTimers());

const must = <T,>(value: T | null | undefined, what: string): T => {
  if (value === null || value === undefined) throw new Error(`Немає: ${what}`);
  return value;
};
async function failure(promise: Promise<unknown>): Promise<ApiError> {
  const error: unknown = await promise.then(
    () => new Error('Очікували помилку API'),
    (thrown: unknown) => thrown,
  );
  if (error instanceof ApiError) return error;
  throw error;
}

type Taught = LessonView & { teacher: NonNullable<LessonView['teacher']> };

/** Пара всієї групи, у викладача якої цього дня вона одна. */
const lesson = must(
  templateLessons(DAY).find(
    (l): l is Taught => l.subgroup === 0 && l.teacher !== null && templateLessons(DAY).filter((other) => other.teacher?.id === l.teacher?.id).length === 1,
  ),
  'пара викладача з однією парою',
);
const freeTeacher = (except: readonly string[] = []): TeacherDto =>
  must(
    TEACHERS.find((t) => t.active && !except.includes(t.id) && isTeacherFree(world(), t.id, DAY, lesson.pair)),
    'вільний викладач',
  );
const create = (body: Partial<CreateChangeRequest>) => api.post<ChangeDto>('/admin/changes', body);
const about = (id: string, rest: Partial<CreateChangeRequest>): Partial<CreateChangeRequest> => ({
  date: DAY,
  groupId: lesson.group.id,
  pairFrom: lesson.pair,
  originalLessonId: id,
  reasonCode: 'ABSENT',
  ...rest,
});
const read = (id: string) => api.get<ChangeDto>(`/admin/changes/${id}`);
const groupLessons = async () =>
  (await api.get<ScheduleDto>(`/public/schedule/group/${lesson.group.id}`, { from: DAY, to: DAY })).days
    .flatMap((day) => day.lessons)
    .filter((l) => l.pair === lesson.pair && l.subgroup === 0);

const publicList = () => api.get<PublicChangesDto>('/public/changes', { date: DAY });
const groupRows = async () => (await publicList()).groups.find((g) => g.group.id === lesson.group.id)?.items ?? [];

/** Публікує підтверджені зміни дня: перший раз — розпорядження, далі — його виправлення. */
async function publish(): Promise<OrderDto> {
  for (const change of await api.get<ChangeDto[]>('/admin/changes', { date: DAY })) {
    if (change.status === 'PENDING_CONFIRMATION') await api.post(`/admin/changes/${change.id}/confirm`);
  }
  const draft = await api.get<OrderDto>('/admin/orders/draft', { date: DAY });
  return api.post<OrderDto>(`/admin/orders/${draft.id}/publish`);
}

/** Викладач відсутній, його пару віддали `substitute`, розпорядження вийшло. */
async function published() {
  const absence = await api.post<AbsenceDto>('/admin/absences', {
    teacherId: lesson.teacher.id,
    dateFrom: DAY,
    dateTo: DAY,
    pairs: null,
    reasonCategory: 'SICK_LEAVE',
  });
  const substitute = freeTeacher();
  const change = await create(about(lesson.id, { kind: 'REPLACE_TEACHER', newTeacherId: substitute.id, absenceId: absence.id }));
  const order = await publish();
  const [placed] = await groupLessons();
  return { absence, substitute, change, order, placed: must(placed, 'пара з розпорядження') };
}

describe('пара з опублікованого розпорядження', () => {
  it('у розкладі групи — з новим id і своєю зміною; рішення про стару пару вже не приймаються', async () => {
    const { change, substitute, placed } = await published();
    expect(placed).toMatchObject({ kind: 'SUBSTITUTED', changeId: change.id, teacher: { id: substitute.id }, original: { teacher: { id: lesson.teacher.id } } });
    expect(placed.id).not.toBe(lesson.id);
    expect(isTeacherFree(world(), substitute.id, DAY, lesson.pair)).toBe(false);
    expect(await failure(create(about(lesson.id, { kind: 'CANCEL' })))).toMatchObject({
      status: 409,
      message: 'Це заняття вже скасоване або змінене опублікованим розпорядженням.',
    });
  });

  it('її віддають іншому: попередній вільний, у виправленні обидва рядки, а стара зміна знає наступну', async () => {
    const { absence, change, order, substitute, placed } = await published();
    const next = freeTeacher([substitute.id]);
    const second = await create(about(placed.id, { kind: 'REPLACE_TEACHER', newTeacherId: next.id }));
    expect(second.original.teacher?.id).toBe(substitute.id);
    expect(isTeacherFree(world(), substitute.id, DAY, lesson.pair)).toBe(true);
    expect(isTeacherFree(world(), next.id, DAY, lesson.pair)).toBe(false);
    // друге рішення про ту саму пару — лише після скасування першого
    expect(await failure(create(about(placed.id, { kind: 'CANCEL' })))).toMatchObject({ status: 409 });
    expect((await read(change.id)).supersededBy).toBeNull();

    const corrected = await publish();
    expect(corrected).toMatchObject({ id: order.id, number: order.number, revision: 2 });
    expect(corrected.items.filter((row) => row.groupCode === lesson.group.code).map((row) => row.toTeacher)).toEqual([substitute.displayName, next.displayName]);
    expect((await read(change.id)).supersededBy).toEqual({ changeId: second.id, kind: 'REPLACE_TEACHER', orderId: order.id });
    // «замість» у розкладі — пара за розкладом, а не попередня версія розпорядження
    expect(await groupLessons()).toEqual([
      expect.objectContaining({
        kind: 'SUBSTITUTED',
        teacher: expect.objectContaining({ id: next.id }) as unknown,
        original: expect.objectContaining({ teacher: expect.objectContaining({ id: lesson.teacher.id }) as unknown }) as unknown,
        changeId: second.id,
      }),
    ]);
    // і на сторінці «Заміни» — один рядок проти розкладу, хоч у документі надруковано обидва
    expect(await groupRows()).toEqual([
      expect.objectContaining({
        rowType: 'REPLACEMENT',
        from: { discipline: lesson.discipline.shortName, teacher: lesson.teacher.displayName },
        to: { discipline: lesson.discipline.shortName, teacher: next.displayName },
        orderNumber: order.number,
      }),
    ]);
    expect((await publicList()).order).toMatchObject({ id: order.id, number: order.number, correctedAt: corrected.correctedAt });
    // рядок відсутнього тримає своє, перше рішення: наступне сайт знаходить за парою
    const rows = await api.get<AffectedLesson[]>(`/admin/absences/${absence.id}/affected`);
    expect(rows).toEqual([expect.objectContaining({ decision: { changeId: change.id, status: 'APPLIED', kind: 'REPLACE_TEACHER' } })]);
  });

  it('опублікованого замінника теж не буде: це вже його власна пара без рішення', async () => {
    const { substitute, placed } = await published();
    const second = await api.post<AbsenceDto>('/admin/absences', { teacherId: substitute.id, dateFrom: DAY, dateTo: DAY, pairs: [lesson.pair], reasonCategory: 'SICK_LEAVE' });
    const rows = await api.get<AffectedLesson[]>(`/admin/absences/${second.id}/affected`);
    expect(rows).toEqual([expect.objectContaining({ lesson: expect.objectContaining({ id: placed.id }) as unknown, decision: null, asSubstitute: false })]);
  });

  it('скасовану виправленням пару повертають додатковою', async () => {
    const { substitute, placed } = await published();
    await create(about(placed.id, { kind: 'CANCEL' }));
    await publish();
    expect(await groupLessons()).toEqual([expect.objectContaining({ kind: 'CANCELLED' })]);
    expect(await groupRows()).toEqual([
      expect.objectContaining({ rowType: 'CANCELLATION', from: { discipline: lesson.discipline.shortName, teacher: lesson.teacher.displayName } }),
    ]);
    expect(isTeacherFree(world(), substitute.id, DAY, lesson.pair)).toBe(true);
    const back = { kind: 'ADDITIONAL', date: DAY, groupId: lesson.group.id, pairFrom: lesson.pair, newDisciplineId: lesson.discipline.id, newTeacherId: substitute.id, reasonCode: 'OTHER', reasonText: 'Повернули' } as const;
    await create(back);
    await publish();
    // «пари не буде» поруч із тією самою парою вже не стоїть
    expect(await groupLessons()).toEqual([expect.objectContaining({ kind: 'ADDITIONAL', teacher: expect.objectContaining({ id: substitute.id }) as unknown })]);
    expect((await groupRows()).map((row) => [row.rowType, row.to.teacher])).toEqual([['ADDITIONAL', substitute.displayName]]);
  });

  it('пара, яку виправлення повернуло своєму викладачу, — знову звичайна', async () => {
    const { absence, placed } = await published();
    await api.delete(`/admin/absences/${absence.id}`);
    const back = await create(about(placed.id, { kind: 'REPLACE_TEACHER', newTeacherId: lesson.teacher.id }));
    await publish();
    expect(await groupLessons()).toEqual([expect.objectContaining({ kind: 'REGULAR', original: null, reasonText: null, changeId: back.id })]);
    // змін для групи вже немає, а розпорядження лишилось
    expect(await publicList()).toMatchObject({ groups: [], order: { correctedAt: expect.any(String) as unknown } });
    const own = (await api.get<ScheduleDto>(`/public/schedule/teacher/${lesson.teacher.id}`, { from: DAY, to: DAY })).days.flatMap((day) => day.lessons);
    expect(own.map((l) => [l.pair, l.kind])).toEqual([[lesson.pair, 'REGULAR']]);
  });

  it('інша аудиторія рішення не заміняє, а рішення після переїзду — заміняє', async () => {
    const { change, substitute, placed } = await published();
    const room = must(ROOMS.find((r) => r.id !== placed.room?.id), 'інша аудиторія');
    const moved = await create(about(placed.id, { kind: 'ROOM_CHANGE', newRoomId: room.id, reasonCode: 'OTHER', reasonText: 'Ремонт' }));
    expect(moved.new).toEqual({ discipline: null, teacher: null, room: expect.objectContaining({ id: room.id }) as unknown });
    await publish();
    expect((await read(change.id)).supersededBy).toBeNull();
    const [after] = await groupLessons();
    // і в іншій аудиторії це заміна: веде не той викладач, що за розкладом
    expect(after).toMatchObject({ kind: 'SUBSTITUTED', teacher: { id: substitute.id }, original: { teacher: { id: lesson.teacher.id } }, room: { id: room.id }, changeId: moved.id });
    expect(await groupRows()).toEqual([
      expect.objectContaining({ rowType: 'REPLACEMENT', room: room.name, to: { discipline: lesson.discipline.shortName, teacher: substitute.displayName } }),
    ]);
    const third = await create(about(must(after, 'пара після переїзду').id, { kind: 'CANCEL' }));
    await publish();
    expect((await read(change.id)).supersededBy).toMatchObject({ changeId: third.id, kind: 'CANCEL' });
  });

  it('пара демо-зміни з публічного розкладу — теж: форма показує саме цей розклад', async () => {
    const demo = must(changesOn(MONDAY, NOW).find((c) => c.status === 'APPLIED' && c.new.teacher), 'демо-заміна');
    const shown = (await api.get<ScheduleDto>(`/public/schedule/group/${demo.group.id}`, { from: MONDAY, to: MONDAY })).days
      .flatMap((day) => day.lessons)
      .find((l) => l.changeId === demo.id);
    const change = await create({ kind: 'CANCEL', date: MONDAY, groupId: demo.group.id, pairFrom: demo.pairFrom, originalLessonId: must(shown, 'пара з розкладу').id, reasonCode: 'ABSENT' });
    expect(change.original.teacher?.id).toBe(demo.new.teacher?.id);
  });
});

describe('перестановка й «вичитано» після публікації', () => {
  it('переставлена пара зникає зі свого місця, а на новому сказано, звідки вона', async () => {
    const lessons = templateLessons(DAY).filter((l) => l.subgroup === 0 && l.teacher);
    const [own, later] = must(
      lessons
        .flatMap((l) => lessons.filter((other) => other.group.id === l.group.id && other.pair > l.pair && other.teacher?.id !== l.teacher?.id).map((other) => [l, other] as const))
        .find(([l, other]) => isTeacherFree(world(), must(other.teacher, 'викладач').id, DAY, l.pair)),
      'пара, яку можна переставити',
    );
    await create({ kind: 'SWAP', date: DAY, groupId: own.group.id, pairFrom: own.pair, originalLessonId: own.id, swapLessonId: later.id, reasonCode: 'ABSENT' });
    await publish();
    const day = (await api.get<ScheduleDto>(`/public/schedule/group/${own.group.id}`, { from: DAY, to: DAY })).days.flatMap((d) => d.lessons);
    expect(day.find((l) => l.pair === own.pair && l.subgroup === 0)).toMatchObject({ kind: 'MOVED', discipline: { id: later.discipline.id }, original: { pair: later.pair } });
    expect(day.filter((l) => l.pair === later.pair && l.subgroup === 0)).toEqual([]);
    expect(isTeacherFree(world(), must(later.teacher, 'викладач').id, DAY, later.pair)).toBe(true);
  });

  it('«вичитано» без іншої дисципліни: нового в зміні немає, пару знято', async () => {
    const change = await create(about(lesson.id, { kind: 'DISCIPLINE_FINISHED', reasonCode: 'FINISHED' }));
    expect(change).toMatchObject({ status: 'CONFIRMED', printedReason: 'Вичит.', new: { discipline: null, teacher: null, room: null } });
    const order = await publish();
    expect(order.items).toEqual([expect.objectContaining({ rowType: 'FINISHED', reasonText: 'Вичит.', toDiscipline: null })]);
    expect(await groupLessons()).toEqual([expect.objectContaining({ kind: 'CANCELLED', reasonText: 'Вичит.' })]);
  });
});
