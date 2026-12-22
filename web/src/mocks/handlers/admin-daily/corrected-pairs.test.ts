/** Ті самі правила, що в core (`CorrectedPairsTest`): що каже сторінка «Заміни» про пару, яку змінювали кілька разів. */
import { describe, expect, it } from 'vitest';
import type { ChangeDto, ChangeKind } from '@/api/types';
import { mockId } from '../../ids';
import { toChangeView } from '../public';
import { lastStates } from './corrected-pairs';

const GROUP = { id: 'group-4ki2', code: '4КІ2', course: 4 };
const NOTHING: ChangeDto['new'] = { discipline: null, teacher: null, room: null };
let made = 0;

/** «СП Ординський 208» — дисципліна, викладач, аудиторія. */
function side(text: string): ChangeDto['new'] {
  const [discipline = '', teacher = '', room = ''] = text.split(' ');
  return {
    discipline: { id: discipline, name: discipline, shortName: discipline, color: null },
    teacher: { id: teacher, shortName: teacher, displayName: teacher },
    room: { id: room, name: room, type: 'CLASSROOM' },
  };
}

function change(kind: ChangeKind, about: string | null, from: string | null, to: ChangeDto['new'], rest: Partial<ChangeDto> = {}): ChangeDto {
  made += 1;
  return {
    id: `change-${made}`,
    kind,
    status: 'APPLIED',
    date: '2026-11-20',
    pairFrom: 2,
    pairTo: 2,
    group: GROUP,
    subgroup: 0,
    originalLessonId: about,
    original: from ? side(from) : NOTHING,
    new: to,
    printedReason: null,
    secondSubgroup: null,
    joinLessonId: null,
    swapLessonId: null,
    swapFromPair: null,
    ...rest,
  } as ChangeDto;
}

/** Пара, яку поставила зміна. */
const placedBy = (step: ChangeDto) => mockId('lesson', `change:${step.id}`);
const replaced = (about: string, from: string, to: string, rest?: Partial<ChangeDto>) => change('REPLACE_DISCIPLINE', about, from, side(to), rest);
const roomChanged = (about: string, from: string, room: string) => change('ROOM_CHANGE', about, from, { ...NOTHING, room: side(`- - ${room}`).room });
const cancelled = (about: string, from: string, rest?: Partial<ChangeDto>) => change('CANCEL', about, from, NOTHING, rest);
const additional = (to: string, subgroup = 0) => change('ADDITIONAL', null, null, side(to), { subgroup });
/** 2 підгрупа йде на пару 1-ї: одна пара всієї групи. */
const merged = (from: string, to: string, second = 'lesson-b', first = 'lesson-a') =>
  change('MERGE_SUBGROUPS', second, from, side(to), { subgroup: 2, swapLessonId: first });
const block = (pairFrom: number, pairTo: number, subgroup = 0) => change('BLOCK', null, null, side('ЗУ Ємельяненко 110'), { pairFrom, pairTo, subgroup });
/** 5 пара переходить на 2-гу, в аудиторію пари, яку вона там заміняє. */
const swapped = (from: string, moved: string, lessonId = 'lesson-5') =>
  change('SWAP', 'lesson-2', from, { ...side(moved), room: side(from).room }, { swapLessonId: lessonId, swapFromPair: 5 });

const shown = (...changes: ChangeDto[]) =>
  lastStates(changes)
    .map(toChangeView)
    .map(({ pairLabel, rowType, from, to, room, previousRoom }) =>
      [`${pairLabel}:`, rowType, from.discipline, from.teacher, '→', to.discipline, to.teacher, room, previousRoom && `замість ${previousRoom}`].filter(Boolean).join(' '),
    );

describe('кілька рішень про одну пару — один рядок проти розкладу', () => {
  it('кілька замін і нова аудиторія заміни', () => {
    const first = replaced('lesson-2', 'СП Ординський 208', 'КМ Колесник 14');
    const second = replaced(placedBy(first), 'КМ Колесник 14', 'СТП Кренцін 14');
    expect(shown(first, second, roomChanged(placedBy(second), 'СТП Кренцін 14', '301'))).toEqual(['2: REPLACEMENT СП Ординський → СТП Кренцін 301']);
  });

  it('пара повернулася: у свою аудиторію — рядка немає, в іншу — лише зміна аудиторії', () => {
    const first = replaced('lesson-2', 'СП Ординський 208', 'КМ Колесник 14');
    expect(shown(first, replaced(placedBy(first), 'КМ Колесник 14', 'СП Ординський 208'))).toEqual([]);
    const states = lastStates([first, replaced(placedBy(first), 'КМ Колесник 14', 'СП Ординський 14', { printedReason: 'Зв.зам.' })]);
    expect(states.map(toChangeView)).toEqual([
      expect.objectContaining({ rowType: 'ROOM_CHANGE', from: { discipline: 'СП', teacher: 'Ординський' }, room: '14', previousRoom: '208', reasonText: null }),
    ]);
  });

  it('аудиторію змінили двічі: «замість» — аудиторія за розкладом', () => {
    const first = roomChanged('lesson-2', 'КМ Колесник 14', '301');
    expect(shown(first, roomChanged(placedBy(first), 'КМ Колесник 301', '302'))).toEqual(['2: ROOM_CHANGE КМ Колесник → 302 замість 14']);
  });
});

describe('скасована пара', () => {
  it('скасована, повернута й знову скасована — один рядок, останній', () => {
    const back = additional('Матем. Стахова 307');
    const again = additional('Матем. Овчар 210');
    expect(
      shown(cancelled('lesson-2', 'Матем. Стахова 307'), back, cancelled(placedBy(back), 'Матем. Стахова 307'), again, cancelled(placedBy(again), 'Матем. Овчар 210')),
    ).toEqual(['2: CANCELLATION Матем. Овчар →']);
  });

  it('повернута — лише додаткова; інша дисципліна чи підгрупа рядка не ховає', () => {
    const first = cancelled('lesson-2', 'Матем. Стахова 307');
    expect(shown(first, additional('Матем. Стахова 307'))).toEqual(['2: ADDITIONAL → Матем. Стахова 307']);
    expect(shown(first, additional('Фізика Овчар 210'))).toHaveLength(2);
    expect(shown(cancelled('lesson-a', 'Ін.мова Крисак 304', { subgroup: 1 }), cancelled('lesson-b', 'Ін.мова Харченко 305', { subgroup: 2 }))).toHaveLength(2);
  });
});

describe('обʼєднані підгрупи', () => {
  const merge = merged('Ін.мова Прокопчук 9', 'Ін.мова Можаровська 12');

  it('спільну пару скасували — обʼєднання вже не діє; кожній підгрупі повернули свою — лишаються тільки вони', () => {
    const off = cancelled(placedBy(merge), 'Ін.мова Можаровська 12');
    const first = additional('Ін.мова Можаровська 12', 1);
    const second = additional('Ін.мова Прокопчук 9', 2);
    expect(shown(merge, off)).toEqual(['2: CANCELLATION Ін.мова Можаровська →']);
    expect(shown(merge, off, first)).toEqual(['2: CANCELLATION Ін.мова Можаровська →', '2: ADDITIONAL → Ін.мова Можаровська 12']);
    expect(shown(merge, off, first, second)).toEqual(['2: ADDITIONAL → Ін.мова Можаровська 12', '2: ADDITIONAL → Ін.мова Прокопчук 9']);
    // і знову скасували: рядок кожної підгрупи, без третього про спільну пару
    const firstOff = cancelled(placedBy(first), 'Ін.мова Можаровська 12', { subgroup: 1 });
    const secondOff = cancelled(placedBy(second), 'Ін.мова Прокопчук 9', { subgroup: 2 });
    expect(shown(merge, off, first, second, firstOff)).toEqual(['2: CANCELLATION Ін.мова Можаровська →', '2: ADDITIONAL → Ін.мова Прокопчук 9']);
    expect(shown(merge, off, first, second, firstOff, secondOff)).toEqual(['2: CANCELLATION Ін.мова Можаровська →', '2: CANCELLATION Ін.мова Прокопчук →']);
  });

  it('додаткові пари підгруп обʼєднали: повернену пару це не скасовує, а скасована спільна — «Пари не буде»', () => {
    const first = additional('Ін.мова Можаровська 12', 1);
    const second = additional('Ін.мова Прокопчук 9', 2);
    const again = merged('Ін.мова Прокопчук 9', 'Ін.мова Можаровська 12', placedBy(second), placedBy(first));
    const rows = shown(cancelled('lesson-2', 'Ін.мова Крисак 304'), first, second, again);
    expect(rows.filter((row) => row.includes('CANCELLATION'))).toEqual([]);
    // про додані пари, яких уже ні в кого немає, окремих рядків теж немає
    expect(shown(first, second, again, cancelled(placedBy(again), 'Ін.мова Можаровська 12'))).toEqual(['2: CANCELLATION Ін.мова Можаровська →']);
  });

  it('пару поділили між підгрупами: скасування однієї з них чи обʼєднаної пари видно', () => {
    const split = replaced('lesson-2', 'СП Ординський 208', 'Ін.мова Можаровська 12', { secondSubgroup: side('Ін.мова Прокопчук 9') });
    const [first, second] = [1, 2].map((subgroup) => mockId('lesson', `change:${split.id}:${subgroup}`)) as [string, string];
    const row = '2: REPLACEMENT СП Ординський → Ін.мова Можаровська/Прокопчук 12/9';
    expect(shown(split, cancelled(first, 'Ін.мова Можаровська 12', { subgroup: 1 }))).toEqual([row, '2: CANCELLATION Ін.мова Можаровська →']);
    const merge2 = merged('Ін.мова Прокопчук 9', 'Ін.мова Можаровська 12', second, first);
    expect(shown(split, merge2, cancelled(placedBy(merge2), 'Ін.мова Можаровська 12'))).toEqual([row, '2: CANCELLATION Ін.мова Можаровська →']);
  });

  it('інший викладач спільної пари заміняє рядок обʼєднання, інша аудиторія — ні', () => {
    expect(shown(merge, replaced(placedBy(merge), 'Ін.мова Можаровська 12', 'Ін.мова Крисак 304'))).toEqual([
      '2: REPLACEMENT Ін.мова Можаровська → Ін.мова Крисак 304',
    ]);
    expect(shown(merge, roomChanged(placedBy(merge), 'Ін.мова Можаровська 12', '14'))).toHaveLength(2);
  });

  it('пару віддали іншому й повернули — обʼєднання знову діє', () => {
    const another = replaced(placedBy(merge), 'Ін.мова Можаровська 12', 'Ін.мова Крисак 304');
    const back = replaced(placedBy(another), 'Ін.мова Крисак 304', 'Ін.мова Можаровська 12');
    expect(shown(merge)).toHaveLength(1);
    expect(shown(merge, another, back)).toEqual(shown(merge));
  });
});

describe('переставлена пара', () => {
  it('два рядки: пара, яку вона зайняла, і пара, яку звільнила; далі за нею стежимо', () => {
    const move = swapped('СТП Кренцін 208', 'НДЕКСМ Непийвода 6');
    const left = '5: CANCELLATION НДЕКСМ Непийвода →';
    expect(shown(move)).toEqual(['2: REPLACEMENT СТП Кренцін → НДЕКСМ Непийвода 208', left]);
    const room = roomChanged(placedBy(move), 'НДЕКСМ Непийвода 208', '301');
    expect(shown(move, room)).toEqual(['2: REPLACEMENT СТП Кренцін → НДЕКСМ Непийвода 301', left]);
    expect(shown(move, cancelled(placedBy(move), 'НДЕКСМ Непийвода 208'))).toEqual(['2: CANCELLATION СТП Кренцін →', left]);
    expect(shown(move, replaced(placedBy(move), 'НДЕКСМ Непийвода 208', 'СТП Кренцін 208'))).toEqual([left]);
  });

  it('переставили заміну: на старому місці немає пари за розкладом', () => {
    const cover = replaced('lesson-5', 'КМ Колесник 14', 'НДЕКСМ Непийвода 14', { pairFrom: 5, pairTo: 5 });
    expect(shown(cover, swapped('СТП Кренцін 208', 'НДЕКСМ Непийвода 14', placedBy(cover)))).toEqual([
      '5: CANCELLATION КМ Колесник →',
      '2: REPLACEMENT СТП Кренцін → НДЕКСМ Непийвода 208',
    ]);
  });
});

describe('пізніший блок забирає пару', () => {
  const BLOCK = '1-3: BLOCK → ЗУ Ємельяненко 110';

  it('заміни під ним немає, а звільнена перестановкою пара лишається', () => {
    const cover = replaced('lesson-2', 'КБ Непийвода 208', 'СТП Кренцін 14');
    expect(shown(cover, roomChanged(placedBy(cover), 'СТП Кренцін 14', '301'), block(1, 3))).toEqual([BLOCK]);
    expect(shown(swapped('СТП Кренцін 208', 'НДЕКСМ Непийвода 6'), block(1, 3))).toEqual(['5: CANCELLATION НДЕКСМ Непийвода →', BLOCK]);
  });

  it('раніший блок лишає собі решту пар', () => {
    expect(shown(block(1, 4), block(2, 3))).toEqual(['1: BLOCK → ЗУ Ємельяненко 110', '4: BLOCK → ЗУ Ємельяненко 110', '2-3: BLOCK → ЗУ Ємельяненко 110']);
  });

  it('пару блоку замінили пізніше — рядок заміни є; блок інших пар чи іншої підгрупи нічого не ховає', () => {
    const training = block(1, 3);
    expect(shown(training, replaced(mockId('lesson', `change:${training.id}:2`), 'ЗУ Ємельяненко 110', 'КБ Непийвода 14'))).toEqual([
      BLOCK,
      '2: REPLACEMENT ЗУ Ємельяненко → КБ Непийвода 14',
    ]);
    expect(shown(replaced('lesson-2', 'Ін.мова Крисак 304', 'Ін.мова Харченко 304', { subgroup: 1 }), block(3, 4), block(2, 2, 2))).toHaveLength(3);
  });

  it('поділену на підгрупи пару ховає лише блок обох підгруп', () => {
    const split = replaced('lesson-2', 'СП Ординський 208', 'Ін.мова Крисак 304', { secondSubgroup: side('Ін.мова Харченко 305') });
    expect(shown(split, block(2, 2, 1))).toHaveLength(2);
    expect(shown(split, block(1, 3))).toEqual([BLOCK]);
  });
});
