import { describe, expect, it } from 'vitest';
import type { DayDto, LessonView, PracticeDto, ScheduleDto } from '@/api/types';
import { bellColumns, breakAfter } from '../bells/bells-columns';
import { coursesIn, dominantReason, filterChangeGroups, myTargets, parseCourses, sameTeacher, type ChangeGroup } from '../changes/changes-filter';
import { kyivClock } from '@/lib/date';
import { parseSubgroup } from '@/lib/subgroup';
import { parseView, resolveHomeDate, resolveScheduleDate, studyWeek } from './schedule-params';
import {
  activePairs,
  changeSummary,
  changedLessons,
  dayShareText,
  filterBySubgroup,
  mainDisciplines,
  ownRoomOf,
  phoneLine,
  roomDisciplinesLine,
  reasonHint,
  roomDetails,
  roomOccupancy,
  semesterWeekOf,
  subgroupsIn,
  withoutOwnRoom,
} from './schedule-utils';

const ref = (id: string) => ({ id, shortName: id, name: `${id} повна`, color: null });
const teacher = (name: string) => ({ id: name, shortName: name, displayName: name });

function lesson(overrides: Partial<LessonView>): LessonView {
  return {
    id: crypto.randomUUID(),
    pair: 1,
    startsAt: '08:30',
    endsAt: '09:30',
    discipline: ref('КМ'),
    teacher: teacher('Колесник'),
    room: { id: 'r14', name: '14', type: 'CLASSROOM' },
    group: { id: 'g', code: '4КІ1', course: 4 },
    subgroup: 0,
    kind: 'REGULAR',
    online: false,
    original: null,
    reasonText: null,
    changeId: null,
    ...overrides,
  };
}

function day(date: string, lessons: LessonView[], extra: Partial<DayDto> = {}): DayDto {
  return { date, weekday: 1, weekdayLabel: 'ПОНЕДІЛОК', parity: 'DENOMINATOR', studyDay: true, note: null, lessons, ...extra };
}

describe('параметри сторінки розкладу', () => {
  it('розбирає подання й підгрупу, ігнорує сміття', () => {
    expect(parseView('week')).toBe('week');
    expect(parseView('month')).toBeNull();
    expect(parseSubgroup('2')).toBe(2);
    expect(parseSubgroup('0')).toBeNull();
    expect(parseSubgroup('12')).toBeNull();
  });

  it('вихідний переходить на понеділок, тиждень — пн–пт', () => {
    expect(resolveScheduleDate('2026-11-14', '2026-11-09')).toBe('2026-11-16');
    expect(resolveScheduleDate('погано', '2026-11-08')).toBe('2026-11-09');
    expect(studyWeek('2026-11-12')).toEqual({ from: '2026-11-09', to: '2026-11-13' });
  });

  it('без дати в адресі — найближчий навчальний день сторінки; дата з адреси важливіша', () => {
    expect(resolveScheduleDate(null, '2026-11-13', '2026-11-16')).toBe('2026-11-16');
    expect(resolveScheduleDate('2026-11-13', '2026-11-13', '2026-11-16')).toBe('2026-11-13');
  });

  it('після останнього дзвінка пʼятниці — понеділок (як на головній), до нього й під час пар — сьогодні', () => {
    const bells = [
      { pair: 1, startsAt: '08:30', endsAt: '09:30' },
      { pair: 4, startsAt: '12:20', endsAt: '13:20' },
    ];
    // пʼятниця, 13 листопада: 10:05, 13:19 і 13:20 за Києвом (UTC+2)
    const at = (utc: string) => kyivClock(new Date(`2026-11-13T${utc}:00Z`));
    expect(resolveHomeDate('2026-11-13', bells, at('08:05'))).toBe('2026-11-13');
    expect(resolveHomeDate('2026-11-13', bells, at('11:19'))).toBe('2026-11-13');
    expect(resolveHomeDate('2026-11-13', bells, at('11:20'))).toBe('2026-11-16');
    // наступний навчальний день знає сервер: понеділок — свято, тож вівторок
    expect(resolveHomeDate('2026-11-13', bells, at('16:30'), '2026-11-17')).toBe('2026-11-17');
    // четвер увечері — пʼятниця того самого тижня
    expect(resolveHomeDate('2026-11-12', bells, kyivClock(new Date('2026-11-12T16:30:00Z')))).toBe('2026-11-13');
  });

  it('без дзвінків, у вихідний чи з годинником іншого дня — без переходу після пар', () => {
    const evening = kyivClock(new Date('2026-11-13T16:30:00Z'));
    expect(resolveHomeDate('2026-11-13', [], evening)).toBe('2026-11-13');
    expect(resolveHomeDate('2026-11-13', undefined, evening)).toBe('2026-11-13');
    expect(resolveHomeDate('2026-11-14', [{ pair: 1, startsAt: '08:30', endsAt: '09:30' }], evening)).toBe('2026-11-16');
    expect(resolveHomeDate('2026-11-12', [{ pair: 1, startsAt: '08:30', endsAt: '09:30' }], evening)).toBe('2026-11-12');
  });
});

describe('логіка розкладу', () => {
  const substituted = lesson({
    pair: 2,
    kind: 'SUBSTITUTED',
    discipline: ref('НДЕКСМ'),
    teacher: teacher('Непийвода'),
    original: { discipline: ref('СТП'), teacher: teacher('Кренцін'), room: null, pair: null },
    reasonText: 'Зв.зам.',
  });
  const schedule: ScheduleDto = {
    owner: { type: 'GROUP', id: 'g', label: '4КІ1' },
    from: '2026-10-19',
    to: '2026-10-19',
    days: [
      day('2026-10-19', [
        lesson({ pair: 1 }),
        substituted,
        lesson({ pair: 3, subgroup: 1, discipline: ref('Ін.мова') }),
        lesson({ pair: 3, subgroup: 2, discipline: ref('Ін.мова') }),
        lesson({ pair: 4, kind: 'CANCELLED', reasonText: 'Відп.' }),
      ]),
    ],
  };

  it('підгрупи й фільтр лишають пари всієї групи', () => {
    expect(subgroupsIn(schedule)).toEqual([1, 2]);
    const first = filterBySubgroup(schedule, 1).days[0]?.lessons ?? [];
    expect(first.filter((l) => l.pair === 3).map((l) => l.subgroup)).toEqual([1]);
    expect(first).toHaveLength(4);
  });

  it('описує зміну і пропускає скасовані пари в «зараз»', () => {
    expect(changeSummary(substituted)).toBe('НДЕКСМ, Непийвода замість СТП, Кренцін');
    expect(changedLessons(schedule).map((c) => c.lesson.pair)).toEqual([2, 4]);
    expect(activePairs(schedule.days[0])).toEqual([1, 2, 3]);
    expect(reasonHint('Зв.зам.')).toBe('Взаємна заміна');
  });

  it('блок пар однієї зміни у «Змінах цього тижня» — одним рядком «1–4 пари»', () => {
    const block = (pair: number) => lesson({ pair, kind: 'BLOCK', changeId: 'block-1', discipline: ref('ЗУ') });
    const blocked: ScheduleDto = {
      ...schedule,
      days: [day('2026-11-19', [block(1), block(2), block(3), block(4), lesson({ pair: 5, kind: 'CANCELLED', changeId: 'c-2' })])],
    };
    const changed = changedLessons(blocked);
    expect(changed.map((c) => [c.lesson.pair, c.pairTo ?? null])).toEqual([[1, 4], [5, null]]);
  });

  it('пара, звільнена перенесенням, — окремий рядок змін, як у розпорядженні, і лічильник збігається з сіткою', () => {
    const moved = lesson({ pair: 1, kind: 'MOVED', changeId: 'swap', original: { discipline: null, teacher: null, room: null, pair: 2 } });
    const thursday: ScheduleDto = {
      ...schedule,
      days: [
        day('2026-11-19', [
          moved,
          lesson({ pair: 4, kind: 'ROOM_CHANGED', changeId: 'room' }),
          lesson({ pair: 5, kind: 'ADDITIONAL', changeId: 'add' }),
        ]),
      ],
    };
    expect(changeSummary(moved)).toMatch(/: перенесено з 2\u2011ї пари$/);
    // текст для чату — зі звичайним дефісом; назва дисципліни в рядку одна
    const text = dayShareText('1ВЕ', thursday.days[0], 'group').split('\n');
    expect(text[1]).toMatch(/ауд\.\s14 \(перенесено з 2-ї пари\)$/);
    expect(text[2]).toMatch(/ауд\.\s14 \(інша аудиторія\)$/);
    expect(text[3]).toMatch(/ауд\.\s14 \(додаткова пара\)$/);
    const changed = changedLessons(thursday);
    // 1 — перенесено, 2 — звільнена, 4 — інша аудиторія, 5 — додаткова: чотири рядки, як у розпорядженні
    expect(changed.map((c) => [c.vacatedPair ?? c.lesson.pair, c.vacatedPair !== undefined])).toEqual([
      [1, false],
      [2, true],
      [4, false],
      [5, false],
    ]);
  });

  it('текст «Поділитися» містить день, парність, пари й зміни', () => {
    const text = dayShareText('4КІ1', schedule.days[0], 'group');
    expect(text.split('\n')[0]).toBe('4КІ1 — понеділок, 19 жовтня (знаменник)');
    // хто веде — один раз, причина — словами, а не скороченням розпорядження
    expect(text).toContain('2 пара, 08:30 — НДЕКСМ, Непийвода, ауд. 14 (взаємна заміна, було СТП, Кренцін)');
    expect(text).toContain('4 пара, 08:30 — КМ, Колесник, ауд. 14 — пари не буде (викладач відсутній)');
    const absent = { ...substituted, reasonText: 'Відп.' };
    expect(dayShareText('4КІ1', day('2026-10-19', [absent]), 'group')).toContain('(заміна, було СТП, Кренцін; викладач відсутній)');
    expect(dayShareText('4КІ1', day('2026-10-24', [], { studyDay: false }), 'group')).toContain('не навчальний день');
  });

  it('«Поділитися» у період без пар каже причину з календаря, а не «не навчальний день»', () => {
    const spr: PracticeDto = {
      periodId: 'p-ns',
      title: 'Основи національного спротиву',
      startsOn: '2026-11-16',
      endsOn: '2026-11-27',
      supervisors: [],
      groups: [],
      courses: [],
      kind: { code: 'НС', name: 'Національний спротив', color: null, effect: 'SUSPEND' },
      room: { id: 'r-401', name: '401', type: 'CLASSROOM' },
    };
    const text = dayShareText('4КІ1', day('2026-11-19', [], { studyDay: false, note: spr.title, practices: [spr] }), 'group');
    expect(text.replace(/\s/g, ' ')).toMatch(
      /^4КІ1 — четвер, 19 листопада.*: пар немає\. Національний спротив: Основи національного спротиву, ауд\. 401, до 27 листопада\.$/,
    );
    expect(dayShareText('4КІ1', day('2026-12-29', [], { studyDay: false, note: 'Зимові канікули' }), 'group')).toMatch(/: пар немає\. Зимові канікули\.$/);
    // пар немає й у навчальний день, а календар мовчить: причини не вигадуємо
    expect(dayShareText('4КІ1', day('2026-11-20', []), 'group')).toMatch(/: пар немає\.$/);
  });

  it('зайнятість аудиторії не рахує скасованих пар', () => {
    const occupancy = roomOccupancy(schedule, 'r14', () => 8);
    expect(occupancy.total).toBe(8);
    // 1, 2 (НДЕКСМ), 3 (дві підгрупи — одна пара); 4 скасована
    expect(occupancy.busy).toBe(3);
  });

  it('онлайн-заняття не займає аудиторію, у якій записане', () => {
    const day = schedule.days[0] as DayDto;
    const online: ScheduleDto = {
      ...schedule,
      days: [{ ...day, lessons: [lesson({ pair: 1, online: true }), lesson({ pair: 2, online: true }), lesson({ pair: 2 })] }],
    };
    const occupancy = roomOccupancy(online, 'r14', () => 8);
    // 1 пара лише онлайн — вільна; на 2 парі хтось сидить фізично — зайнята
    expect(occupancy.busy).toBe(1);
    expect(occupancy.days[0]?.pairs.slice(0, 2)).toEqual([
      { pair: 1, busy: false },
      { pair: 2, busy: true },
    ]);
  });

  it('номер тижня семестру — від тижня з датою початку', () => {
    const semester = { startsOn: '2026-09-01', endsOn: '2026-12-30' };
    expect(semesterWeekOf('2026-10-19', semester)).toBe(8);
    expect(semesterWeekOf('2026-08-31', semester)).toBe(1);
    expect(semesterWeekOf('2027-01-04', semester)).toBeNull();
  });
});

describe('фільтр замін', () => {
  const groups: ChangeGroup[] = [
    {
      group: { id: 'a', code: '1КІ2', course: 1 },
      items: [
        {
          pairLabel: '2',
          rowType: 'REPLACEMENT',
          from: { discipline: 'Ін.мова', teacher: 'Крисак Л.' },
          reasonText: 'Відп.',
          to: { discipline: 'Ін.мова', teacher: 'Прокопчук' },
          room: '110',
          subgroupNote: null,
        },
      ],
    },
    {
      group: { id: 'b', code: '4КІ1', course: 4 },
      items: [
        {
          pairLabel: '2',
          rowType: 'REPLACEMENT',
          from: { discipline: 'СТП', teacher: 'Кренцін' },
          reasonText: 'Зв.зам.',
          to: { discipline: 'НДЕКСМ', teacher: 'Непийвода' },
          room: '6',
          subgroupNote: null,
        },
      ],
    },
  ];

  it('однофамільців розрізняє ініціалами', () => {
    expect(sameTeacher('Крисак Л.', 'Крисак Л.В.')).toBe(true);
    expect(sameTeacher('Крисак Л.', 'Крисак А.О.')).toBe(false);
    expect(sameTeacher('Кренцін', 'Кренцін М.Д.')).toBe(true);
  });

  it('за групою латиницею, курсом і «лише мої» (група або викладач з обраного)', () => {
    const none = myTargets([]);
    expect(filterChangeGroups(groups, { query: '4ki1', courses: [], mineOnly: false }, none).map((g) => g.group.code)).toEqual(['4КІ1']);
    expect(filterChangeGroups(groups, { query: '', courses: [1], mineOnly: false }, none).map((g) => g.group.code)).toEqual(['1КІ2']);
    const mine = myTargets([{ type: 'TEACHER', id: 't', label: 'Крисак Л.В.', url: '/t/t' }]);
    expect(filterChangeGroups(groups, { query: '', courses: [], mineOnly: true }, mine).map((g) => g.group.code)).toEqual(['1КІ2']);
    expect(coursesIn(groups)).toEqual([1, 4]);
    expect(parseCourses('4,1,x,9,1')).toEqual([1, 4]);
  });

  it('спільну причину пише один раз, лише коли вона в більшості рядків', () => {
    expect(dominantReason(groups)).toBeNull();
    const withAbsent = [...groups, { ...groups[0]!, group: { id: 'c', code: '2КІ1', course: 2 } }];
    expect(dominantReason(withAbsent)).toMatch(/відсутн/i);
  });
});

describe('колонки дзвінків', () => {
  it('обʼєднує дні з однаковими дзвінками й рахує перерви', () => {
    const slot = (weekday: 1 | 2 | 3 | 4 | 5, pair: number, startsAt: string, endsAt: string) => ({ weekday, pair, startsAt, endsAt });
    const columns = bellColumns({
      id: 'p',
      name: 'Тест',
      active: true,
      defaultProfile: true,
      version: 0,
      slots: [
        ...([1, 2, 3, 4] as const).flatMap((d) => [slot(d, 1, '08:30', '09:30'), slot(d, 2, '09:40', '10:40')]),
        slot(5, 1, '08:30', '09:30'),
        slot(5, 2, '09:50', '10:50'),
      ],
    });
    expect(columns.map((c) => c.label)).toEqual(['Понеділок – четвер', 'Пʼятниця']);
    expect(columns.map((c) => c.short)).toEqual(['Пн–Чт', 'Пт']);
    expect(breakAfter(columns[1]?.slots ?? [], 1)).toBe(20);
    expect(breakAfter(columns[1]?.slots ?? [], 2)).toBeNull();
  });
});

describe('roomDetails', () => {
  it('для спортзалу каже, скільки груп приймає одночасно; звичайну аудиторію не обтяжує', () => {
    expect(roomDetails({ id: 'g', name: 'с.з.', type: 'GYM', capacity: null, building: null, maxParallel: 3 })).toBe(
      'Спортзал · до 3 груп одночасно',
    );
    expect(roomDetails({ id: 's', name: '7', type: 'CLASSROOM', capacity: 32, building: null, maxParallel: 1 })).toMatch(/ · 32\s+місця$/);
    expect(roomDetails({ id: 'r', name: '6', type: 'COMPUTER_LAB', capacity: 30, building: '2', maxParallel: 1 })).toBe(
      'Компʼютерний клас · 30\u00a0місць · корпус: 2',
    );
  });
});

describe('withoutOwnRoom', () => {
  it('прибирає з клітинок саму аудиторію, але лишає перенесення з іншої', () => {
    const own = { id: 'r301', name: '301', type: 'CLASSROOM' as const };
    const schedule = {
      days: [
        {
          date: '2026-11-09',
          lessons: [
            lesson({ room: own }),
            lesson({ pair: 2, kind: 'ROOM_CHANGED', room: own, original: { room: { id: 'r14', name: '14', type: 'CLASSROOM' } } as LessonView['original'] }),
          ],
        },
      ],
    } as unknown as ScheduleDto;
    const [regular, moved] = withoutOwnRoom(schedule, 'r301').days[0]!.lessons;
    expect(regular!.room).toBeNull();
    expect(moved!.room).toEqual(own);
    // вхідні дані не змінюються
    expect(schedule.days[0]!.lessons[0]!.room).toEqual(own);
  });
});

describe('ownRoomOf', () => {
  it('бере аудиторію сторінки з типом із будь-якого її заняття; без занять у ній — null', () => {
    const lab = { id: 'r9', name: '9', type: 'LAB' as const };
    const schedule = {
      days: [
        { date: '2026-11-09', lessons: [lesson({})] },
        { date: '2026-11-10', lessons: [lesson({ room: null }), lesson({ pair: 2, room: lab })] },
      ],
    } as unknown as ScheduleDto;
    expect(ownRoomOf(schedule, 'r9')).toEqual(lab);
    expect(ownRoomOf(schedule, 'r404')).toBeNull();
    expect(ownRoomOf(undefined, 'r9')).toBeNull();
  });
});

describe('mainDisciplines', () => {
  it('найчастіші дисципліни викладача, без скасованих пар', () => {
    const schedule = {
      days: [
        {
          date: '2026-11-09',
          lessons: [
            lesson({ discipline: ref('СТП') }),
            lesson({ pair: 2, discipline: ref('СТП') }),
            lesson({ pair: 3, discipline: ref('ДК') }),
            lesson({ pair: 4, discipline: ref('КМ'), kind: 'CANCELLED' }),
          ],
        },
      ],
    } as unknown as ScheduleDto;
    expect(mainDisciplines(schedule)).toEqual(['СТП', 'ДК']);
    // повні назви — для підзаголовка, коли дисциплін одна-дві
    expect(mainDisciplines(schedule, 2, 'full')).toEqual(['СТП повна', 'ДК повна']);
    expect(mainDisciplines(undefined)).toEqual([]);
  });

  it('заміна не робить дисципліну «його»: рахуються лише пари за розкладом', () => {
    const schedule = {
      days: [
        {
          date: '2026-11-09',
          lessons: [
            lesson({ discipline: ref('СТП') }),
            lesson({ pair: 2, discipline: ref('СТП'), kind: 'ROOM_CHANGED' }),
            lesson({ pair: 3, discipline: ref('ФВ'), kind: 'SUBSTITUTED' }),
            lesson({ pair: 4, discipline: ref('ФВ'), kind: 'ADDITIONAL' }),
          ],
        },
      ],
    } as unknown as ScheduleDto;
    expect(mainDisciplines(schedule)).toEqual(['СТП']);
  });

  it('тиждень самих замін — тоді підзаголовок бере їх, а не мовчить', () => {
    const schedule = {
      days: [{ date: '2026-11-09', lessons: [lesson({ discipline: ref('ФВ'), kind: 'SUBSTITUTED' })] }],
    } as unknown as ScheduleDto;
    expect(mainDisciplines(schedule)).toEqual(['ФВ']);
  });
});

describe('roomDisciplinesLine', () => {
  const week = (...names: string[]) =>
    ({ days: [{ date: '2026-11-09', lessons: names.map((name, index) => lesson({ pair: index + 1, discipline: ref(name) })) }] }) as unknown as ScheduleDto;

  it('усі дисципліни тижня вміщаються — «Цього тижня тут»', () => {
    expect(roomDisciplinesLine(week('КМ', 'КМ', 'АСД'), true)).toBe('Цього тижня тут КМ, АСД');
    expect(roomDisciplinesLine(week('КМ', 'КМ', 'АСД'), false)).toBe('На тижні тут КМ, АСД');
  });

  it('дисциплін більше, ніж у рядку, — «Найчастіше тут», а не неповний список', () => {
    expect(roomDisciplinesLine(week('КМ', 'КМ', 'АСД', 'АСД', 'КБ', 'КБ', 'СТП', 'ДМ'), true)).toBe('Найчастіше тут: АСД, КБ, КМ');
  });

  it('заміна з іншою дисципліною — теж не повний список', () => {
    const schedule = {
      days: [{ date: '2026-11-09', lessons: [lesson({ discipline: ref('КМ') }), lesson({ pair: 2, discipline: ref('ФВ'), kind: 'SUBSTITUTED' })] }],
    } as unknown as ScheduleDto;
    expect(roomDisciplinesLine(schedule, true)).toBe('Найчастіше тут: КМ');
  });

  it('порожній тиждень — без рядка', () => {
    expect(roomDisciplinesLine(undefined, true)).toBeUndefined();
    expect(roomDisciplinesLine(undefined, true, true)).toBeUndefined();
  });

  it('на телефоні рядок один: повний список — «Тут …», не вміщається чи не повний — «Найчастіше: …» з тим, що вмістилося', () => {
    expect(roomDisciplinesLine(week('КМ', 'КМ', 'АСД'), true, true)).toBe('Тут КМ, АСД');
    expect(roomDisciplinesLine(week('КМ', 'КМ', 'АСД', 'АСД', 'КБ', 'КБ', 'СТП', 'ДМ'), false, true)).toBe('Найчастіше: АСД, КБ, КМ');
    expect(roomDisciplinesLine(week('Матем.', 'Матем.', 'Мат.спц.', 'Мат.спц.', 'Укр.мова'), true, true)).toBe('Найчастіше: Мат.спц.');
    expect(phoneLine('Веде', ['Матем.', 'Укр.мова', 'Мат.спц.'])).toBe('Веде Матем., Укр.мова');
    expect(phoneLine('Веде', ['Електротехнічні вимірювання', 'КМ'])).toBe('Веде Електротехнічні вимірювання');
  });
});
