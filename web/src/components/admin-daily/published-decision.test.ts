// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { AffectedLesson } from '@/api/admin-daily';
import type { AbsenceDto, ChangeDto, LessonView } from '@/api/types';
import { prefillFromPublished, publishedLessons } from './changes/new-change';
import { changesAfter, currentDecision, distinctLessons, isObjection, refusedChanges, removesLesson, returnedBy, revisionOf, tallyEntries, toEntries, type LessonEntry } from './model';

/** Рішення, яке вже в розпорядженні, і те, чим його змінюють: пару поставила перша зміна, а друга — про цю нову пару. */
const DISCIPLINE = { id: 'd-stp', shortName: 'СТП', name: 'Сучасні технології проєктування', color: null };
const OTHER = { id: 'd-dk', shortName: 'ДК', name: 'Ділові комунікації', color: null };
const teacher = (id: string) => ({ id, shortName: id, displayName: id });
const room = (name: string) => ({ id: `r-${name}`, name, type: 'CLASSROOM' as const });
const at = (minute: number) => `2026-11-20T08:${String(minute).padStart(2, '0')}:00Z`;

function change(id: string, patch: Partial<ChangeDto>): ChangeDto {
  return {
    id,
    kind: 'REPLACE_DISCIPLINE',
    status: 'CONFIRMED',
    date: '2026-11-20',
    pairFrom: 3,
    pairTo: 3,
    group: { id: 'g', code: '4КІ2', course: 4 },
    subgroup: 0,
    original: { discipline: OTHER, teacher: teacher('Паламарчук'), room: room('203') },
    new: { discipline: DISCIPLINE, teacher: teacher('Кренцін'), room: null },
    secondSubgroup: null,
    absenceId: null,
    originalLessonId: 'l-1',
    createdAt: at(0),
    history: [],
    supersededBy: null,
    ...patch,
  } as unknown as ChangeDto;
}

const published = change('c-1', { status: 'APPLIED', absenceId: 'a-1' });
/** Про пару, яку поставила `published`: її id клієнт не знає, а хто й що веде — знає. */
const followUp = (id: string, patch: Partial<ChangeDto> = {}) =>
  change(id, {
    kind: 'REPLACE_TEACHER',
    originalLessonId: 'l-created',
    original: { discipline: DISCIPLINE, teacher: teacher('Кренцін'), room: room('203') },
    new: { discipline: DISCIPLINE, teacher: teacher('Щегоцька'), room: null },
    createdAt: at(10),
    ...patch,
  });

const absence = { id: 'a-1', teacher: teacher('Паламарчук'), dateFrom: '2026-11-20', dateTo: '2026-11-20', pairs: null } as unknown as AbsenceDto;
const lesson = { id: 'l-1', pair: 3, startsAt: '11:00', endsAt: '12:20', subgroup: 0, kind: 'CANCELLED', group: published.group } as unknown as LessonView;
const item = (decision: ChangeDto): AffectedLesson =>
  ({ date: '2026-11-20', lesson, decision: { changeId: decision.id, status: decision.status, kind: decision.kind }, asSubstitute: false });
const entryFor = (changes: ChangeDto[]): LessonEntry => toEntries(absence, [item(published)], new Map(changes.map((c) => [c.id, c])))[0]!;
const ids = (changes: readonly ChangeDto[]) => changes.map((c) => c.id);

describe('зняту пару всієї групи повертають підгрупам окремо', () => {
  const nothing = { discipline: null, teacher: null, room: null };
  const removed = change('c-off', { kind: 'CANCEL', status: 'APPLIED', new: nothing });
  const back = (id: string, subgroup: number) =>
    change(id, { kind: 'ADDITIONAL', status: 'APPLIED', subgroup, originalLessonId: null, original: nothing, createdAt: at(20) });

  it('одна підгрупа — ще не повернення, обидві — так', () => {
    expect(returnedBy(removed, [removed, back('c-1', 1)])).toBeNull();
    expect(revisionOf(removed, [removed, back('c-1', 1)])).toBeNull();
    expect(returnedBy(removed, [removed, back('c-1', 1), back('c-2', 2)])?.id).toBe('c-2');
    expect(revisionOf(removed, [removed, back('c-1', 1), back('c-2', 2)])).toBe('corrected');
  });
});

describe('чим змінили опубліковане рішення', () => {
  it('впізнаємо нову зміну за парою, яку поставило рішення: дата, група, пара, викладач і дисципліна', () => {
    const next = followUp('c-2');
    expect(ids(changesAfter(published, [published, next]))).toEqual(['c-2']);
    for (const patch of [
      { date: '2026-11-21' },
      { group: { id: 'g-2', code: '4КІ1', course: 4 } },
      { pairFrom: 4, pairTo: 4 },
      { original: { discipline: DISCIPLINE, teacher: teacher('Крисак'), room: null } },
      { original: { discipline: OTHER, teacher: teacher('Кренцін'), room: null } },
      { originalLessonId: null },
      { status: 'CANCELLED' },
      { status: 'DECLINED' },
    ] as Partial<ChangeDto>[]) {
      expect(changesAfter(published, [followUp('c-2', patch)])).toEqual([]);
    }
    // інше рішення про ту саму вихідну пару — не «після публікації», а його попередник
    expect(changesAfter(published, [change('c-0', { status: 'CONFIRMED' })])).toEqual([]);
    // поки рішення не опубліковане, змінювати його виправленням нема чого
    expect(changesAfter({ ...published, status: 'CONFIRMED' }, [next])).toEqual([]);
  });

  it('дві опубліковані: пізнішу знає сервер, без нього — та, яку створили пізніше', () => {
    const next = followUp('c-2', { status: 'APPLIED' });
    expect(ids(changesAfter(published, [next]))).toEqual(['c-2']);
    expect(changesAfter({ ...published, createdAt: at(20) }, [next])).toEqual([]);
    const known = { ...published, createdAt: at(20), supersededBy: { changeId: 'c-2', kind: 'REPLACE_TEACHER', orderId: null } } as ChangeDto;
    expect(ids(changesAfter(known, [next]))).toEqual(['c-2']);
  });

  it('рядок пари показує нове рішення, а опубліковане лишається поруч', () => {
    const next = followUp('c-2');
    expect(entryFor([published])).toEqual({ absence, item: item(published), state: 'applied', change: published });
    expect(entryFor([published, next])).toMatchObject({ state: 'confirmed', change: { id: 'c-2' }, replaced: [{ id: 'c-1' }] });
    expect(entryFor([published, followUp('c-2', { kind: 'CANCEL', new: { discipline: null, teacher: null, room: null } })]).state).toBe('cancelled');
    expect(entryFor([published, followUp('c-2', { status: 'PENDING_CONFIRMATION' })]).state).toBe('pending');
    // від нового рішення відмовилися чи його скасували — діє те, що в розпорядженні
    for (const status of ['DECLINED', 'CANCELLED'] as const) {
      expect(entryFor([published, followUp('c-2', { status })])).toEqual({ absence, item: item(published), state: 'applied', change: published });
    }
  });

  it('ланцюжок виправлень: діє останнє рішення, найдавніше опубліковане — перше', () => {
    const second = followUp('c-2', { status: 'APPLIED' });
    const third = followUp('c-3', { original: second.new, new: { discipline: DISCIPLINE, teacher: teacher('Колесник'), room: null }, createdAt: at(20), originalLessonId: 'l-3' });
    const entry = entryFor([third, published, second]);
    expect(entry.change?.id).toBe('c-3');
    expect(ids(entry.replaced!)).toEqual(['c-1', 'c-2']);
  });

  it('пару повернули тому самому викладачеві: ланцюжок не зациклюється', () => {
    const second = followUp('c-2', { status: 'APPLIED' });
    const back = followUp('c-3', { status: 'APPLIED', original: second.new, new: published.new, createdAt: at(20), originalLessonId: 'l-3' });
    const { change: current, replaced } = currentDecision(published, [published, second, back]);
    expect(current.id).toBe('c-3');
    expect(ids(replaced)).toEqual(['c-1', 'c-2']);
  });

  it('заміна аудиторії рішення не заміняє: рядок той самий, а зміну названо окремо', () => {
    const moved = followUp('c-room', { kind: 'ROOM_CHANGE', new: { discipline: null, teacher: null, room: room('9') } });
    const entry = entryFor([published, moved]);
    expect(entry).toMatchObject({ state: 'applied', change: { id: 'c-1' }, later: [{ id: 'c-room' }] });
    expect(entry.replaced).toBeUndefined();
    // а рішення, прийняте вже після переїзду, — заміняє
    const after = followUp('c-3', { createdAt: at(20), originalLessonId: 'l-3' });
    expect(entryFor([published, { ...moved, status: 'APPLIED' }, after])).toMatchObject({ change: { id: 'c-3' } });
  });

  it('блок і поділ на підгрупи: змінено одну з пар — рішення діє, усі — уже ні', () => {
    const split = { ...published, new: { ...published.new, teacher: teacher('Гарболінська') }, secondSubgroup: { teacher: teacher('Прокопчук'), room: null } } as ChangeDto;
    const first = followUp('c-2', { subgroup: 1, original: { discipline: DISCIPLINE, teacher: teacher('Гарболінська'), room: null } });
    const second = followUp('c-3', { subgroup: 2, original: { discipline: DISCIPLINE, teacher: teacher('Прокопчук'), room: null }, originalLessonId: 'l-4' });
    expect(currentDecision(split, [first])).toMatchObject({ change: { id: 'c-1' }, replaced: [], later: [{ id: 'c-2' }] });
    expect(revisionOf(split, [first])).toBeNull();
    expect(revisionOf(split, [first, second])).toBe('prepared');
    expect(revisionOf(split, [{ ...first, status: 'APPLIED' }, { ...second, status: 'APPLIED' }])).toBe('corrected');
    const block = { ...published, kind: 'BLOCK', pairFrom: 2, pairTo: 3 } as ChangeDto;
    expect(currentDecision(block, [followUp('c-2')])).toMatchObject({ change: { id: 'c-1' }, later: [{ id: 'c-2' }] });
    expect(revisionOf(published, [])).toBeNull();
  });

  it('дві заміни аудиторії поспіль: перша знає, що діє вже друга; нова аудиторія іншого рішення не заміняє', () => {
    const moved = (id: string, name: string, patch: Partial<ChangeDto>) =>
      followUp(id, { kind: 'ROOM_CHANGE', new: { discipline: null, teacher: null, room: room(name) }, ...patch });
    const first = moved('c-2', '208', { status: 'APPLIED' });
    const second = moved('c-3', '305', { originalLessonId: 'l-moved', createdAt: at(20) });
    expect(revisionOf(first, [first, second])).toBe('prepared');
    expect(revisionOf(first, [first, { ...second, status: 'APPLIED' }])).toBe('corrected');
    expect(revisionOf(published, [published, second])).toBeNull();
  });
});

describe('зняту розпорядженням пару повернули', () => {
  const nothing = { discipline: null, teacher: null, room: null };
  const removed = { ...published, kind: 'CANCEL', new: nothing } as ChangeDto;
  const back = (patch: Partial<ChangeDto> = {}) =>
    change('c-back', { kind: 'ADDITIONAL', status: 'APPLIED', originalLessonId: null, original: nothing, createdAt: at(10), ...patch });
  const rowOf = (changes: ChangeDto[]) => toEntries(absence, [item(removed)], new Map(changes.map((c) => [c.id, c])))[0]!;

  it('додаткова на тому самому місці: рішення змінено, а рядок знає, чим повернули', () => {
    expect(revisionOf(removed, [removed, back()])).toBe('corrected');
    expect(revisionOf(removed, [removed, back({ status: 'CONFIRMED' })])).toBe('prepared');
    expect(rowOf([removed, back()])).toMatchObject({ state: 'applied', change: { id: 'c-1' }, returned: { id: 'c-back' } });
  });

  it('інше місце, відмова, скасована чи давніша додаткова пари не повертають', () => {
    for (const patch of [
      { date: '2026-11-21' },
      { group: { id: 'g-2', code: '4КІ1', course: 4 } },
      { pairFrom: 4, pairTo: 4 },
      { subgroup: 1 },
      { status: 'DECLINED' },
      { status: 'CANCELLED' },
      { createdAt: '2026-11-20T07:00:00Z' },
    ] as Partial<ChangeDto>[]) {
      expect(revisionOf(removed, [removed, back(patch)])).toBeNull();
      expect(rowOf([removed, back(patch)]).returned).toBeUndefined();
    }
    // рішення, яке пару не знімало, додаткова не «повертає»
    expect(revisionOf(published, [published, back()])).toBeNull();
  });

  it('повернену зняли ще раз: пари знову немає, і повернути її з картки знову можна', () => {
    const again = change('c-again', {
      kind: 'CANCEL',
      status: 'APPLIED',
      originalLessonId: 'l-back',
      original: { discipline: DISCIPLINE, teacher: teacher('Кренцін'), room: null },
      new: nothing,
      createdAt: at(20),
    });
    expect(rowOf([removed, back(), again]).returned).toBeUndefined();
    // а повернену, яку віддали іншому, картка називає з новим викладачем
    const handed = followUp('c-handed', { status: 'APPLIED', originalLessonId: 'l-back', createdAt: at(20) });
    expect(rowOf([removed, back(), handed]).returned?.id).toBe('c-handed');
  });
});

describe('«Не можу» після публікації', () => {
  const objection = { ...published, approvalMode: 'NOTIFY', teacherAnswer: 'DECLINE' } as ChangeDto;
  const rowOf = (changes: ChangeDto[]) => toEntries(absence, [item(objection)], new Map(changes.map((c) => [c.id, c])))[0]!;

  it('просить рішення, доки його немає; виправлення вийшло — більше не просить', () => {
    expect(isObjection(objection)).toBe(true);
    expect(rowOf([objection]).state).toBe('objected');
    expect(rowOf([objection, followUp('c-2')]).state).toBe('confirmed');
    const settled = { ...objection, supersededBy: { changeId: 'c-2', kind: 'REPLACE_TEACHER', orderId: 'o' } } as ChangeDto;
    expect(isObjection(settled)).toBe(false);
    expect(rowOf([settled, followUp('c-2', { status: 'APPLIED' })])).toMatchObject({ state: 'applied', change: { id: 'c-2' } });
  });

  it('зміна без відсутності просить того самого поза рядками; у рядку пари її вдруге не рахуємо', () => {
    const own = { ...objection, id: 'c-own', absenceId: null } as ChangeDto;
    expect(ids(refusedChanges([], [own], []))).toEqual(['c-own']);
    expect(refusedChanges([], [own, followUp('c-2')], [])).toEqual([]);
    // інша аудиторія викладача не знаходить
    expect(ids(refusedChanges([], [own, followUp('c-2', { kind: 'ROOM_CHANGE', new: { discipline: null, teacher: null, room: room('9') } })], []))).toEqual(['c-own']);
    expect(refusedChanges([rowOf([objection])], [objection], [])).toEqual([]);
  });

  it('відсутність скасували, а заперечення лишилося: просить, хоч рядка пари вже немає', () => {
    const own = { ...objection, id: 'c-own', absenceId: absence.id } as ChangeDto;
    expect(refusedChanges([], [own], [absence])).toEqual([]);
    expect(ids(refusedChanges([], [own], []))).toEqual(['c-own']);
  });

  it('від нового рішення теж відмовилися: пара вже просить дії у своєму рядку — це одна проблема, а не дві', () => {
    const refused = followUp('c-2', { status: 'DECLINED' });
    expect(refusedChanges([rowOf([objection, refused])], [objection, refused], [])).toEqual([]);
    // без заперечення проти опублікованого пара в рядку спокійна — відмову видно окремо
    expect(ids(refusedChanges([entryFor([published, refused])], [published, refused], []))).toEqual(['c-2']);
  });

  it('опублікованого замінника теж не буде: пара у двох відсутніх, а рахується раз', () => {
    const next = followUp('c-2', { absenceId: 'a-2' });
    const substitute = { id: 'a-2', teacher: teacher('Кренцін') } as unknown as AbsenceDto;
    const own = toEntries(substitute, [{ ...item(next), lesson: { ...lesson, id: 'l-created', kind: 'SUBSTITUTED' } }], new Map([[next.id, next]]))[0]!;
    const rows = distinctLessons([entryFor([published, next]), own]);
    expect(rows.map((row) => row.absence.id)).toEqual(['a-2']);
    expect(tallyEntries(rows)).toMatchObject({ done: 1, total: 1 });
  });
});

describe('опубліковане рішення → форма', () => {
  it('пару, яку воно поставило, змінюють: група, дата й пара відомі, лишається обрати нове', () => {
    expect(prefillFromPublished(published)).toEqual({
      groupId: 'g',
      groupCode: '4КІ2',
      date: '2026-11-20',
      mode: 'teacher',
      disciplineId: null,
      published: { changeId: 'c-1', pairs: [3], sides: [{ disciplineId: 'd-stp', teacherId: 'Кренцін' }] },
    });
    // заміна аудиторії: пара й далі того самого викладача, форма — одразу на аудиторії
    const moved = { ...published, kind: 'ROOM_CHANGE', new: { discipline: null, teacher: null, room: room('9') } } as ChangeDto;
    expect(prefillFromPublished(moved)).toMatchObject({ mode: 'room', published: { sides: [{ disciplineId: 'd-dk', teacherId: 'Паламарчук' }] } });
    // неопубліковане й скасоване змінюють звичним шляхом
    for (const status of ['CONFIRMED', 'PENDING_CONFIRMATION', 'DECLINED', 'CANCELLED'] as const) {
      expect(prefillFromPublished({ ...published, status })).toBeNull();
    }
  });

  it('скасовану пару повертають додатковою: та сама пара, дисципліна й аудиторія, а відсутнього не підказуємо', () => {
    const removed = { ...published, kind: 'CANCEL', subgroup: 2, new: { discipline: null, teacher: null, room: null } } as ChangeDto;
    expect(removesLesson(removed)).toBe(true);
    expect(prefillFromPublished(removed)).toEqual({
      groupId: 'g',
      groupCode: '4КІ2',
      date: '2026-11-20',
      mode: 'additional',
      restores: true,
      disciplineId: 'd-dk',
      lessonId: 'l-1',
      pairs: [3],
      subgroup: 2,
      roomId: 'r-203',
      absentTeacherId: 'Паламарчук',
      ownTeacherId: 'Паламарчук',
    });
    // без відсутності викладач на місці — його й підкаже навантаження
    expect(prefillFromPublished({ ...removed, absenceId: null })).toMatchObject({ absentTeacherId: null, ownTeacherId: 'Паламарчук' });
    // «вичитано» з іншою дисципліною пару лишає
    expect(removesLesson({ ...published, kind: 'DISCIPLINE_FINISHED' })).toBe(false);
    expect(removesLesson({ kind: 'DISCIPLINE_FINISHED', new: { discipline: null, teacher: null, room: null } })).toBe(true);
  });

  it('пари рішення в розкладі групи: за зміною, а після переїзду в іншу аудиторію — за викладачем і дисципліною', () => {
    const decision = prefillFromPublished({ ...published, kind: 'BLOCK', pairFrom: 2, pairTo: 3 })!.published!;
    const view = (id: string, patch: Partial<LessonView>): LessonView =>
      ({ id, pair: 3, kind: 'BLOCK', changeId: 'c-1', discipline: DISCIPLINE, teacher: teacher('Кренцін'), ...patch }) as unknown as LessonView;
    const day = [
      view('second', { pair: 2 }),
      view('moved', { kind: 'ROOM_CHANGED', changeId: 'c-room' }),
      // той самий викладач і дисципліна, але за розкладом чи на іншій парі, — не з цього рішення
      view('regular', { kind: 'REGULAR', changeId: null }),
      view('later', { pair: 5, changeId: 'c-9' }),
      view('other', { changeId: 'c-9', teacher: teacher('Крисак') }),
      view('cancelled', { kind: 'CANCELLED' }),
    ];
    expect(publishedLessons(day, decision).map((l) => l.id)).toEqual(['second', 'moved']);
  });
});
