import { describe, expect, it } from 'vitest';
import type { LessonView } from '@/api/types';
import { daySlots, lessonCounterpart, lessonSummary, lessonsByPair, pairRange, roomLabel, rowTimes, vacatedPairs } from './schedule';

function lesson(pair: number, overrides: Partial<LessonView> = {}): LessonView {
  return {
    id: `l-${pair}-${overrides.subgroup ?? 0}`,
    pair,
    startsAt: '08:30',
    endsAt: '09:30',
    discipline: { id: 'd1', shortName: 'СТП', name: 'Сучасні технології проєктування', color: null },
    teacher: { id: 't1', shortName: 'Кренцін М.Д.', displayName: 'Кренцін' },
    room: { id: 'r1', name: '301', type: 'COMPUTER_LAB' },
    group: { id: 'g1', code: '4КІ1', course: 4 },
    subgroup: 0,
    kind: 'REGULAR',
    online: false,
    original: null,
    reasonText: null,
    changeId: null,
    ...overrides,
  };
}

describe('блок пар від старішого core', () => {
  const bells = [
    { pair: 1, startsAt: '08:30', endsAt: '09:30' },
    { pair: 2, startsAt: '09:40', endsAt: '10:40' },
  ];

  it('кожна пара блоку закінчується за своїм дзвінком; решти занять і блоку без дзвінків не чіпаємо', () => {
    const block = [1, 2].map((pair) => lesson(pair, { kind: 'BLOCK', changeId: 'b', endsAt: '10:40' }));
    expect(daySlots({ lessons: block }, bells).flatMap((slot) => slot.lessons.map((l) => l.endsAt))).toEqual(['09:30', '10:40']);
    expect(lessonsByPair(block).get(1)).toEqual([block[0]]);
    const regular = lesson(1, { endsAt: '09:15' });
    expect(lessonsByPair([regular], bells).get(1)).toEqual([regular]);
  });
});

describe('пара, звільнена перенесенням', () => {
  // 1ВЕ, четвер 19.11 на стенді: ФіА перенесли з 2 пари на 1, на 2 нічого не стоїть
  const moved = lesson(1, { id: 'moved', kind: 'MOVED', original: { discipline: null, teacher: null, room: null, pair: 2 } });

  it('звільнена пара — «Пари не буде» з перенесеним заняттям, а не вікно; обмін двох пар нічого не звільняє', () => {
    expect([...vacatedPairs([moved, lesson(3)])]).toEqual([[2, [moved]]]);
    expect(vacatedPairs([moved, lesson(2)]).size).toBe(0);
    const slots = daySlots({ lessons: [moved, lesson(3)] });
    expect(slots.map((s) => [s.pair, s.isWindow, s.movedAway.map((l) => l.id)])).toEqual([
      [1, false, []],
      [2, true, ['moved']],
      [3, false, []],
    ]);
    // справжнє вікно лишається вікном
    expect(daySlots({ lessons: [lesson(1), lesson(3)] })[1]?.movedAway).toEqual([]);
  });

  it('речення для екранного диктора — порядковим числівником зі звичайним дефісом', () => {
    expect(lessonSummary(moved)).toContain('Перенесено з 2-ї пари.');
  });

  it('звільнена пара за межами занять дня теж має рядок: у сітці — лише з withVacated', () => {
    const late = lesson(1, { id: 'late', kind: 'MOVED', original: { discipline: null, teacher: null, room: null, pair: 4 } });
    expect(daySlots({ lessons: [late] }).map((s) => s.pair)).toEqual([1, 2, 3, 4]);
    expect(pairRange([{ lessons: [late] }])).toEqual({ first: 1, last: 1 });
    expect(pairRange([{ lessons: [late] }], { withVacated: true })).toEqual({ first: 1, last: 4 });
  });
});

describe('daySlots', () => {
  it('позначає порожню пару між заняттями як вікно', () => {
    const slots = daySlots({ lessons: [lesson(1), lesson(3)] });
    expect(slots.map((s) => [s.pair, s.isWindow])).toEqual([
      [1, false],
      [2, true],
      [3, false],
    ]);
  });

  it('бере час із дзвінків, навіть для вікна', () => {
    const slots = daySlots({ lessons: [lesson(1), lesson(3)] }, [
      { pair: 1, startsAt: '08:30', endsAt: '09:30' },
      { pair: 2, startsAt: '09:40', endsAt: '10:40' },
      { pair: 3, startsAt: '11:00', endsAt: '12:00' },
    ]);
    expect(slots[1]).toMatchObject({ startsAt: '09:40', endsAt: '10:40' });
  });

  it('ставить підгрупи по порядку', () => {
    const slots = daySlots({ lessons: [lesson(4, { subgroup: 2 }), lesson(4, { subgroup: 1 })] });
    expect(slots[0]?.lessons.map((l) => l.subgroup)).toEqual([1, 2]);
  });

  it('порожній день — без слотів', () => {
    expect(daySlots({ lessons: [] })).toEqual([]);
  });
});

describe('межі та час сітки тижня', () => {
  it('знаходить діапазон пар', () => {
    expect(pairRange([{ lessons: [lesson(2)] }, { lessons: [lesson(1), lesson(4)] }])).toEqual({ first: 1, last: 4 });
    expect(pairRange([{ lessons: [] }])).toBeNull();
  });

  it('бере найчастіший час пари (пʼятниця з іншим дзвінком не ламає рядок)', () => {
    const times = rowTimes([
      { lessons: [lesson(4, { startsAt: '12:10', endsAt: '13:10' })] },
      { lessons: [lesson(4, { startsAt: '12:10', endsAt: '13:10' })] },
      { lessons: [lesson(4, { startsAt: '12:20', endsAt: '13:20' })] },
    ]);
    expect(times.get(4)).toEqual({ startsAt: '12:10', endsAt: '13:10' });
  });
});

describe('підписи клітинки', () => {
  it('показує викладача для групи і групу для викладача', () => {
    // у клітинці — завжди прізвище з ініціалами
    expect(lessonCounterpart(lesson(1), 'group')).toBe('Кренцін М. Д.');
    expect(lessonCounterpart(lesson(1), 'teacher')).toBe('4КІ1');
    expect(lessonCounterpart(lesson(1), 'room')).toBe('4КІ1 · Кренцін М. Д.');
  });

  it('додає «ауд.» лише до номерів', () => {
    expect(roomLabel('301')).toBe('ауд.\u00a0301');
    expect(roomLabel('с.з.')).toBe('с.з.');
    expect(roomLabel(null)).toBeNull();
  });
});

describe('речення для читача екрана', () => {
  const plain = (text: string) => text.replaceAll('\u00a0', ' ');

  it('каже все, що видно в клітинці', () => {
    expect(plain(lessonSummary(lesson(2)))).toBe('2 пара, 08:30–09:30. Сучасні технології проєктування, Кренцін М. Д., аудиторія 301.');
  });

  it('не ставить другої крапки після ініціалів і скорочень', () => {
    const teacher = { id: 't2', shortName: 'Прудиус І.В.', displayName: 'Прудиус' };
    expect(plain(lessonSummary(lesson(2, { room: null })))).toMatch(/Кренцін М\. Д\.$/);
    expect(lessonSummary(lesson(2, { room: { id: 'r2', name: 'с.з.', type: 'GYM' } }))).toMatch(/аудиторія с\.з\.$/);
    const replaced = lesson(2, { kind: 'SUBSTITUTED', original: { discipline: null, teacher, room: null, pair: null }, reasonText: 'Відп.' });
    expect(plain(lessonSummary(replaced))).toContain('Заміна, замість: Прудиус І. В. ');
    const moved = lesson(2, { kind: 'ROOM_CHANGED', original: { discipline: null, teacher: null, room: { id: 'r2', name: 'с.з.', type: 'GYM' }, pair: null } });
    expect(lessonSummary(moved)).toMatch(/Інша аудиторія, була с\.з\.$/);
    for (const text of [lessonSummary(replaced), lessonSummary(moved)]) expect(text).not.toContain('..');
  });
});

it('обʼєднання підгруп: читач екрана чує, що пара для обох; без ознаки (старіший сервер) — як було', () => {
  const merged = lesson(3, { kind: 'SUBSTITUTED' });
  expect(lessonSummary({ ...merged, mergedSubgroups: true })).toContain(' Обидві підгрупи разом. Заміна');
  expect(lessonSummary(merged)).not.toContain('підгрупи');
});
