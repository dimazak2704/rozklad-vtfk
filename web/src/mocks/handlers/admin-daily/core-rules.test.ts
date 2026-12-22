/**
 * Мок тримає ті самі правила рішень, що й core (LessonDecisions, AffectedLessons, ChangeCommands): інакше сторінки
 * перевірялися б на відповідях, яких справжній сервер не дає.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AffectedLesson } from '@/api/admin-daily';
import { api } from '@/api/client';
import { ApiError } from '@/api/errors';
import type { AbsenceDto, ChangeDto, CreateChangeRequest, DashboardDto, LessonView, OrderDto, TeacherDto } from '@/api/types';
import { DISCIPLINES, GROUPS, ROOMS, TEACHERS } from '@/mocks/fixtures';
import { resetMockStores } from '@/mocks/store';
import { templateLessons } from './lessons';
import { groupPairs, isTeacherFree, optionsFor } from './rules';
import { world } from './state';

/** Понеділок 09.11.2026, 07:40 за Києвом. Четвер — день без демо-відсутностей і демо-змін. */
const NOW = new Date('2026-11-09T05:40:00Z');
const DAY = '2026-11-12';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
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

const must = <T,>(value: T | null | undefined, what: string): T => {
  if (value === null || value === undefined) throw new Error(`У шаблоні немає: ${what}`);
  return value;
};

const freeTeacher = (pairs: readonly number[], except: readonly string[] = []): TeacherDto =>
  must(
    TEACHERS.find((t) => t.active && !except.includes(t.id) && pairs.every((pair) => isTeacherFree(world(), t.id, DAY, pair))),
    `викладач, вільний на ${pairs.join(', ')} парі`,
  );

const absent = (teacherId: string, pairs: number[] | null = null, dateTo = DAY) =>
  api.post<AbsenceDto>('/admin/absences', { teacherId, dateFrom: DAY, dateTo, pairs, reasonCategory: 'SICK_LEAVE' });

const lessonBody = (lesson: LessonView, rest: Partial<CreateChangeRequest>): Partial<CreateChangeRequest> => ({
  date: DAY,
  groupId: lesson.group.id,
  pairFrom: lesson.pair,
  originalLessonId: lesson.id,
  reasonCode: 'ABSENT',
  ...rest,
});

const create = (body: Partial<CreateChangeRequest>) => api.post<ChangeDto>('/admin/changes', body);
const affected = (absence: AbsenceDto) => api.get<AffectedLesson[]>(`/admin/absences/${absence.id}/affected`);
const dashboard = () => api.get<DashboardDto>('/admin/dashboard', { date: DAY });

/** Пара всієї групи, у викладача якої цього дня вона одна: лічильники дня рахують саме її. */
function singleLesson(): LessonView & { teacher: NonNullable<LessonView['teacher']> } {
  const lessons = templateLessons(DAY);
  const lesson = must(
    lessons.find((l) => l.subgroup === 0 && l.teacher && lessons.filter((other) => other.teacher?.id === l.teacher?.id).length === 1),
    'викладач з однією парою',
  );
  return lesson as LessonView & { teacher: NonNullable<LessonView['teacher']> };
}

describe('додаткові пари 3–4', () => {
  /** Група, у якої 3 і 4 пари вільні. */
  const freeGroup = () => must(GROUPS.find((g) => ![3, 4].some((p) => groupPairs(world(), g.id, DAY).includes(p))), 'група з вільними 3–4 парами');
  const body = (teacherId: string, rest: Partial<CreateChangeRequest> = {}): Partial<CreateChangeRequest> => ({
    kind: 'ADDITIONAL',
    date: DAY,
    pairFrom: 3,
    pairTo: 4,
    groupId: freeGroup().id,
    newDisciplineId: must(DISCIPLINES[0], 'дисципліна').id,
    newTeacherId: teacherId,
    reasonCode: 'OTHER',
    reasonText: 'Додаткова пара',
    ...rest,
  });

  it('займають обидві пари: групи, викладача й рядок розпорядження', async () => {
    const teacher = freeTeacher([3, 4]);
    const change = await create(body(teacher.id));
    expect(change).toMatchObject({ pairFrom: 3, pairTo: 4 });

    // друга пара діапазону теж зайнята — і в групи, і у викладача
    const again = await failure(create(body(teacher.id, { groupId: change.group.id, pairFrom: 4, pairTo: 4 })));
    expect(again.status).toBe(409);
    expect(again.message).toBe('Зміна створює конфлікти в розкладі');
    expect(again.conflicts.map((c) => [c.kind, c.pair, c.message])).toEqual([
      ['TEACHER', 4, `${teacher.shortName} уже призначений на 4 пару в групі ${change.group.code} (зміна ще не опублікована)`],
      ['GROUP', 4, `Група ${change.group.code} на 4 парі вже має іншу зміну (додаткова пара)`],
    ]);

    await api.post(`/admin/changes/${change.id}/confirm`);
    const draft = await api.get<OrderDto>('/admin/orders/draft', { date: DAY });
    expect(draft.items.map((row) => row.pairLabel)).toEqual(['3-4']);
  });

  it('відмовляють, коли зайнята лише друга пара', async () => {
    const busy = must(
      templateLessons(DAY).find((l) => l.pair === 4 && l.teacher && isTeacherFree(world(), l.teacher.id, DAY, 3)),
      'викладач, зайнятий лише на 4 парі',
    );
    const refused = await failure(create(body(must(busy.teacher, 'викладач').id)));
    expect(refused.status).toBe(409);
    expect(refused.conflicts).toEqual([
      {
        kind: 'TEACHER',
        severity: 'HARD',
        message: `${busy.teacher?.shortName ?? ''} уже має 4 пару: група ${busy.group.code} (${busy.discipline.shortName})`,
        lessonIds: [busy.id],
        date: DAY,
        pair: 4,
      },
    ]);
  });

  it('остання пара раніше за першу чи поза розкладом — помилка поля pairTo', async () => {
    const teacher = freeTeacher([3, 4]);
    const reversed = await failure(create(body(teacher.id, { pairTo: 2 })));
    expect(reversed).toMatchObject({ status: 400 });
    expect(reversed.fieldErrors()).toEqual({ pairTo: 'Остання пара не може бути раніше за першу' });
    expect((await failure(create(body(teacher.id, { pairTo: 9 })))).fieldErrors()).toHaveProperty('pairTo');
  });
});

describe('замінник теж відсутній', () => {
  /** Пара `lesson` відсутнього A, яку мав узяти B, а B теж відсутній. */
  async function covered() {
    const lesson = singleLesson();
    const sick = await absent(lesson.teacher.id);
    const substitute = freeTeacher([lesson.pair]);
    const change = await create(lessonBody(lesson, { kind: 'REPLACE_TEACHER', newTeacherId: substitute.id, absenceId: sick.id }));
    const second = await absent(substitute.id);
    return { lesson, sick, substitute, change, second };
  }

  it('пару видно в обох відсутностях з тим самим рішенням, у другій — як замінника', async () => {
    const { lesson, sick, change, second } = await covered();
    const decision = { changeId: change.id, status: 'PENDING_CONFIRMATION', kind: 'REPLACE_TEACHER' };
    expect(await affected(sick)).toEqual([expect.objectContaining({ asSubstitute: false, decision })]);
    const own = (await affected(second)).find((item) => item.asSubstitute);
    expect(own).toMatchObject({ date: DAY, lesson: { id: lesson.id }, decision });
  });

  it('зміна каже assignedTeacherAbsent, панель — SUBSTITUTE_ABSENT; після скасування обидва зникають', async () => {
    const { change, substitute, second } = await covered();
    const read = () => api.get<ChangeDto>(`/admin/changes/${change.id}`);
    expect((await read()).assignedTeacherAbsent).toBe(true);
    expect((await dashboard()).alerts).toContainEqual({
      kind: 'SUBSTITUTE_ABSENT',
      severity: 'ERROR',
      message: `${substitute.shortName} відсутній, але призначений на заміну: ${change.group.code}, ${change.pairFrom} пара. Скасуйте цю зміну й оберіть інше рішення.`,
      link: `/admin/changes?date=${DAY}`,
    });
    await api.delete(`/admin/absences/${second.id}`);
    expect((await read()).assignedTeacherAbsent).toBe(false);
    expect((await dashboard()).alerts.map((a) => a.kind)).not.toContain('SUBSTITUTE_ABSENT');
  });

  it('підтвердити, нагадати, змінити чи погодитися замість нього не можна: 409 з названим викладачем', async () => {
    const { change, substitute } = await covered();
    const expected = { status: 409, message: 'Зміна створює конфлікти в розкладі' };
    const attempts = [
      api.post(`/admin/changes/${change.id}/confirm`),
      api.post(`/admin/changes/${change.id}/request-confirmation`),
      api.put(`/admin/changes/${change.id}`, { reasonCode: 'ABSENT', newRoomId: null, version: change.version }),
      api.post(`/internal/changes/${change.id}/reply`, { teacherId: substitute.id, decision: 'CONFIRM' }),
    ];
    for (const attempt of attempts) {
      const refused = await failure(attempt);
      expect(refused).toMatchObject(expected);
      expect(refused.conflicts).toEqual([
        {
          kind: 'UNAVAILABLE',
          severity: 'HARD',
          message: `${substitute.shortName} відсутній 12.11.2026 на ${change.pairFrom} парі`,
          lessonIds: [],
          date: DAY,
          pair: change.pairFrom,
        },
      ]);
    }
    expect((await api.get<ChangeDto>(`/admin/changes/${change.id}`)).status).toBe('PENDING_CONFIRMATION');
  });

  it('розпорядження з такою заміною не публікується, а причина називає рядок', async () => {
    const lesson = singleLesson();
    const sick = await absent(lesson.teacher.id);
    const substitute = freeTeacher([lesson.pair]);
    const change = await create(lessonBody(lesson, { kind: 'REPLACE_TEACHER', newTeacherId: substitute.id, absenceId: sick.id }));
    await api.post(`/admin/changes/${change.id}/confirm`);
    await absent(substitute.id);
    const draft = await api.get<OrderDto>('/admin/orders/draft', { date: DAY });
    const refused = await failure(api.post(`/admin/orders/${draft.id}/publish`));
    expect(refused).toMatchObject({ status: 409, message: 'Розпорядження не опубліковано: у розкладі є конфлікти.' });
    expect(refused.conflicts.map((c) => c.message)).toEqual([
      `${lesson.group.code}, ${lesson.pair} пара 12.11.2026 — замінник ${substitute.shortName} відсутній.`,
    ]);
    expect((await api.get<ChangeDto>(`/admin/changes/${change.id}`)).status).toBe('CONFIRMED');
  });
});

describe('рішення щодо пари', () => {
  it('зміна аудиторії лишає пару відсутнього без викладача, а іншого рішення не дає, доки її не скасують', async () => {
    const lesson = singleLesson();
    const sick = await absent(lesson.teacher.id);
    const room = must(ROOMS.find((r) => r.id !== lesson.room?.id), 'інша аудиторія');
    const roomChange = await create(lessonBody(lesson, { kind: 'ROOM_CHANGE', newRoomId: room.id, reasonCode: 'OTHER', reasonText: 'Ремонт' }));
    expect((await affected(sick))[0]).toMatchObject({ decision: { changeId: roomChange.id, kind: 'ROOM_CHANGE', status: 'CONFIRMED' } });
    expect(await dashboard()).toMatchObject({ uncoveredLessons: 1, undecidedLessons: 1 });

    const cover = lessonBody(lesson, { kind: 'REPLACE_TEACHER', newTeacherId: freeTeacher([lesson.pair]).id, absenceId: sick.id });
    const refused = await failure(create(cover));
    expect(refused).toMatchObject({
      status: 409,
      message:
        'Для цього заняття вже є рішення: заміна аудиторії («Підтверджено»). Вона не замінює викладача: скасуйте її, а потрібну аудиторію вкажіть у новому рішенні.',
    });
    await api.delete(`/admin/changes/${roomChange.id}`);
    await create(cover);
    expect(await dashboard()).toMatchObject({ uncoveredLessons: 0, undecidedLessons: 0, pending: 1 });
  });

  it('перестановка вирішує й про пару, яку переставили; скасована — ні', async () => {
    const lessons = templateLessons(DAY);
    const [own, moved] = must(
      lessons
        .filter((l) => l.subgroup === 0 && l.teacher)
        .flatMap((l) =>
          lessons
            .filter((later) => later.group.id === l.group.id && later.subgroup === 0 && later.pair > l.pair && later.teacher && later.teacher.id !== l.teacher?.id)
            .filter((later) => isTeacherFree(world(), later.teacher?.id ?? '', DAY, l.pair))
            .map((later) => [l, later] as const),
        )[0],
      'пара, яку можна переставити',
    );
    const swap = await create(lessonBody(own, { kind: 'SWAP', swapLessonId: moved.id }));
    const sick = await absent(must(moved.teacher, 'викладач').id);
    const decisionOf = async () => (await affected(sick)).find((item) => item.lesson.id === moved.id)?.decision ?? null;
    expect(await decisionOf()).toMatchObject({ changeId: swap.id, kind: 'SWAP' });
    await api.delete(`/admin/changes/${swap.id}`);
    expect(await decisionOf()).toBeNull();
  });

  it('спитати ще раз після відмови не можна, коли пару вже вирішили інакше', async () => {
    const lesson = singleLesson();
    const teacher = freeTeacher([lesson.pair]);
    const asked = await create(lessonBody(lesson, { kind: 'REPLACE_TEACHER', newTeacherId: teacher.id }));
    await api.post(`/internal/changes/${asked.id}/reply`, { teacherId: teacher.id, decision: 'DECLINE' });
    await create(lessonBody(lesson, { kind: 'CANCEL' }));
    expect(await failure(api.post(`/admin/changes/${asked.id}/request-confirmation`))).toMatchObject({
      status: 409,
      message: 'Для цього заняття вже є рішення: пари не буде («Підтверджено»). Скасуйте його, щоб обрати інше.',
    });
  });

  it('переставити можна лише пару тієї ж групи — 422 SWAP_INVALID', async () => {
    const lesson = singleLesson();
    const foreign = must(templateLessons(DAY).find((l) => l.group.id !== lesson.group.id && l.pair > lesson.pair), 'пара іншої групи');
    expect(await failure(create(lessonBody(lesson, { kind: 'SWAP', swapLessonId: foreign.id })))).toMatchObject({ status: 422, code: 'SWAP_INVALID' });
  });

  it('відсутність має бути чинною, цього викладача й на цю пару', async () => {
    const lesson = singleLesson();
    const other = freeTeacher([lesson.pair]);
    const cancel = (absenceId: string) => failure(create(lessonBody(lesson, { kind: 'CANCEL', absenceId })));
    expect((await cancel('00000000-0000-4000-8000-000000000000')).fieldErrors()).toEqual({ absenceId: 'Відсутність не знайдено.' });
    expect(await cancel((await absent(other.id)).id)).toMatchObject({ status: 422, code: 'ABSENCE_MISMATCH' });
    const elsewhere = await absent(lesson.teacher.id, [lesson.pair === 8 ? 7 : 8]);
    expect(await cancel(elsewhere.id)).toMatchObject({ status: 422, code: 'ABSENCE_MISMATCH' });
    await api.delete(`/admin/absences/${elsewhere.id}`);
    expect(await cancel(elsewhere.id)).toMatchObject({ status: 422, code: 'ABSENCE_CANCELLED' });
  });

  it('«заміна викладача» на нього самого — 422, а іншу дисципліну він провести може: пара лишається без вирішення', async () => {
    const lesson = singleLesson();
    const teacherId = lesson.teacher.id;
    expect(await failure(create(lessonBody(lesson, { kind: 'REPLACE_TEACHER', newTeacherId: teacherId })))).toMatchObject({
      status: 422,
      code: 'CHANGE_SAME_TEACHER',
    });
    const discipline = must(DISCIPLINES.find((d) => d.id !== lesson.discipline.id), 'інша дисципліна');
    await create(lessonBody(lesson, { kind: 'REPLACE_DISCIPLINE', newTeacherId: teacherId, newDisciplineId: discipline.id, reasonCode: 'MUTUAL' }));
    await absent(teacherId);
    expect(await dashboard()).toMatchObject({ uncoveredLessons: 1 });
  });
});

describe('відсутність', () => {
  /** Викладач із парами в групах на двох різних парах дня й рішенням «пари не буде» на кожну. */
  async function twoDecisions() {
    const lessons = templateLessons(DAY);
    const first = must(
      lessons.find((l) => l.teacher && lessons.some((other) => other.teacher?.id === l.teacher?.id && other.pair > l.pair)),
      'викладач з двома парами',
    );
    const second = must(lessons.find((l) => l.teacher?.id === first.teacher?.id && l.pair > first.pair), 'друга пара');
    const absence = await absent(must(first.teacher, 'викладач').id);
    const cancel = (lesson: LessonView) => create(lessonBody(lesson, { kind: 'CANCEL', absenceId: absence.id }));
    return { absence, first, kept: await cancel(first), dropped: await cancel(second) };
  }

  const update = (absence: AbsenceDto, rest: Record<string, unknown>) =>
    api.put<AbsenceDto>(`/admin/absences/${absence.id}`, {
      teacherId: absence.teacher.id,
      dateFrom: absence.dateFrom,
      dateTo: absence.dateTo,
      pairs: absence.pairs,
      reasonCategory: absence.reasonCategory,
      ...rest,
    });

  it('без version — 400; скорочена відсутність скасовує рішення про пари поза нею', async () => {
    const { absence, first, kept, dropped } = await twoDecisions();
    const refused = await failure(update(absence, {}));
    expect(refused.status).toBe(400);
    expect(refused.fieldErrors()).toEqual({ version: 'Вкажіть версію відсутності (поле version з відповіді).' });

    await update(absence, { pairs: [first.pair], version: absence.version });
    const status = async (id: string) => (await api.get<ChangeDto>(`/admin/changes/${id}`)).status;
    expect(await status(kept.id)).toBe('CONFIRMED');
    expect(await status(dropped.id)).toBe('CANCELLED');
    expect((await api.get<ChangeDto>(`/admin/changes/${dropped.id}`)).history.at(-1)?.comment).toBe('Пара більше не входить у відсутність');
  });

  it('друге скасування — без помилки, а скасовану відсутність можна прочитати', async () => {
    const { absence } = await twoDecisions();
    await api.delete(`/admin/absences/${absence.id}`);
    await expect(api.delete(`/admin/absences/${absence.id}`)).resolves.toBeUndefined();
    expect((await api.get<AbsenceDto>(`/admin/absences/${absence.id}`)).status).toBe('CANCELLED');
  });
});

describe('«Пари не буде» для підгрупи', () => {
  const cancelText = (lesson: LessonView) => {
    const cancel = must(optionsFor(world(), DAY, lesson).options.find((option) => option.kind === 'CANCEL'), 'варіант «Пари не буде»');
    return [...cancel.reasons, ...cancel.warnings].filter((text) => text !== 'Заняття онлайн').join('; ');
  };

  it('пояснення говорить про підгрупу, а для всієї групи — про групу', () => {
    const lessons = templateLessons(DAY);
    const half = must(lessons.find((lesson) => lesson.subgroup > 0), 'пара підгрупи');
    const whole = must(lessons.find((lesson) => lesson.subgroup === 0), 'пара всієї групи');
    expect(cancelText(half)).toMatch(/підгруп/);
    expect(cancelText(whole)).toMatch(/груп/);
    expect(cancelText(whole)).not.toMatch(/підгруп/);
  });
});
