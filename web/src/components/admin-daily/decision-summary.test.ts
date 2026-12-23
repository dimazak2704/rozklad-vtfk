import { describe, expect, it } from 'vitest';
import type { ChangeDto } from '@/api/types';
import { decidedMessage } from './changes/useDecisionActions';
import { changeSummary, decisionSummary, movedRoomText, NBSP, newSideText, originalSideText, splitTeachersText } from './format';

const room = (name: string) => ({ id: name, name, type: 'CLASSROOM' });
const change = (patch: Partial<ChangeDto>): ChangeDto =>
  ({
    id: 'c1',
    kind: 'SWAP',
    status: 'CONFIRMED',
    approvalMode: 'AUTO',
    date: '2026-11-19',
    pairFrom: 1,
    pairTo: 1,
    swapFromPair: 2,
    group: { id: 'g', code: '1ВЕ' },
    original: { discipline: { shortName: 'ФК' }, teacher: null, room: room('406') },
    new: { discipline: { shortName: 'ФіА' }, teacher: null, room: room('406') },
    history: [],
    ...patch,
  }) as unknown as ChangeDto;

describe('слова рішення — ті самі, що на сторінці групи й на «Замінах»', () => {
  it('перенесена пара — «Перенесено з 2-ї пари», а не «Переставлено»', () => {
    expect(decisionSummary(change({}))).toBe(`Перенесено з 2\u2011ї${NBSP}пари: ФіА`);
    expect(decisionSummary(change({ swapFromPair: null }))).toBe('Перенесено: ФіА');
    expect(decidedMessage(change({}), () => '')).toBe(`Перенесено пару — 1ВЕ, 1${NBSP}пара`);
  });

  it('сповіщення про рішення: пара однієї підгрупи — сказано, якої; обидві — лише група', () => {
    expect(decidedMessage(change({ kind: 'CANCEL', subgroup: 2 }), () => '')).toBe(`Знято пару — 1ВЕ (2 п/г), 1${NBSP}пара`);
    expect(decidedMessage(change({ kind: 'MERGE_SUBGROUPS', subgroup: 2 }), () => '')).toBe(`Призначено ФіА на обидві підгрупи — 1ВЕ, 1${NBSP}пара`);
  });

  it('зміна аудиторії — «Інша аудиторія: 406 → 404»', () => {
    const roomChange = change({ kind: 'ROOM_CHANGE', swapFromPair: null, new: { discipline: null, teacher: null, room: room('404') } as ChangeDto['new'] });
    expect(decisionSummary(roomChange)).toBe('Інша аудиторія: 406 → 404');
    expect(decisionSummary({ ...roomChange, original: { ...roomChange.original, room: null } })).toBe('Інша аудиторія: 404');
    expect(decisionSummary({ ...roomChange, new: { ...roomChange.new, room: null } })).toBe('Інша аудиторія');
  });
});

describe('рішення поза рядком своєї пари', () => {
  const teacher = (shortName: string) => ({ id: shortName, shortName, displayName: shortName });
  const name = (t: { shortName: string }) => t.shortName;
  const math = { discipline: { shortName: 'Матем.' }, teacher: teacher('Стахова О. А.'), room: room('307') };
  const nothing = { discipline: null, teacher: null, room: null };
  const of = (kind: ChangeDto['kind'], next: unknown = nothing, patch: Partial<ChangeDto> = {}) =>
    changeSummary(change({ kind, swapFromPair: null, original: math as ChangeDto['original'], new: next as ChangeDto['new'], ...patch }), name);

  it('називає й пару, про яку рішення', () => {
    expect(of('CANCEL')).toBe('Матем. · Стахова О. А. — пари не буде');
    expect(of('DISCIPLINE_FINISHED')).toBe('Матем. · Стахова О. А. — вичитано, пари не буде');
    const physics = { discipline: { shortName: 'ФіА' }, teacher: teacher('Грабенко О. А.'), room: null };
    for (const kind of ['REPLACE_TEACHER', 'REPLACE_DISCIPLINE', 'DISCIPLINE_FINISHED'] as const) {
      expect(of(kind, physics)).toBe('Матем. · Стахова О. А. → ФіА · Грабенко О. А.');
    }
    expect(of('ROOM_CHANGE', { ...nothing, room: room('9') })).toBe('Матем. · Стахова О. А. — інша аудиторія: 307 → 9');
  });

  it('додаткова пара й блок нічого не заміняють: лише те, що буде', () => {
    const block = { discipline: { shortName: 'ЗУ' }, teacher: teacher('Ємельяненко С. П.'), room: room('204') };
    expect(of('ADDITIONAL', block, { original: nothing })).toBe('Додаткова пара: ЗУ — Ємельяненко С. П.');
    expect(of('BLOCK', block, { original: nothing })).toBe('Блок пар: ЗУ — Ємельяненко С. П.');
  });
});

describe('куди перейде пара за рішенням', () => {
  const replaced = change({ kind: 'REPLACE_DISCIPLINE', swapFromPair: null, original: { ...change({}).original, room: room('413') as ChangeDto['original']['room'] } });

  it('інша аудиторія — звідки й куди; та сама чи невідома — нічого', () => {
    expect(movedRoomText({ ...replaced, new: { ...replaced.new, room: room('208') } } as ChangeDto)).toBe('Інша аудиторія: 413 → 208');
    expect(movedRoomText({ ...replaced, new: { ...replaced.new, room: room('413') } } as ChangeDto)).toBeNull();
    expect(movedRoomText({ ...replaced, new: { ...replaced.new, room: null } })).toBeNull();
  });

  it('додаткова пара — просто аудиторія; заміна аудиторії й скасування кажуть про неї самі', () => {
    expect(movedRoomText({ ...replaced, kind: 'ADDITIONAL', original: { discipline: null, teacher: null, room: null }, new: { ...replaced.new, room: room('14') } } as ChangeDto)).toBe(`Аудиторія${NBSP}14`);
    expect(movedRoomText({ ...replaced, kind: 'ROOM_CHANGE', new: { ...replaced.new, room: room('208') } } as ChangeDto)).toBeNull();
    expect(movedRoomText({ ...replaced, kind: 'CANCEL', new: { ...replaced.new, room: room('208') } } as ChangeDto)).toBeNull();
  });
});

describe('пара всієї групи, поділена на підгрупи', () => {
  const teacher = (id: string, shortName: string) => ({ id, shortName, displayName: shortName });
  const name = (t: { shortName: string }) => t.shortName;
  const eng = { id: 'd-eng', shortName: 'Ін.мова' };
  const split = change({
    kind: 'REPLACE_DISCIPLINE',
    swapFromPair: null,
    subgroup: 0,
    new: { discipline: eng, teacher: teacher('t1', 'Гарболінська І. В.'), room: room('11') } as ChangeDto['new'],
    secondSubgroup: { discipline: eng, teacher: teacher('t2', 'Прокопчук М. О.'), room: null } as ChangeDto['new'],
  });

  it('у списках — дисципліна й обидва викладачі з підгрупами', () => {
    expect(decisionSummary(split, name)).toBe(`Ін.мова: Гарболінська І. В. (1${NBSP}п.) / Прокопчук М. О. (2${NBSP}п.)`);
    expect(newSideText(split, name)).toBe(`Ін.мова · Гарболінська І. В. (1${NBSP}п., ауд.${NBSP}11) / Прокопчук М. О. (2${NBSP}п.)`);
    expect(movedRoomText(split)).toBeNull(); // кожна підгрупа — зі своєю аудиторією в самому рядку
    // аудиторія 2 підгрупи — лише вказана
    expect(splitTeachersText(split, name, true)).toBe(`Гарболінська І. В. (1${NBSP}п., ауд.${NBSP}11) / Прокопчук М. О. (2${NBSP}п.)`);
  });

  it('1 підгрупа без вказаної аудиторії лишається в аудиторії пари (як core), 2-га — без аудиторії', () => {
    const noRoom = change({ ...split, new: { ...split.new, room: null } });
    expect(splitTeachersText(noRoom, name, true)).toBe(`Гарболінська І. В. (1${NBSP}п., ауд.${NBSP}406) / Прокопчук М. О. (2${NBSP}п.)`);
  });

  it('звичайна взаємна заміна — як раніше (core без поля чи null)', () => {
    const plain = change({ ...split, secondSubgroup: null });
    expect(decisionSummary(plain, name)).toBe('Ін.мова — Гарболінська І. В.');
    expect(splitTeachersText(plain, name)).toBeNull();
    const { secondSubgroup: _omit, ...older } = split;
    expect(decisionSummary(older as ChangeDto, name)).toBe('Ін.мова — Гарболінська І. В.');
  });
});

describe('пари обох підгруп, обʼєднані в одну пару всієї групи', () => {
  const teacher = (id: string, shortName: string) => ({ id, shortName, displayName: shortName });
  const name = (t: { shortName: string }) => t.shortName;
  const eng = { id: 'd-eng', shortName: 'Ін.мова' };
  const tms = { id: 'd-tms', shortName: 'ТМС' };
  const join = change({
    kind: 'REPLACE_DISCIPLINE',
    subgroup: 0,
    swapFromPair: 3,
    original: { discipline: eng, teacher: teacher('t1', 'Крисак Л.'), room: room('21') } as ChangeDto['original'],
    joinedOriginal: { discipline: eng, teacher: teacher('t2', 'Харченко О.'), room: room('22') } as ChangeDto['original'],
    joinLessonId: 'l-2',
    swapLessonId: 'l-2',
    new: { discipline: tms, teacher: teacher('t3', 'Довгань'), room: room('21') } as ChangeDto['new'],
  });

  it('у списках — обидві пари підгруп → нова пара всієї групи', () => {
    expect(decisionSummary(join, name)).toBe(`Ін.мова (Крисак Л. / Харченко О.) → ТМС: Довгань${NBSP}— уся група`);
    expect(originalSideText(join, name)).toBe('Ін.мова · Крисак Л. / Харченко О.');
    expect(newSideText(join, name)).toBe('ТМС · Довгань · уся група');
    expect(movedRoomText(join)).toBe(`Аудиторія${NBSP}21`);
  });

  it('різні дисципліни підгруп — кожна зі своїм викладачем', () => {
    const fiz = { id: 'd-fiz', shortName: 'Фізв.' };
    const mixed = change({ ...join, joinedOriginal: { ...join.joinedOriginal!, discipline: fiz } as ChangeDto['original'] });
    expect(originalSideText(mixed, name)).toBe('Ін.мова · Крисак Л. / Фізв. · Харченко О.');
    expect(decisionSummary(mixed, name)).toBe(`Ін.мова / Фізв. (Крисак Л. / Харченко О.) → ТМС: Довгань${NBSP}— уся група`);
  });

  it('звичайна взаємна заміна — як раніше (core без полів чи null)', () => {
    const plain = change({ ...join, joinLessonId: null, joinedOriginal: null });
    expect(decisionSummary(plain, name)).toBe('ТМС — Довгань');
    expect(originalSideText(plain, name)).toBe('Ін.мова · Крисак Л.');
    expect(newSideText(plain, name)).toBe('ТМС · Довгань');
  });
});
