import { describe, expect, it } from 'vitest';
import type { ChangeView, LessonView, ScheduleDto } from '@/api/types';
import { changeLastPair, changeLessons, changePair, changePairsText, changeSubgroup, lessonsOn } from './change-lesson';

const GROUP = { id: 'g-1ve', code: '1ВЕ', course: 1 };

const lesson = (patch: Partial<LessonView>): LessonView => ({
  id: `l-${patch.pair ?? 1}-${patch.subgroup ?? 0}-${patch.kind ?? 'REGULAR'}`,
  pair: 1,
  startsAt: '08:30',
  endsAt: '09:50',
  discipline: { id: 'd-fia', shortName: 'ФіА', name: 'Фізика і астрономія', color: null },
  teacher: { id: 't-hrab', shortName: 'Грабенко', displayName: 'Грабенко О.В.' },
  room: { id: 'r-408', name: '408', type: 'CLASSROOM' },
  group: GROUP,
  subgroup: 0,
  kind: 'REGULAR',
  online: false,
  original: null,
  reasonText: null,
  changeId: null,
  ...patch,
});

const row = (patch: Partial<ChangeView>): ChangeView => ({
  pairLabel: '1',
  rowType: 'REPLACEMENT',
  from: { discipline: 'ФК', teacher: 'Феліксов В.' },
  to: { discipline: 'ФіА', teacher: 'Грабенко О.' },
  reasonText: null,
  room: '408',
  subgroupNote: null,
  ...patch,
});

describe('changePair / changeSubgroup', () => {
  it('перша пара рядка: «2» → 2, блок «1-4» → 1, без числа — null', () => {
    expect(changePair('2')).toBe(2);
    expect(changePair('1-4')).toBe(1);
    expect(changePair('')).toBeNull();
    expect(changePair(null)).toBeNull();
  });

  it('остання пара рядка: «3-4» → 4, «2» → 2', () => {
    expect(changeLastPair('3-4')).toBe(4);
    expect(changeLastPair('2')).toBe(2);
    expect(changeLastPair(null)).toBeNull();
  });

  it('пари рядка словами: «3-4» → «3–4 пари», одна пара й незвичний текст — як надруковано', () => {
    expect(changePairsText('3-4')).toBe('3–4\u00a0пари');
    expect(changePairsText('2')).toBe('2 пара');
    expect(changePairsText('2, 4')).toBe('2, 4 пара');
  });

  it('«1 підгрупа» → 1, без позначки — уся група', () => {
    expect(changeSubgroup('1 підгрупа')).toBe(1);
    expect(changeSubgroup('2 підгрупа')).toBe(2);
    expect(changeSubgroup(null)).toBe(0);
  });
});

describe('lessonsOn', () => {
  it('заняття саме цієї дати з тижневого розкладу; немає дня — порожньо', () => {
    const monday = lesson({ id: 'mon' });
    const schedule = {
      days: [
        { date: '2026-11-16', lessons: [monday] },
        { date: '2026-11-17', lessons: [lesson({ id: 'tue' })] },
      ],
    } as unknown as ScheduleDto;
    expect(lessonsOn(schedule, '2026-11-16')).toEqual([monday]);
    expect(lessonsOn(schedule, '2026-11-20')).toEqual([]);
    expect(lessonsOn(undefined, '2026-11-16')).toEqual([]);
  });
});

describe('changeLessons', () => {
  it('заміна → замінене заняття тієї самої пари, а не звичайна пара поруч', () => {
    const substituted = lesson({ kind: 'SUBSTITUTED', changeId: 'c1' });
    const lessons = [lesson({ pair: 2 }), substituted, lesson({ pair: 3 })];
    expect(changeLessons(row({}), lessons)).toEqual([substituted]);
  });

  it('пара без зміни рядок не означає (крім «За розкладом»)', () => {
    const regular = lesson({});
    expect(changeLessons(row({}), [regular])).toEqual([]);
    expect(changeLessons(row({ rowType: 'AS_SCHEDULED' }), [regular])).toEqual([regular]);
  });

  it('скасування → скасоване заняття; додаткова пара, блок і зміна аудиторії — свій вид заняття', () => {
    const cancelled = lesson({ pair: 2, kind: 'CANCELLED', changeId: 'c2' });
    const additional = lesson({ pair: 5, kind: 'ADDITIONAL', changeId: 'c3' });
    const block = lesson({ pair: 1, kind: 'BLOCK', changeId: 'c4' });
    const roomChanged = lesson({ pair: 4, kind: 'ROOM_CHANGED', changeId: 'c5' });
    const lessons = [block, cancelled, roomChanged, additional];
    expect(changeLessons(row({ pairLabel: '2', rowType: 'CANCELLATION', from: { discipline: 'ФіА', teacher: 'Грабенко О.' } }), lessons)).toEqual([cancelled]);
    expect(changeLessons(row({ pairLabel: '5', rowType: 'ADDITIONAL' }), lessons)).toEqual([additional]);
    expect(changeLessons(row({ pairLabel: '1', rowType: 'BLOCK' }), lessons)).toEqual([block]);
    expect(changeLessons(row({ pairLabel: '4', rowType: 'ROOM_CHANGE' }), lessons)).toEqual([roomChanged]);
  });

  it('скасування пари, яку перенесли: розклад показує її на новому місці — рядок веде до неї', () => {
    const moved = lesson({ pair: 1, kind: 'MOVED', changeId: 'swap', original: { discipline: null, teacher: null, room: null, pair: 2 } });
    const other = lesson({ pair: 3, kind: 'SUBSTITUTED', changeId: 'c9' });
    expect(changeLessons(row({ pairLabel: '2', rowType: 'CANCELLATION', from: { discipline: 'ФіА', teacher: 'Грабенко О.' } }), [moved, other])).toEqual([moved]);
    // рядок «заміни» на новому місці — та сама перенесена пара
    expect(changeLessons(row({ pairLabel: '1' }), [moved, other])).toEqual([moved]);
  });

  it('рядок однієї підгрупи — заняття цієї підгрупи; викладач з позначкою «(п.)» теж збігається', () => {
    const first = lesson({ subgroup: 1, kind: 'SUBSTITUTED', changeId: 'a', teacher: { id: 't1', shortName: 'Кучер', displayName: 'Кучер І.П.' } });
    const second = lesson({ subgroup: 2, kind: 'SUBSTITUTED', changeId: 'b' });
    expect(changeLessons(row({ subgroupNote: '2 підгрупа', to: { discipline: 'ФіА', teacher: 'Грабенко О. (п.)' } }), [first, second])).toEqual([second]);
    expect(changeLessons(row({ subgroupNote: '1 підгрупа', to: { discipline: 'ФіА', teacher: 'Кучер І. (п.)' } }), [first, second])).toEqual([first]);
  });

  it('кілька змінених занять на парі — те, чиї надруковані дисципліна й викладач збігаються', () => {
    const fia = lesson({ subgroup: 1, kind: 'SUBSTITUTED', changeId: 'a' });
    const bie = lesson({
      subgroup: 2,
      kind: 'SUBSTITUTED',
      changeId: 'b',
      discipline: { id: 'd-bie', shortName: 'БіЕ', name: 'Безпека і екологія', color: null },
      teacher: { id: 't-kuch', shortName: 'Кучер', displayName: 'Кучер І.П.' },
    });
    expect(changeLessons(row({ to: { discipline: 'БіЕ', teacher: 'Кучер І.' } }), [fia, bie])).toEqual([bie]);
    expect(changeLessons(row({ to: { discipline: 'ФіА', teacher: 'Грабенко О.' } }), [bie, fia])).toEqual([fia]);
  });

  it('заміну згодом скасували доповненням — рядок заміни веде до скасованого заняття (що діє тепер)', () => {
    const cancelledLater = lesson({ kind: 'CANCELLED', changeId: 'amend' });
    expect(changeLessons(row({}), [cancelledLater])).toEqual([cancelledLater]);
    // скасоване заняття — та пара, що стояла за розкладом
    const cancelledOriginal = lesson({ kind: 'CANCELLED', changeId: 'amend', discipline: { id: 'd-fk', shortName: 'ФК', name: 'Фізична культура', color: null }, teacher: null });
    expect(changeLessons(row({}), [cancelledOriginal])).toEqual([cancelledOriginal]);
  });

  it('виправлення повернуло пару її викладачеві й аудиторії: вона звичайна, хоч і має зміну, — рядок її знаходить', () => {
    const returned = lesson({ kind: 'REGULAR', changeId: 'corrected' });
    const own = { discipline: 'ФіА', teacher: 'Грабенко О.' };
    const nothing = { discipline: null, teacher: null };
    expect(changeLessons(row({ from: own, to: { discipline: 'ФК', teacher: 'Феліксов В.' } }), [returned])).toEqual([returned]);
    expect(changeLessons(row({ rowType: 'CANCELLATION', from: own, to: { discipline: 'Пари не буде', teacher: null } }), [returned])).toEqual([returned]);
    expect(changeLessons(row({ rowType: 'FINISHED', from: own, to: nothing }), [returned])).toEqual([returned]);
    // зміна аудиторії: з назвою заняття і без неї
    expect(changeLessons(row({ rowType: 'ROOM_CHANGE', from: own, to: nothing }), [returned])).toEqual([returned]);
    expect(changeLessons(row({ rowType: 'ROOM_CHANGE', from: nothing, to: nothing }), [returned])).toEqual([returned]);
    // рядок про інше заняття й пара, якої зміни не торкалися, — ні
    expect(changeLessons(row({ from: { discipline: 'Мат', teacher: null }, to: { discipline: 'ФК', teacher: null } }), [returned])).toEqual([]);
    expect(changeLessons(row({ rowType: 'ROOM_CHANGE', from: nothing, to: nothing }), [lesson({})])).toEqual([]);
  });

  it('інша зміна на парі, з якою надруковане не збігається, — не цей рядок (розпорядження й розклад розійшлися)', () => {
    const otherDecision = lesson({
      kind: 'ROOM_CHANGED',
      changeId: 'other',
      discipline: { id: 'd-math', shortName: 'Мат', name: 'Математика', color: null },
      teacher: { id: 't-pav', shortName: 'Павлюк', displayName: 'Павлюк С.М.' },
    });
    expect(changeLessons(row({}), [otherDecision])).toEqual([]);
  });

  it('обʼєднаний рядок підгруп («Прокопчук/Харченко», без позначки) — заняття обох підгруп, за порядком', () => {
    const english = { id: 'd-eng', shortName: 'Ін.мова', name: 'Іноземна мова', color: null };
    const second = lesson({ subgroup: 2, kind: 'SUBSTITUTED', changeId: 'b', discipline: english, teacher: { id: 't-har', shortName: 'Харченко', displayName: 'Харченко Л.В.' } });
    const first = lesson({ subgroup: 1, kind: 'SUBSTITUTED', changeId: 'a', discipline: english, teacher: { id: 't-pro', shortName: 'Прокопчук', displayName: 'Прокопчук Н.І.' } });
    const merged = row({ from: { discipline: 'ФК', teacher: 'Феліксов В.' }, to: { discipline: 'Ін.мова', teacher: 'Прокопчук Н./Харченко Л.' }, room: '304/309' });
    expect(changeLessons(merged, [second, first])).toEqual([first, second]);
    // зміна аудиторії обох підгруп: у рядку лише «304/309», заняття за розкладом невідомі — теж обидві
    const roomFirst = lesson({ subgroup: 1, kind: 'ROOM_CHANGED', changeId: 'r1' });
    const roomSecond = lesson({ subgroup: 2, kind: 'ROOM_CHANGED', changeId: 'r2' });
    const rooms = row({ rowType: 'ROOM_CHANGE', from: { discipline: null, teacher: null }, to: { discipline: null, teacher: null }, room: '304/309' });
    expect(changeLessons(rooms, [roomFirst, roomSecond])).toEqual([roomFirst, roomSecond]);
  });

  it('рядок однієї підгрупи без номера («(п.)» у паперовому рядку) — одне заняття, а не обидва', () => {
    const first = lesson({ subgroup: 1, kind: 'SUBSTITUTED', changeId: 'a' });
    const second = lesson({ subgroup: 2, kind: 'SUBSTITUTED', changeId: 'b' });
    const marked = row({ from: { discipline: 'ФК', teacher: 'Феліксов В. (п.)' }, to: { discipline: 'Хім', teacher: 'Невідомий О.' } });
    expect(changeLessons(marked, [first, second])).toHaveLength(1);
  });

  it('додаткова пара на «3-4» — заняття 3-ї пари з часом до кінця 4-ї, як блок', () => {
    const third = lesson({ pair: 3, kind: 'ADDITIONAL', changeId: 'add', startsAt: '11:50', endsAt: '13:10' });
    const fourth = lesson({ pair: 4, kind: 'ADDITIONAL', changeId: 'add', startsAt: '13:30', endsAt: '14:50' });
    const [found] = changeLessons(row({ pairLabel: '3-4', rowType: 'ADDITIONAL' }), [third, fourth]);
    expect(found).toMatchObject({ id: third.id, pair: 3, pairTo: 4, startsAt: '11:50', endsAt: '14:50' });
    // одна пара — час не чіпаємо
    expect(changeLessons(row({ pairLabel: '3', rowType: 'ADDITIONAL' }), [third, fourth])).toEqual([third]);
  });

  it('блок «1-4» — усі чотири пари: і коли кожна має свій кінець, і в старішого core, де всі кінчаються разом', () => {
    const ends = ['09:30', '10:40', '12:00', '13:10'];
    const block = (endOf: (index: number) => string | undefined) =>
      ends.map((_, index) => lesson({ pair: index + 1, kind: 'BLOCK', changeId: 'b', endsAt: endOf(index) ?? null }));
    const item = row({ pairLabel: '1-4', rowType: 'BLOCK' });
    for (const lessons of [block((index) => ends[index]), block(() => '13:10')]) {
      expect(changeLessons(item, lessons)).toEqual([{ ...lessons[0], pairTo: 4, endsAt: '13:10' }]);
    }
  });

  it('кілька пар без дзвінків — самі пари; скасовану доповненням пару картка не приписує', () => {
    const pair = (n: number, patch: Partial<LessonView> = {}) => lesson({ pair: n, kind: 'ADDITIONAL', changeId: 'add', startsAt: null, endsAt: null, ...patch });
    const item = row({ pairLabel: '3-4', rowType: 'ADDITIONAL' });
    expect(changeLessons(item, [pair(3), pair(4)])[0]).toMatchObject({ pair: 3, pairTo: 4, endsAt: null });
    expect(changeLessons(item, [pair(3), pair(4, { kind: 'CANCELLED', changeId: 'later' })])[0]).not.toHaveProperty('pairTo');
  });

  it('у розкладі пари немає чи рядок без номера пари — null', () => {
    expect(changeLessons(row({ pairLabel: '3' }), [lesson({ kind: 'SUBSTITUTED', changeId: 'c' })])).toEqual([]);
    expect(changeLessons(row({ pairLabel: '—' }), [lesson({ kind: 'SUBSTITUTED', changeId: 'c' })])).toEqual([]);
    expect(changeLessons(row({}), [])).toEqual([]);
  });
});
