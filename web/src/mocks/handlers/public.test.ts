import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import type { ApiError } from '@/api/errors';
import type {
  AcceptInviteResponse,
  BellsDto,
  ChangeDto,
  InviteInfoDto,
  LessonView,
  PublicChangesDto,
  PublicGroupDto,
  PublicMetaDto,
  ScheduleDto,
  SettingsDto,
  TeacherRef,
} from '@/api/types';
import { bellSlots, groupNamed, lessonsOn, roomNamed, teacherNamed } from '../fixtures';
import { resetMockStores } from '../store';
import { applyChanges } from './admin-daily/change-effects';
import { world } from './admin-daily/state';
import { orderNumberFor } from './public';

const get = <T>(path: string, query?: Record<string, string | number>) => api.get<T>(path, query, { auth: false });
/** Запит персоналу: мок вважає «увійшов» будь-який Bearer (core перевіряє ще й підпис і роль). */
const getAsStaff = <T>(path: string, query?: Record<string, string | number>) =>
  api.get<T>(path, query, { auth: false, headers: { Authorization: 'Bearer staff-token' } });
const failure = (promise: Promise<unknown>) => promise.then(() => null, (e: unknown) => e as ApiError);

function at(instant: string): void {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(instant));
}

afterEach(() => {
  vi.useRealTimers();
});

/** Кожен викладач і кожна звичайна аудиторія — не більше одного заняття на пару (крім потоків і спортзалу). */
function expectNoClashes(lessons: LessonView[]): void {
  const active = lessons.filter((l) => l.kind !== 'CANCELLED');
  const seen = new Map<string, LessonView>();
  for (const lesson of active) {
    if (!lesson.teacher) continue;
    const key = `${lesson.teacher.id}|${lesson.pair}`;
    const other = seen.get(key);
    // потік: той самий викладач, дисципліна й аудиторія в кількох груп — це не конфлікт
    if (other && !(other.discipline.id === lesson.discipline.id && other.room?.id === lesson.room?.id)) {
      throw new Error(`Викладач ${lesson.teacher.shortName} двічі на ${lesson.pair} парі: ${other.group.code} і ${lesson.group.code}`);
    }
    seen.set(key, lesson);
  }
}

describe('довідники', () => {
  it('групи — у порядку друкованого розкладу, з курсом, спеціальністю і зміною', async () => {
    const groups = await get<PublicGroupDto[]>('/public/groups');
    expect(groups).toHaveLength(56);
    expect(groups[0]).toMatchObject({ code: '1ЕА1', course: 1, shift: 1 });
    expect(groups.find((g) => g.code === '4КІ1')).toMatchObject({
      specialty: { letters: 'КІ', name: 'Компʼютерна інженерія' },
      department: 'Компʼютерне відділення',
    });
    expect(groups.map((g) => g.course)).toEqual([...groups.map((g) => g.course)].sort((a, b) => a - b));
  });
});

describe('GET /api/public/bells', () => {
  it('без дати — сьогодні й активні профілі, з датою — дзвінки того дня (ISO день тижня, вихідні порожні)', async () => {
    at('2026-11-09T08:00:00Z');
    const all = await get<BellsDto>('/public/bells');
    expect(all).toMatchObject({ date: '2026-11-09', weekday: 1, studyDay: true });
    expect(all.profiles?.map((p) => p.name)).toEqual(['2 зміни, 60 хв']);
    const friday = await get<BellsDto>('/public/bells', { date: '2026-11-13' });
    expect(friday.slots).toHaveLength(6);
    expect(friday.slots[3]).toEqual({ pair: 4, startsAt: '12:20', endsAt: '13:20' });
    expect(friday.profiles).toBeNull();
    const saturday = await get<BellsDto>('/public/bells', { date: '2026-11-14' });
    expect(saturday).toMatchObject({ weekday: 6, studyDay: false, slots: [] });
    expect((await failure(get('/public/bells', { date: '14.11.2026' })))?.status).toBe(400);
  });
});

describe('розпорядження №35 (19.10.2026)', () => {
  it('у розкладі 4КІ1 СТП Кренціна замінено на НДЕКСМ Непийводи в 6 аудиторії («Зв.зам.»)', async () => {
    at('2026-11-09T08:00:00Z');
    // 19.10 — давніше за тиждень: архів бачить персонал
    const schedule = await getAsStaff<ScheduleDto>(`/public/schedule/group/${groupNamed('4КІ1').id}`, { from: '2026-10-19', to: '2026-10-23' });
    const monday = schedule.days[0];
    expect(monday).toMatchObject({ date: '2026-10-19', parity: 'DENOMINATOR', weekdayLabel: 'ПОНЕДІЛОК' });
    const second = monday?.lessons.find((l) => l.pair === 2);
    expect(second).toMatchObject({
      kind: 'SUBSTITUTED',
      discipline: { shortName: 'НДЕКСМ' },
      teacher: { id: teacherNamed('Непийвода').id },
      room: { id: roomNamed('6').id },
      original: { discipline: { shortName: 'СТП' }, teacher: { id: teacherNamed('Кренцін').id } },
      reasonText: 'Зв.зам.',
    });
    // заміщений викладач бачить цю пару у своєму розкладі як заміну
    const krentsin = await getAsStaff<ScheduleDto>(`/public/schedule/teacher/${teacherNamed('Кренцін').id}`, { from: '2026-10-19', to: '2026-10-19' });
    expect(krentsin.days[0]?.lessons.find((l) => l.group.code === '4КІ1' && l.pair === 2)?.kind).toBe('SUBSTITUTED');
  });

  it('заміни на дату — рядки розпорядження за курсом і кодом групи', async () => {
    at('2026-11-09T08:00:00Z');
    const changes = await getAsStaff<PublicChangesDto>('/public/changes', { date: '2026-10-19' });
    expect(changes.order).toMatchObject({ number: 35 });
    expect(changes.weekdayLabel).toBe('ПОНЕДІЛОК');
    expect(changes.groups.map((g) => g.group.code)).toEqual(['1КІ2', '1ТК1', '4КІ1']);
    expect(changes.groups[0]?.items[0]).toEqual({
      pairLabel: '2',
      rowType: 'REPLACEMENT',
      from: { discipline: 'Ін.мова', teacher: 'Крисак Л.' },
      reasonText: 'Відп.',
      to: { discipline: 'Ін.мова', teacher: 'Прокопчук' },
      room: '110',
      subgroupNote: '1 підгрупа',
      orderNumber: 35,
      previousRoom: null,
    });
    expect(changes.groups[1]?.items[0]).toMatchObject({ rowType: 'CANCELLATION', to: {}, room: null, reasonText: 'Відп.' });
  });

  it('номер розпорядження — порядковий навчальний день семестру', () => {
    expect(orderNumberFor('2026-09-01')).toBe(1);
    expect(orderNumberFor('2026-10-19')).toBe(35);
  });
});

describe('демо-зміни навколо «сьогодні»', () => {
  it('сьогодні розпорядження вже опубліковано, зміни без конфліктів', async () => {
    at('2026-11-09T08:00:00Z'); // понеділок, 10:00 у Києві
    const changes = await get<PublicChangesDto>('/public/changes', { date: '2026-11-09' });
    expect(changes.order).toMatchObject({ number: orderNumberFor('2026-11-09') });
    expect(changes.groups.length).toBeGreaterThanOrEqual(3);
    const kinds = changes.groups.flatMap((g) => g.items.map((i) => i.rowType));
    expect(kinds).toEqual(expect.arrayContaining(['REPLACEMENT', 'CANCELLATION', 'ROOM_CHANGE']));

    for (const code of changes.groups.map((g) => g.group.code)) {
      const schedule = await get<ScheduleDto>(`/public/schedule/group/${groupNamed(code).id}`, { from: '2026-11-09', to: '2026-11-09' });
      expect(schedule.days[0]?.lessons.some((l) => l.kind !== 'REGULAR'), code).toBe(true);
    }
  });

  it('новий викладач чи аудиторія заміни вільні в ту пару', async () => {
    at('2026-11-09T13:00:00Z'); // 15:00 — розпорядження на завтра теж опубліковане
    for (const date of ['2026-11-09', '2026-11-10']) {
      const changes = await get<PublicChangesDto>('/public/changes', { date });
      expect(changes.groups.length, date).toBeGreaterThan(0);
      for (const { group } of changes.groups) {
        const day = (await get<ScheduleDto>(`/public/schedule/group/${group.id}`, { from: date, to: date })).days[0];
        for (const lesson of day?.lessons.filter((l) => l.kind === 'SUBSTITUTED' || l.kind === 'ADDITIONAL') ?? []) {
          if (!lesson.teacher) continue;
          const teacherDay = (await get<ScheduleDto>(`/public/schedule/teacher/${lesson.teacher.id}`, { from: date, to: date })).days[0];
          const sameSlot = (teacherDay?.lessons ?? []).filter((l) => l.teacher?.id === lesson.teacher?.id);
          expect(() => expectNoClashes(sameSlot), `${date} ${group.code} ${lesson.pair}`).not.toThrow();
        }
      }
    }
  });

  it('розпорядження на завтра стає публічним о 14:20 напередодні', async () => {
    at('2026-11-09T10:00:00Z'); // 12:00 у Києві
    expect((await get<PublicChangesDto>('/public/changes', { date: '2026-11-10' })).order).toBeNull();
    at('2026-11-09T12:30:00Z'); // 14:30 у Києві
    const tomorrow = await get<PublicChangesDto>('/public/changes', { date: '2026-11-10' });
    expect(tomorrow.order?.publishedAt).toBe('2026-11-09T12:20:00.000Z');
    expect(tomorrow.groups.length).toBeGreaterThan(0);
  });

  it('у день без змін — порожньо і без розпорядження', async () => {
    at('2026-11-09T08:00:00Z');
    expect(await get<PublicChangesDto>('/public/changes', { date: '2026-11-04' })).toMatchObject({ order: null, groups: [] });
  });
});

describe('архів лише для персоналу (publicHistoryFrom)', () => {
  // четвер, 12.11.2026: типово 7 днів — гостю відкрито з 05.11, розклад — з понеділка 02.11
  it('гість: заміни з межі й майбутні — так, день перед межею — 404 з межею в тілі; персонал — без межі', async () => {
    at('2026-11-12T08:00:00Z');
    expect((await get<PublicMetaDto>('/public/meta')).publicHistoryFrom).toBe('2026-11-05');
    expect(await get<PublicChangesDto>('/public/changes', { date: '2026-11-05' })).toMatchObject({ date: '2026-11-05' });
    expect(await get<PublicChangesDto>('/public/changes', { date: '2026-11-20' })).toMatchObject({ date: '2026-11-20' });
    const before = await failure(get('/public/changes', { date: '2026-11-04' }));
    expect(before).toMatchObject({ status: 404, type: 'urn:rozklad:problem:history-not-public', code: 'HISTORY_NOT_PUBLIC', publicHistoryFrom: '2026-11-05' });
    expect(before?.isHistoryNotPublic).toBe(true);
    expect(await getAsStaff<PublicChangesDto>('/public/changes', { date: '2026-10-19' })).toMatchObject({ order: { number: 35 } });
  });

  it('гість: розклад цілими тижнями з понеділка тижня межі; давніший — 404, персоналу — так', async () => {
    at('2026-11-12T08:00:00Z');
    const id = groupNamed('4КІ1').id;
    expect((await get<ScheduleDto>(`/public/schedule/group/${id}`, { from: '2026-11-02', to: '2026-11-06' })).from).toBe('2026-11-02');
    expect((await failure(get(`/public/schedule/group/${id}`, { from: '2026-11-01', to: '2026-11-06' })))?.isHistoryNotPublic).toBe(true);
    expect((await failure(get(`/public/schedule/group/${id}`, { from: '2026-10-26', to: '2026-10-30' })))?.isHistoryNotPublic).toBe(true);
    expect((await getAsStaff<ScheduleDto>(`/public/schedule/group/${id}`, { from: '2026-10-26', to: '2026-10-30' })).days).toHaveLength(5);
  });

  it('межа йде за налаштуванням: 0 днів — лише від сьогодні', async () => {
    at('2026-11-12T08:00:00Z');
    const settings = await api.get<SettingsDto>('/admin/settings');
    expect(settings.changesHistoryDays).toBe(7);
    await api.put('/admin/settings', { ...settings, changesHistoryDays: 0 });
    expect((await get<PublicMetaDto>('/public/meta')).publicHistoryFrom).toBe('2026-11-12');
    expect((await failure(get('/public/changes', { date: '2026-11-11' })))?.publicHistoryFrom).toBe('2026-11-12');
    expect(await get<PublicChangesDto>('/public/changes', { date: '2026-11-12' })).toMatchObject({ date: '2026-11-12' });
  });

  it('налаштування: 0..365 днів, поза межами — помилка поля; без поля (старий клієнт) — лишається збережене', async () => {
    const settings = await api.get<SettingsDto>('/admin/settings');
    for (const days of [-1, 366, 1.5]) {
      const error = await failure(api.put('/admin/settings', { ...settings, changesHistoryDays: days }));
      expect(error?.fieldErrors()).toEqual({ changesHistoryDays: 'Від 0 до 365 днів' });
    }
    const saved = await api.put<SettingsDto>('/admin/settings', { ...settings, changesHistoryDays: 365 });
    expect(saved.changesHistoryDays).toBe(365);
    const { changesHistoryDays, ...oldClient } = saved;
    expect(changesHistoryDays).toBe(365);
    const kept = await api.put<SettingsDto>('/admin/settings', oldClient);
    expect(kept.changesHistoryDays).toBe(365);
    // genfix §3.4: найбільше пар на день у викладача — 1..8, типово 4; без поля в PUT лишається збережене
    expect(kept.teacherMaxPairsPerDay).toBe(4);
    const tooMany = await failure(api.put('/admin/settings', { ...kept, teacherMaxPairsPerDay: 9 }));
    expect(tooMany?.fieldErrors()).toEqual({ teacherMaxPairsPerDay: 'Від 1 до 8 пар' });
    const six = await api.put<SettingsDto>('/admin/settings', { ...kept, teacherMaxPairsPerDay: 6 });
    const { teacherMaxPairsPerDay: _omit, ...withoutLimit } = six;
    expect((await api.put<SettingsDto>('/admin/settings', withoutLimit)).teacherMaxPairsPerDay).toBe(6);
    // власник, 15.11.2026: найбільше пар у пʼятницю — 1..8, типово 3; без поля в PUT лишається збережене
    expect(six.fridayMaxPairs).toBe(3);
    const fridayTooMany = await failure(api.put('/admin/settings', { ...six, fridayMaxPairs: 0 }));
    expect(fridayTooMany?.fieldErrors()).toEqual({ fridayMaxPairs: 'Від 1 до 8 пар' });
    const four = await api.put<SettingsDto>('/admin/settings', { ...six, version: (await api.get<SettingsDto>('/admin/settings')).version, fridayMaxPairs: 4 });
    expect(four.fridayMaxPairs).toBe(4);
    const { fridayMaxPairs: _friday, ...withoutFriday } = four;
    expect((await api.put<SettingsDto>('/admin/settings', withoutFriday)).fridayMaxPairs).toBe(4);
  });
});

describe('помилки розкладу', () => {
  it('400 на поганий період, 404 на невідомий тип чи власника', async () => {
    const id = groupNamed('4КІ1').id;
    expect((await failure(get(`/public/schedule/group/${id}`, { from: '2026-11-01', to: '2026-12-15' })))?.status).toBe(400);
    expect((await failure(get(`/public/schedule/group/${id}`)))?.status).toBe(400);
    expect((await failure(get(`/public/schedule/building/${id}`, { from: '2026-11-09', to: '2026-11-13' })))?.status).toBe(404);
    expect((await failure(get('/public/schedule/group/00000000-0000-4000-8000-000000000000', { from: '2026-11-09', to: '2026-11-13' })))?.status).toBe(404);
    expect((await failure(get('/public/changes')))?.status).toBe(400);
  });
});

describe('GET /api/public/ics', () => {
  it('календар групи: VTIMEZONE Києва, події з TZID, рядки не довші за 75 байтів', async () => {
    at('2026-11-09T08:00:00Z');
    const text = await api.get<string>(`/public/ics/group/${groupNamed('4КІ1').id}.ics`, undefined, { auth: false, responseType: 'text' });
    expect(text.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
    expect(text).toContain('X-WR-CALNAME:Розклад 4КІ1');
    expect(text).toContain('TZID:Europe/Kyiv');
    // гостю — з понеділка тижня межі (09.11 мінус 7 днів → тиждень 02.11), без давніших подій
    expect(text).toMatch(/DTSTART;TZID=Europe\/Kyiv:2026110\dT/);
    expect(text).not.toMatch(/DTSTART;TZID=Europe\/Kyiv:202610/);
    const encoder = new TextEncoder();
    for (const line of text.split('\r\n')) expect(encoder.encode(line).length).toBeLessThanOrEqual(75);
    // персоналу — увесь семестр
    const staff = await api.get<string>(`/public/ics/group/${groupNamed('4КІ1').id}.ics`, undefined, {
      auth: false,
      responseType: 'text',
      headers: { Authorization: 'Bearer staff-token' },
    });
    expect(staff).toMatch(/DTSTART;TZID=Europe\/Kyiv:20261019T094000/);
    expect((await failure(api.get(`/public/ics/room/${roomNamed('6').id}.ics`, undefined, { auth: false, responseType: 'text' })))?.status).toBe(404);
  });
});

describe('GET /api/public/ics?subgroup=', () => {
  it('пари всієї групи й лише цієї підгрупи; неправильний номер — 400', async () => {
    at('2026-11-09T08:00:00Z');
    const path = `/public/ics/group/${groupNamed('4КІ1').id}.ics`;
    const calendar = (subgroup?: number) => api.get<string>(path, { subgroup }, { auth: false, responseType: 'text' });
    const [whole, first] = [await calendar(), await calendar(1)];
    expect(whole).toContain('2 підгрупа');
    expect(first).toContain('1 підгрупа');
    expect(first).not.toContain('2 підгрупа');
    expect(first.split('BEGIN:VEVENT').length).toBeLessThan(whole.split('BEGIN:VEVENT').length);
    expect((await failure(calendar(0)))?.status).toBe(400);
  });
});

describe('запрошення', () => {
  it('чинне запрошення приймається один раз; логін перевіряється', async () => {
    expect(await get<InviteInfoDto>('/public/invites/demo')).toMatchObject({ valid: true, teacherName: 'Колесник А.' });

    const invalid = await failure(api.post('/public/invites/demo/accept', { username: 'Ab', password: 'short' }, { auth: false }));
    expect(invalid?.status).toBe(400);
    expect(Object.keys(invalid?.fieldErrors() ?? {})).toEqual(['password', 'username']);

    const noSymbol = await failure(api.post('/public/invites/demo/accept', { username: 'kolesnyk', password: 'Kvitucha2026' }, { auth: false }));
    expect(noSymbol?.fieldErrors()).toEqual({ password: 'Додайте в пароль хоча б один символ, наприклад - ! _ або №.' });

    const taken = await failure(api.post('/public/invites/demo/accept', { username: 'krentsin', password: 'very-secret-1' }, { auth: false }));
    expect(taken?.status).toBe(409);
    expect(taken?.fieldErrors()).toEqual({ username: 'Цей логін уже зайнятий — оберіть інший' });

    const created = await api.post<AcceptInviteResponse>('/public/invites/demo/accept', { username: 'kolesnyk', password: 'very-secret-1' }, { auth: false });
    expect(created).toEqual({ username: 'kolesnyk' });
    expect((await get<InviteInfoDto>('/public/invites/demo')).valid).toBe(false);
    expect((await failure(api.post('/public/invites/demo/accept', { username: 'kolesnyk2', password: 'very-secret-1' }, { auth: false })))?.status).toBe(410);
  });

  it('прострочене — 410, невідоме — 404', async () => {
    expect((await get<InviteInfoDto>('/public/invites/demo-expired')).valid).toBe(false);
    expect((await failure(api.post('/public/invites/demo-expired/accept', { username: 'palamarchuk', password: 'very-secret-1' }, { auth: false })))?.status).toBe(410);
    expect((await failure(get('/public/invites/no-such-token')))?.status).toBe(404);
  });
});

describe('«Вичит.» знімає пізніші пари дисципліни до кінця семестру (як core FinishedDisciplineLessons)', () => {
  const eng = { id: 'd-eng', shortName: 'Ін.мова', name: 'Іноземна мова', color: null };
  const ek = { id: 'd-ek', shortName: 'Ек', name: 'Економіка', color: null };
  const group = { id: 'g-1', code: '4КІ1', course: 4 };
  const lesson = (id: string, patch: Partial<LessonView> = {}): LessonView =>
    ({
      id,
      pair: 2,
      startsAt: '09:40',
      endsAt: '11:00',
      discipline: eng,
      teacher: null,
      room: null,
      group,
      subgroup: 0,
      kind: 'REGULAR',
      online: false,
      original: null,
      reasonText: null,
      changeId: null,
      ...patch,
    });
  const finished = (patch: Partial<ChangeDto> = {}): ChangeDto =>
    ({
      id: 'c-finished',
      kind: 'DISCIPLINE_FINISHED',
      status: 'APPLIED',
      date: '2026-11-09',
      pairFrom: 2,
      pairTo: 2,
      group,
      subgroup: 0,
      original: { discipline: eng, teacher: null, room: null },
      new: { discipline: null, teacher: null, room: null },
      printedReason: 'Вичит.',
      ...patch,
    }) as ChangeDto;
  const kinds = (lessons: LessonView[]) => lessons.map((l) => [l.id, l.kind, l.reasonText, l.changeId]);

  it('пізніша пара тієї ж групи й дисципліни — CANCELLED «Вичит.» з changeId зміни; інші пари не чіпає', () => {
    const later = [
      lesson('eng'),
      lesson('eng-sub2', { subgroup: 2, pair: 3 }),
      lesson('ek', { discipline: ek, pair: 4 }),
      lesson('other-group', { group: { ...group, id: 'g-2', code: '4КІ2' } }),
      // пару вже взяла зміна свого дня — розпорядження на день іде перед «Вичит.»
      lesson('decided', { pair: 5, kind: 'SUBSTITUTED', changeId: 'c-day' }),
    ];
    expect(kinds(applyChanges('2026-11-16', later, [], [finished()]))).toEqual([
      ['eng', 'CANCELLED', 'Вичит.', 'c-finished'],
      ['eng-sub2', 'CANCELLED', 'Вичит.', 'c-finished'],
      ['ek', 'REGULAR', null, null],
      ['other-group', 'REGULAR', null, null],
      ['decided', 'SUBSTITUTED', null, 'c-day'],
    ]);
  });

  it('лише пізніші дати того самого семестру, лише опубліковані, для підгрупи — лише її пари', () => {
    const later = [lesson('sub1', { subgroup: 1 }), lesson('sub2', { subgroup: 2, pair: 3 })];
    // «Вичит.» пари 1 підгрупи знімає лише пари 1 підгрупи
    expect(kinds(applyChanges('2026-11-16', later, [], [finished({ subgroup: 1 })])).map((row) => row[1])).toEqual(['CANCELLED', 'REGULAR']);
    // той самий день (core: date > дата зміни), ще не опублікована, наступний семестр — без змін
    expect(applyChanges('2026-11-09', later, [], [finished()]).every((l) => l.kind === 'REGULAR')).toBe(true);
    expect(applyChanges('2026-11-16', later, [], [finished({ status: 'CONFIRMED' })]).every((l) => l.kind === 'REGULAR')).toBe(true);
    expect(applyChanges('2027-02-01', later, [], [finished()]).every((l) => l.kind === 'REGULAR')).toBe(true);
  });
});

describe('зміна на кілька пар — заняття на кожну пару з її дзвінками (як core ChangeEffectPlanner)', () => {
  // ДЕМО: понеділок 09.11.2026, 4КІ1
  const DAY = '2026-11-09';
  const own = lessonsOn(DAY).filter((l) => l.group.code === '4КІ1');
  const group = (own[0] as LessonView).group;
  const several = (patch: Partial<ChangeDto>): ChangeDto =>
    ({
      id: 'c-range',
      status: 'APPLIED',
      date: DAY,
      pairFrom: 3,
      pairTo: 4,
      group,
      subgroup: 0,
      original: { discipline: null, teacher: null, room: null },
      new: { discipline: own[0]?.discipline ?? null, teacher: own[0]?.teacher ?? null, room: null },
      ...patch,
    }) as ChangeDto;
  const bells = new Map(bellSlots(1).map((slot) => [slot.pair, [slot.startsAt, slot.endsAt]]));

  it('додаткові 3–4 пари: два заняття, кожне зі своїм часом і id', () => {
    const added = applyChanges(DAY, [], [several({ kind: 'ADDITIONAL' })]);
    expect(added.map((l) => [l.pair, l.kind, l.startsAt, l.endsAt])).toEqual([
      [3, 'ADDITIONAL', ...(bells.get(3) ?? [])],
      [4, 'ADDITIONAL', ...(bells.get(4) ?? [])],
    ]);
    expect(new Set(added.map((l) => l.id)).size).toBe(2);
    expect(added.every((l) => l.changeId === 'c-range')).toBe(true);
  });

  it('блок забирає всі пари групи в діапазоні й ставить свою на кожну; інші групи й пари не чіпає', () => {
    const lessons = lessonsOn(DAY);
    const covered = own.map((l) => l.pair);
    const span = { pairFrom: Math.min(...covered), pairTo: Math.max(...covered) };
    const day = applyChanges(DAY, [...lessons], [several({ kind: 'BLOCK', ...span })]);
    const ofGroup = day.filter((l) => l.group.id === group.id);
    expect(ofGroup.map((l) => [l.pair, l.kind, l.startsAt])).toEqual(
      Array.from({ length: span.pairTo - span.pairFrom + 1 }, (_, i) => span.pairFrom + i).map((pair) => [pair, 'BLOCK', bells.get(pair)?.[0]]),
    );
    expect(day.length - ofGroup.length).toBe(lessons.length - own.length);
  });
});

it('обʼєднання підгруп: ознаку `mergedSubgroups` має лише пара, яку воно поставило', async () => {
  at('2026-11-09T05:40:00Z');
  resetMockStores();
  const day = { from: '2026-11-09', to: '2026-11-09' };
  const lessonsOf = async (groupId: string) => (await get<ScheduleDto>(`/public/schedule/group/${groupId}`, day)).days.flatMap((d) => d.lessons);
  for (const group of await get<PublicGroupDto[]>('/public/groups')) {
    const lessons = (await lessonsOf(group.id)).filter((l) => l.kind === 'REGULAR' && l.pair >= 3);
    const first = lessons.find((l) => l.subgroup === 1 && lessons.some((other) => other.pair === l.pair && other.subgroup === 2));
    const second = lessons.find((l) => l.pair === first?.pair && l.subgroup === 2);
    if (!first || !second) continue;
    const created = await api.post<ChangeDto>('/admin/changes', {
      kind: 'MERGE_SUBGROUPS',
      date: day.from,
      pairFrom: first.pair,
      groupId: group.id,
      originalLessonId: first.id,
      swapLessonId: second.id,
      reasonCode: 'MUTUAL',
    });
    const stored = world().changes.get(created.id);
    if (!stored) throw new Error('Мок не зберіг зміну');
    world().changes.set(created.id, { ...stored, status: 'APPLIED' });
    const after = await lessonsOf(group.id);
    expect(after.filter((l) => l.mergedSubgroups)).toEqual([expect.objectContaining({ pair: first.pair, subgroup: 0, kind: 'SUBSTITUTED', changeId: created.id })]);
    expect(after.filter((l) => l.changeId !== created.id).every((l) => !('mergedSubgroups' in l))).toBe(true);

    // спільну пару віддали іншому викладачу: вона й далі для обох підгруп
    const other = (await get<TeacherRef[]>('/public/teachers')).find((t) => t.id !== first.teacher?.id && t.id !== second.teacher?.id)!;
    const handedOver = {
      ...created,
      id: 'handed-over',
      kind: 'REPLACE_TEACHER' as const,
      status: 'APPLIED' as const,
      subgroup: 0,
      originalLessonId: after.find((l) => l.mergedSubgroups)!.id,
      swapLessonId: null,
      original: { discipline: first.discipline, teacher: first.teacher, room: first.room },
      new: { discipline: null, teacher: other, room: null },
    };
    world().changes.set(handedOver.id, handedOver);
    expect((await lessonsOf(group.id)).filter((l) => l.mergedSubgroups)).toEqual([
      expect.objectContaining({ pair: first.pair, subgroup: 0, teacher: expect.objectContaining({ id: other.id }), changeId: handedOver.id }),
    ]);
    resetMockStores();
    return;
  }
  throw new Error('У демо-даних має бути пара, яку ведуть дві підгрупи');
});
