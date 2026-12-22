import { describe, expect, it } from 'vitest';
import type { TimetableConflict } from '@/api/timetable';
import type { Parity, PublicGroupDto, PublicRoomDto, SemesterRef, ShiftWindowDto, TemplateLessonDto, TimetableVersionDto } from '@/api/types';
import { summarizeConflict } from './conflicts';
import {
  buildEntities,
  crowdedRoom,
  dropTargetId,
  conflictsOfVisible,
  filterEntities,
  filtersActive,
  layoutCell,
  moveRequestFor,
  pairRows,
  parseDropTargetId,
  searchEntities,
  targetParities,
  type BoardEntity,
} from './grid';
import { LessonLedger, slotOf } from './history';
import { SlotIndex } from './occupancy';
import { chipText, lessonAriaLabel } from './text';
import { defaultEffectiveFrom, pickVersion, publicationEffects, readOnlyReason, versionState } from './versions';

const WINDOWS: ShiftWindowDto[] = [
  ...([1, 2, 3, 4, 5] as const).map((weekday) => ({ shift: 1 as const, weekday, firstPair: 1, lastPair: 4 })),
  ...([1, 2, 3, 4] as const).map((weekday) => ({ shift: 2 as const, weekday, firstPair: 5, lastPair: 8 })),
  { shift: 2, weekday: 5, firstPair: 4, lastPair: 6 },
];

let seq = 0;
type LessonInput = Omit<Partial<TemplateLessonDto>, 'teacher' | 'room'> & { code?: string; teacher?: string | null; room?: string | null };

function lesson(partial: LessonInput = {}): TemplateLessonDto {
  seq += 1;
  const code = partial.code ?? '4КІ1';
  const { teacher = 'Кренцін', room = '301', ...rest } = partial;
  return {
    id: `l${seq}`,
    weekday: 1,
    pair: 1,
    parity: 'BOTH',
    group: { id: `g-${code}`, code, course: Number(code[0]) },
    subgroup: 0,
    discipline: { id: 'd-stp', shortName: 'СТП', name: 'Сучасні технології проєктування', color: null },
    teacher: teacher ? { id: `t-${teacher}`, shortName: teacher, displayName: teacher } : null,
    room: room ? { id: `r-${room}`, name: room, type: room === 'с.з.' ? 'GYM' : 'CLASSROOM' } : null,
    lessonKind: 'MIXED',
    loadItemId: null,
    pinned: false,
    online: false,
    streamId: null,
    ...rest,
  };
}

const group = (code: string, shift: 1 | 2 = 1): PublicGroupDto => ({
  id: `g-${code}`,
  code,
  course: Number(code[0]),
  specialty: { letters: 'КІ', name: 'Компʼютерна інженерія' },
  department: 'Компʼютерне відділення',
  shift,
});

describe('conflict summaries', () => {
  const gym: PublicRoomDto = { id: 'r-с.з.', type: 'GYM', name: 'с.з.', maxParallel: 3, capacity: 90, building: null };
  const rooms = new Map([[gym.id, gym]]);
  const pe = (code: string, parity: Parity = 'BOTH', streamId: string | null = null) =>
    lesson({ code, room: gym.name, weekday: 3, pair: 2, parity, streamId });
  const groupLessons = [pe('1КІ1', 'NUMERATOR'), pe('1КІ2', 'DENOMINATOR'), pe('3ЕА2'), pe('3КІ1'), pe('3ЕП')];
  const index = (items: TemplateLessonDto[]) => new Map(items.map((item) => [item.id, item]));
  const issue = (items: TemplateLessonDto[]): TimetableConflict => ({
    kind: 'ROOM', severity: 'HARD', weekday: 3, pair: 2, message: 'Server explanation', lessonIds: items.map((item) => item.id),
  });

  it('counts the peak simultaneous groups across both parities, retaining every link', () => {
    const result = summarizeConflict(issue(groupLessons), index(groupLessons), rooms);
    expect(result).toMatchObject({ title: 'Спортзал', when: 'Ср · 2 пара', lessons: groupLessons });
    expect(result.detail).toMatch(/^4\sгрупи, ліміт 3$/);
  });

  it.each(['group', 'teacher', 'room'] as const)('announces the visible %s chip once with short issue counts', (view) => {
    const item = lesson({ teacher: 'Кренцін', code: '4КІ1', room: '301', pinned: true, online: true });
    const hard = issue([item]);
    const visible = chipText(item, view);
    const label = lessonAriaLabel(item, [hard, hard, { ...hard, severity: 'SOFT', kind: 'WINDOW' }], view, visible);
    expect(label.startsWith([visible.title, ...visible.lines].join(', '))).toBe(true);
    for (const word of ['4КІ1', 'Кренцін', '301', 'Аудиторія']) expect(label.split(word)).toHaveLength(2);
    expect(label).toMatch(/2\sконфлікти — Аудиторія, 1\sпопередження, онлайн, закріплена/);
    expect(label).not.toContain('Server explanation');
  });

  it('counts one shared stream once and keeps its separate group entries', () => {
    const items = [pe('1КІ1', 'BOTH', 's'), pe('1КІ2', 'BOTH', 's'), pe('2КІ1'), pe('3КІ1'), pe('4КІ1')];
    const result = summarizeConflict(issue(items), index(items), rooms);
    expect(result.detail).toMatch(/^4\sзаняття, ліміт 3$/);
    expect(result.lessons).toHaveLength(5);
  });

  it('names the two groups in a single-use room', () => {
    const items = [lesson({ code: '4КІ1' }), lesson({ code: '3КІ1' })];
    const room: PublicRoomDto = { ...gym, id: 'r-301', name: '301', type: 'CLASSROOM', maxParallel: 1 };
    const result = summarizeConflict({ ...issue(items), weekday: 1, pair: 1 }, index(items), new Map([[room.id, room]]));
    expect(result.detail).toBe('4КІ1 · 3КІ1');
  });

  it('retains the explanation for incomplete, stale or contradictory data', () => {
    const conflict = issue(groupLessons);
    const changed = [pe('1КІ1'), pe('1КІ2'), lesson({ code: '3КІ1' }), pe('3ЕП')];
    expect(summarizeConflict(conflict, index(groupLessons.slice(1)), rooms).detail).toBe(conflict.message);
    expect(summarizeConflict(conflict, index(groupLessons), new Map()).detail).toBe(conflict.message);
    expect(summarizeConflict(issue(changed), index(changed), rooms).detail).toBe(conflict.message);
    expect(summarizeConflict(issue(groupLessons.slice(0, 2)), index(groupLessons), rooms).detail).toBe(conflict.message);
  });

  describe('чиє вікно чи день', () => {
    const windowOf = (items: TemplateLessonDto[], patch: Partial<TimetableConflict> = {}) =>
      summarizeConflict({ ...issue(items), severity: 'SOFT', kind: 'WINDOW', message: 'Марценюк Н.М.: вікно на 2 парі — середа', ...patch }, index(items), rooms);
    const around = [lesson({ code: '4КІ1', teacher: 'Марценюк' }), lesson({ code: '3ТК', teacher: 'Марценюк', pair: 3 })];

    it('власника називає сервер: викладач — прізвищем з ініціалами, а не кодом групи', () => {
      const owner = { type: 'TEACHER', id: 't-Марценюк', label: 'Марценюк Н.М.' } as const;
      // усі заняття вікна в одній групі: раніше рядок називав групу
      const sameGroup = [lesson({ code: '3ТК', teacher: 'Марценюк' }), lesson({ code: '3ТК', teacher: 'Марценюк', pair: 3 })];
      const summary = windowOf(sameGroup, { owner });
      expect(summary).toMatchObject({ title: 'Вікно у викладача', owner });
      expect(summary.detail).toMatch(/^Марценюк\sН\.\sМ\.$/);
      expect(windowOf(sameGroup, { owner: { type: 'GROUP', id: 'g-3ТК', label: '3ТК' } })).toMatchObject({ title: 'Вікно у групи', detail: '3ТК' });
    });

    it.each(['BROKEN_DAY', 'DAY_OVERLOAD'] as const)('%s: власник із сервера', (kind) => {
      const owner = { type: 'GROUP', id: 'g-4КІ1', label: '4КІ1' } as const;
      expect(windowOf(around, { kind, owner })).toMatchObject({ detail: '4КІ1', owner });
    });

    it('без власника (старіший сервер) імʼя — лише коли воно певне, інакше речення сервера', () => {
      expect(windowOf(around)).toMatchObject({ title: 'Вікно у викладача', owner: { type: 'TEACHER', id: 't-Марценюк' } });
      const ofGroup = [lesson({ code: '4КІ1', teacher: 'Стець' }), lesson({ code: '4КІ1', teacher: 'Кренцін', pair: 3 })];
      expect(windowOf(ofGroup)).toMatchObject({ title: 'Вікно у групи', detail: '4КІ1' });
      const both = [lesson({ code: '4КІ1' }), lesson({ code: '4КІ1', pair: 3 })];
      expect(windowOf(both).detail).toBe('Марценюк Н.М.: вікно на 2 парі — середа');
      expect(windowOf(both).owner).toBeUndefined();
    });
  });

  it('does not treat a student capacity issue as a parallel booking', () => {
    const result = summarizeConflict({ ...issue(groupLessons.slice(0, 1)), kind: 'CAPACITY' }, index(groupLessons), rooms);
    expect(result.title).toBe('Місткість');
    expect(result.detail).not.toContain('ліміт 3');
  });
});

describe('розкладка клітинки', () => {
  it('уся група займає всю ширину, підгрупи — свої доріжки', () => {
    const layout = layoutCell([lesson({ subgroup: 2 }), lesson({ subgroup: 1 })], 'group', 2);
    expect(layout.lanes).toBe(2);
    expect(layout.items.map((i) => [i.lesson.subgroup, i.laneStart, i.laneSpan, i.rowSpan])).toEqual([
      [1, 1, 1, 2],
      [2, 2, 1, 2],
    ]);
  });

  it('чисельник зверху, знаменник знизу, ціла пара на обидва рядки', () => {
    const items = layoutCell([lesson({ parity: 'DENOMINATOR' }), lesson({ parity: 'NUMERATOR' })], 'group', 1).items;
    expect(items.map((i) => [i.lesson.parity, i.rowStart, i.rowSpan])).toEqual([
      ['NUMERATOR', 1, 1],
      ['DENOMINATOR', 2, 1],
    ]);
  });

  it('накладка отримує окрему доріжку, а не ховається під іншою парою', () => {
    const layout = layoutCell([lesson(), lesson()], 'group', 1);
    expect(layout.lanes).toBe(2);
    expect(layout.items.map((i) => i.laneStart)).toEqual([1, 2]);
  });

  it('у викладача половинки різних тижнів стають в одну доріжку', () => {
    const layout = layoutCell([lesson({ parity: 'NUMERATOR' }), lesson({ parity: 'DENOMINATOR', code: '4КІ2' })], 'teacher');
    expect(layout.lanes).toBe(1);
  });
});

describe('тісна клітинка аудиторії', () => {
  const none = () => false;
  it('понад три доріжки — лише коди; три — лише коли код довший або поруч є значок', () => {
    const three = [lesson(), lesson(), lesson()];
    expect(crowdedRoom('room', 4, three, none)).toBe(true);
    expect(crowdedRoom('room', 3, three, none)).toBe(false);
    expect(crowdedRoom('room', 3, three, () => true)).toBe(true);
    expect(crowdedRoom('room', 3, [lesson({ subgroup: 1 }), ...three], none)).toBe(true);
    expect(crowdedRoom('room', 2, [lesson({ pinned: true })], none)).toBe(false);
    expect(crowdedRoom('group', 6, three, none)).toBe(false);
  });
});

describe('рядки пар і сутності', () => {
  it('група першої зміни — пари 1–4, другої — 4–8 (пʼятниця з 4-ї)', () => {
    const [first] = buildEntities('group', [], { groups: [group('4КІ1')], teachers: [], rooms: [] });
    const [second] = buildEntities('group', [], { groups: [group('2КІ1', 2)], teachers: [], rooms: [] });
    expect(pairRows(first as BoardEntity, WINDOWS)).toEqual([1, 2, 3, 4]);
    expect(pairRows(second as BoardEntity, WINDOWS)).toEqual([4, 5, 6, 7, 8]);
  });

  it('пара поза вікном теж отримує рядок, щоб конфлікт було видно', () => {
    const [entity] = buildEntities('group', [lesson({ pair: 6 })], { groups: [group('4КІ1')], teachers: [], rooms: [] });
    expect(pairRows(entity as BoardEntity, WINDOWS)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('викладачі й аудиторії — лише ті, що мають пари; курс фільтрує через їхні групи', () => {
    const lessons = [lesson({ code: '4КІ1', teacher: 'Кренцін' }), lesson({ code: '2КІ1', teacher: 'Стець', room: '14' })];
    const catalog = { groups: [group('4КІ1'), group('2КІ1', 2)], teachers: [], rooms: [] };
    const teachers = buildEntities('teacher', lessons, catalog);
    expect(teachers.map((t) => t.label)).toEqual(['Кренцін', 'Стець']);
    const fourth = filterEntities(teachers, { courses: [4], department: null, query: '', conflictsOnly: false }, new Set());
    expect(fourth.map((t) => t.label)).toEqual(['Кренцін']);
  });

  it('пошук: точний код групи показує лише її, частина коду — усі схожі', () => {
    const entities = buildEntities('group', [], { groups: ['1КІ3', '4КІ1', '4КІ3'].map((code) => group(code)), teachers: [], rooms: [] });
    expect(searchEntities(entities, '4КІ3').map((e) => e.label)).toEqual(['4КІ3']);
    expect(searchEntities(entities, '4ki').map((e) => e.label)).toEqual(['4КІ1', '4КІ3']);
  });

  it('«лише з конфліктами» лишає сутності з жорстко конфліктними парами', () => {
    const conflicted = lesson({ code: '4КІ3' });
    const entities = buildEntities('group', [conflicted, lesson({ code: '4КІ1' })], {
      groups: [group('4КІ1'), group('4КІ3')],
      teachers: [],
      rooms: [],
    });
    const result = filterEntities(entities, { courses: [], department: null, query: '', conflictsOnly: true }, new Set([conflicted.id]));
    expect(result.map((e) => e.label)).toEqual(['4КІ3']);
  });
});

describe('цілі перетягування', () => {
  it('ідентифікатор цілі читається назад без втрат', () => {
    const target = { view: 'room' as const, entityId: 'r-301', weekday: 3 as const, pair: 4, parity: 'DENOMINATOR' as Parity };
    expect(parseDropTargetId(dropTargetId(target))).toEqual(target);
    expect(parseDropTargetId('something-else')).toBeNull();
  });

  it('ціла пара лишається цілою, половинка — половинкою', () => {
    expect(targetParities('BOTH')).toEqual(['BOTH']);
    expect(targetParities('NUMERATOR')).toEqual(['NUMERATOR', 'DENOMINATOR']);
  });

  it('кидок в інший рядок аудиторій змінює й аудиторію', () => {
    const l = lesson({ room: '301' });
    expect(moveRequestFor(l, { view: 'room', entityId: 'r-14', weekday: 2, pair: 3, parity: 'BOTH' })).toEqual({
      weekday: 2,
      pair: 3,
      parity: 'BOTH',
      roomId: 'r-14',
    });
    expect(moveRequestFor(l, { view: 'group', entityId: l.group.id, weekday: 2, pair: 3, parity: 'BOTH' })).not.toHaveProperty('roomId');
  });
});

describe('попередня перевірка слота', () => {
  const busy = lesson({ code: '4КІ2', weekday: 1, pair: 4, teacher: 'Кренцін', room: '301' });
  const index = new SlotIndex([busy, lesson({ code: '4КІ2', weekday: 2, pair: 1, parity: 'NUMERATOR', teacher: 'Стець', room: '14' })]);
  const base = { groupId: 'g-4КІ3', subgroup: 0, shift: 1 as const, roomType: 'CLASSROOM' as const };

  it('бачить зайнятого викладача й аудиторію', () => {
    const issues = index.check({ ...base, weekday: 1, pair: 4, parity: 'BOTH', teacherId: 't-Кренцін', roomId: 'r-301' }, WINDOWS);
    expect(issues.map((i) => i.kind)).toEqual(['TEACHER', 'ROOM']);
    expect(issues[0]?.message).toContain('Кренцін у цей час веде 4КІ2');
  });

  it('чисельник і знаменник не заважають одне одному', () => {
    const issues = index.check({ ...base, weekday: 2, pair: 1, parity: 'DENOMINATOR', teacherId: 't-Стець', roomId: 'r-14' }, WINDOWS);
    expect(issues).toEqual([]);
  });

  it('власне місце пари не вважається зайнятим, а пара поза зміною — конфлікт', () => {
    const own = index.check(
      { ...base, groupId: 'g-4КІ2', weekday: 1, pair: 4, parity: 'BOTH', teacherId: 't-Кренцін', roomId: 'r-301', ignoreIds: new Set([busy.id]) },
      WINDOWS,
    );
    expect(own).toEqual([]);
    const late = index.check({ ...base, weekday: 1, pair: 6, parity: 'BOTH' }, WINDOWS);
    expect(late.map((i) => i.kind)).toEqual(['SHIFT']);
  });

  it('спортзал приймає кілька груп — його не позначаємо', () => {
    const gym = new SlotIndex([lesson({ room: 'с.з.', weekday: 1, pair: 2 })]);
    const issues = gym.check({ ...base, weekday: 1, pair: 2, parity: 'BOTH', roomId: 'r-с.з.', roomType: 'GYM', teacherId: null }, WINDOWS);
    expect(issues).toEqual([]);
  });
});

describe('облік правок для журналу', () => {
  it('відновлене заняття з новим id — старі записи діють на нове', () => {
    const ledger = new LessonLedger();
    ledger.remap('l1', { id: 'l1b', version: 0 });
    ledger.remap('l1', { id: 'l1c', version: 0 });
    expect(ledger.resolve('l1')).toBe('l1c');
    expect(ledger.resolve('l1b')).toBe('l1c');
    expect(ledger.resolve('other')).toBe('other');
  });

  it('версія — з останньої відповіді сервера, за будь-яким колишнім id', () => {
    const ledger = new LessonLedger();
    ledger.note({ id: 'l1', version: 3 });
    expect(ledger.version('l1')).toBe(3);
    ledger.note({ id: 'l1', version: 4 });
    expect(ledger.version('l1')).toBe(4);
    ledger.remap('l1', { id: 'l2', version: 0 });
    expect(ledger.version('l1')).toBe(0);
    expect(ledger.version('unknown')).toBeUndefined();
  });

  it('кільце псевдонімів не зациклює пошук', () => {
    const ledger = new LessonLedger();
    ledger.remap('a', { id: 'b', version: 1 });
    ledger.remap('b', { id: 'a', version: 2 });
    expect(['a', 'b']).toContain(ledger.resolve('a'));
  });

  it('слот пари для скасування містить аудиторію', () => {
    expect(slotOf(lesson({ weekday: 3, pair: 2, parity: 'NUMERATOR', room: '14' }))).toEqual({
      weekday: 3,
      pair: 2,
      parity: 'NUMERATOR',
      roomId: 'r-14',
    });
  });
});

describe('версії', () => {
  const version = (id: string, status: TimetableVersionDto['status']): TimetableVersionDto => ({
    id,
    semesterId: 'sem',
    name: id,
    status,
    source: 'COPY',
    effectiveFrom: null,
    publishedAt: null,
    publishedBy: null,
    generationJobId: null,
    notes: null,
    createdAt: '2026-11-01T08:00:00Z',
    lessonCount: 0,
    hardConflicts: 0,
    softWarnings: 0,
    metrics: null,
  });

  it('за замовчуванням — версія з адреси, інакше чернетка, інакше опублікована', () => {
    const list = [version('pub', 'PUBLISHED'), version('draft', 'DRAFT')];
    expect(pickVersion(list, 'pub')?.id).toBe('pub');
    expect(pickVersion(list, 'missing')?.id).toBe('draft');
    expect(pickVersion([version('pub', 'PUBLISHED')], null)?.id).toBe('pub');
    expect(pickVersion([], null)).toBeNull();
  });

  describe('хто діє на дату (DOMAIN §6: опублікована останньою з тих, що набрали чинності)', () => {
    const TODAY = '2026-11-20';
    const published = (id: string, effectiveFrom: string, publishedAt: string, status: TimetableVersionDto['status'] = 'ARCHIVED') => ({
      ...version(id, status),
      effectiveFrom,
      publishedAt,
    });
    const autumn = published('autumn', '2026-09-01', '2026-08-31T07:00:00Z');
    const december = published('december', '2026-12-14', '2026-11-20T08:00:00Z', 'PUBLISHED');

    it('нова з майбутньої дати ще не діє, а попередня в архіві діє до дня перед нею', () => {
      const list = [december, autumn];
      expect(versionState(december, list, TODAY)).toBe('Опублікована, почне діяти з 14.12.2026');
      expect(versionState(autumn, list, TODAY)).toBe('Діє до 13.12.2026');
      expect(readOnlyReason(december, list, TODAY)).toMatch(/^Ця версія опублікована й почне діяти з 14\.12\.2026,/);
      expect(readOnlyReason(autumn, list, TODAY)).toMatch(/^Ця версія діє до 13\.12\.2026, далі її замінить новіша\./);
      // останній день старої й перший день нової
      expect(versionState(autumn, list, '2026-12-13')).toBe('Діє до 13.12.2026');
      expect(versionState(autumn, list, '2026-12-14')).toBe('Архів, діяла до 13.12.2026');
      expect(versionState(december, list, '2026-12-14')).toBe('Опублікована, діє з 14.12.2026');
      expect(readOnlyReason(autumn, list, '2026-12-14')).toBe('Архівна версія — лише для перегляду й порівняння.');
    });

    it('версія, яку замінили до її дати, не діяла жодного дня', () => {
      const replaced = { ...december, status: 'ARCHIVED' as const };
      const same = published('same', '2026-12-14', '2026-11-20T09:00:00Z', 'PUBLISHED');
      expect(versionState(replaced, [same, replaced, autumn], TODAY)).toBe('Архів, не діяла');
      expect(versionState(autumn, [same, replaced, autumn], TODAY)).toBe('Діє до 13.12.2026');
      const sooner = published('sooner', '2026-12-01', '2026-11-20T09:00:00Z', 'PUBLISHED');
      expect(versionState(replaced, [sooner, replaced, autumn], TODAY)).toBe('Архів, не діяла');
      expect(versionState(autumn, [sooner, replaced, autumn], TODAY)).toBe('Діє до 30.11.2026');
    });

    it('архівна, що ще має почати діяти, і версія без дат', () => {
      const later = published('later', '2026-12-21', '2026-11-20T09:00:00Z', 'PUBLISHED');
      const between = { ...december, status: 'ARCHIVED' as const };
      expect(versionState(between, [later, between, autumn], TODAY)).toBe('Діятиме з 14.12.2026 до 20.12.2026');
      expect(versionState(version('old', 'ARCHIVED'), [later], TODAY)).toBe('Архів');
      expect(versionState(version('draft', 'DRAFT'), [later], TODAY)).toBe('Чернетка');
      expect(readOnlyReason(version('draft', 'DRAFT'), [later], TODAY)).toBeNull();
    });

    it('коротко, для телефона', () => {
      expect(versionState(december, [december, autumn], TODAY, { short: true })).toBe('Почне діяти з 14.12.2026');
      expect(versionState(autumn, [december, autumn], TODAY, { short: true })).toBe('Діє до 13.12.2026');
    });

    it('діалог публікації: хто діятиме до нової дати, а хто так і не почне', () => {
      const plain = (date: string, list: TimetableVersionDto[]) => publicationEffects(list, date, TODAY).map((text) => text.replace(/\s/g, ' '));
      const list = [december, autumn];
      // раніше за ту, що чекає своєї дати: вона вже не почне діяти
      expect(plain('2026-12-01', list)).toEqual([
        expect.stringMatching(/^Поточна версія діятиме до 30 листопада 2026, потім піде в архів/),
        'Версія «december», яка мала діяти з 14 грудня 2026, не почне діяти й піде в архів.',
      ]);
      // пізніше: діятиме й вона
      expect(plain('2026-12-21', list)).toEqual([expect.stringMatching(/^Версія «december» діятиме до 20 грудня 2026, потім піде в архів/)]);
      expect(plain(TODAY, [{ ...autumn, status: 'PUBLISHED' }])).toEqual([expect.stringMatching(/^Поточна опублікована версія піде в архів/)]);
      expect(plain('2026-12-01', [version('draft', 'DRAFT')])).toEqual([]);
    });
  });

  it('публікувати пропонуємо з найближчого понеділка в межах семестру', () => {
    const semester: SemesterRef = { id: 's', name: 'I', startsOn: '2026-09-01', endsOn: '2026-12-30' };
    expect(defaultEffectiveFrom('2026-11-08', semester)).toBe('2026-11-09');
    expect(defaultEffectiveFrom('2026-11-09', semester)).toBe('2026-11-16');
    expect(defaultEffectiveFrom('2026-08-20', semester)).toBe('2026-09-01');
    expect(defaultEffectiveFrom('2026-12-29', semester)).toBe('2026-12-29');
  });
});

describe('текст клітинки дошки', () => {
  it('група бачить викладача й аудиторію — і рядком, і по частинах для вузької доріжки підгрупи', () => {
    const text = chipText(lesson({ subgroup: 1, teacher: 'Крисак', room: '110' }), 'group');
    expect(text.title).toBe('СТП');
    expect(text.lines).toEqual(['Крисак', 'ауд. 110']);
    expect(text.detail).toBe('Крисак · ауд. 110');
    expect(text.room).toBe('ауд. 110');
  });

  it('викладач на дошці — завжди прізвище з ініціалами', () => {
    const inna = { ...lesson({}), teacher: { id: 't-inna', shortName: 'Овчар Ін.М.', displayName: 'Овчар' } };
    expect(chipText(inna, 'group').lines[0]).toBe('Овчар Ін. М.');
    expect(chipText(inna, 'room').lines).toEqual(['СТП', 'Овчар Ін. М.']);
  });

  it('викладач бачить групу з підгрупою, а без аудиторії не лишається порожнього рядка', () => {
    const text = chipText(lesson({ subgroup: 2, room: null }), 'teacher');
    expect(text.title).toBe('4КІ1/2');
    expect(text.lines).toEqual(['СТП']);
    expect(text.room).toBeNull();
  });
});

describe('конфлікти лише показаних рядків', () => {
  const lesson = (id: string) => ({ id }) as TemplateLessonDto;
  const warning = (ids: string[]) => ({ lessonIds: ids, message: ids.join(',') });

  it('під пошуком — лише ті, що зачіпають пари видимих рядків; без фільтра — усі', () => {
    const all = [warning(['ki2-a']), warning(['rt1-a']), warning([])];
    const visible = [{ lessons: [lesson('ki2-a'), lesson('ki2-b')] }];
    expect(conflictsOfVisible(all, visible, true)?.map((c) => c.message)).toEqual(['ki2-a']);
    expect(conflictsOfVisible(all, visible, false)).toBe(all);
    expect(conflictsOfVisible(undefined, visible, true)).toBeUndefined();
  });

  it('звужено — пошук, курс, відділення чи «лише з конфліктами»', () => {
    const none = { courses: [], department: null, query: '', conflictsOnly: false };
    expect(filtersActive(none)).toBe(false);
    expect(filtersActive({ ...none, query: '  ' })).toBe(false);
    expect(filtersActive({ ...none, query: '4КІ2' })).toBe(true);
    expect(filtersActive({ ...none, courses: [4] })).toBe(true);
  });
});
