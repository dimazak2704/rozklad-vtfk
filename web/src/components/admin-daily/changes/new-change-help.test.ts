import { describe, expect, it } from 'vitest';
import type { NewChangePrefill } from './new-change';
import { accountingContext, accountingHint, additionalSubmitLabel, hasUnsavedInput, modeHelp, publishedHelp } from './new-change-help';
import type { NewChangeFormState } from './useNewChangeForm';

const NBSP = '\u00a0';

const EMPTY: NewChangeFormState = {
  mode: 'additional',
  groupId: null,
  date: '2026-11-09',
  pairs: [],
  disciplineId: null,
  teacherId: null,
  subgroup: null,
  roomId: null,
  lessonId: null,
  reasonCode: null,
  reasonText: '',
  split: null,
  firstTeacherId: null,
  secondTeacherId: null,
  secondRoomId: null,
  join: null,
};

const FROM_ACCOUNTING: NewChangePrefill = { mode: 'additional', groupId: 'g1', disciplineId: 'd1', missingLessons: 2 };

describe('publishedHelp — зміна рішення з опублікованого розпорядження', () => {
  it('називає групу й день, яких у формі не обирають, і каже, куди піде рішення', () => {
    expect(publishedHelp({ groupCode: '4КІ2', date: '2026-11-20', restores: false })).toMatch(/^4КІ2, пт\s20\.11\. Розпорядження вже опубліковане, тож нове рішення піде у виправлення\.$/);
  });

  it('скасована пара повертається додатковою', () => {
    expect(publishedHelp({ groupCode: '4КІ2', date: '2026-11-20', restores: true })).toMatch(/пара повернеться додатковою — окремим рядком у виправленні\.$/);
  });

  it('без групи й дати — саме пояснення', () => {
    expect(publishedHelp({})).toBe('Розпорядження вже опубліковане, тож нове рішення піде у виправлення.');
  });
});

describe('accountingHint — скільки пар бракує, з правильним відмінком', () => {
  it('одна пара — без поради про різні дні', () => {
    expect(accountingHint(1)).toBe(`Бракує 1${NBSP}пари.`);
  });

  it('кілька пар — порада додати пари різних днів окремо', () => {
    expect(accountingHint(2)).toBe(`Бракує 2${NBSP}пар. На різні дні додайте їх окремо.`);
    expect(accountingHint(5)).toBe(`Бракує 5${NBSP}пар. На різні дні додайте їх окремо.`);
    expect(accountingHint(21)).toBe(`Бракує 21${NBSP}пари. На різні дні додайте їх окремо.`);
  });

  it('частину вже додано — що додано і скільки ще бракує', () => {
    expect(accountingHint(2, 1)).toBe(`Додано 1${NBSP}пару. Бракує ще 1${NBSP}пари: оберіть день і пару.`);
    expect(accountingHint(7, 2)).toBe(`Додано 2${NBSP}пари. Бракує ще 5${NBSP}пар: оберіть день і пару.`);
  });
});

describe('accountingContext — підказка з «Обліку годин» лише для тієї самої додаткової пари', () => {
  const same = { mode: 'additional', groupId: 'g1', disciplineId: 'd1' } as const;

  it('та сама група й дисципліна — скільки бракує', () => {
    expect(accountingContext(FROM_ACCOUNTING, same)).toBe(2);
  });

  it('інший вид, група чи дисципліна — підказки немає', () => {
    expect(accountingContext(FROM_ACCOUNTING, { ...same, mode: 'room' })).toBeNull();
    expect(accountingContext(FROM_ACCOUNTING, { ...same, groupId: 'g2' })).toBeNull();
    expect(accountingContext(FROM_ACCOUNTING, { ...same, disciplineId: null })).toBeNull();
  });

  it('звичайний вхід, «Вичит.» без кількості чи друга спроба після відмови — підказки немає', () => {
    expect(accountingContext(null, same)).toBeNull();
    expect(accountingContext({ ...FROM_ACCOUNTING, missingLessons: null }, same)).toBeNull();
    expect(accountingContext({ ...FROM_ACCOUNTING, replaces: { changeId: 'c1', teacherId: 't1' } }, same)).toBeNull();
  });
});

describe('довідка й напис кнопки', () => {
  it('довідка лише до вибраного виду; «Інший викладач» відсилає пари відсутніх до «Відсутніх»', () => {
    expect(modeHelp('additional')).toContain('«ДОДАТКОВО»');
    expect(modeHelp('additional')).not.toContain('аудиторія');
    expect(modeHelp('teacher')).toMatch(/відсутній — додайте відсутність/);
    expect(modeHelp('room')).not.toMatch(/відсутн/);
  });

  it('«Вичитано» каже, що знімуться й усі наступні пари дисципліни, а не лише обрана', () => {
    expect(modeHelp('finished')).toBe(
      'Після публікації знімуться ця й усі наступні пари дисципліни в групи до кінця семестру. Повернути їх можна лише додатковими парами.',
    );
  });

  it('кнопка називає кількість пар, коли їх кілька', () => {
    expect(additionalSubmitLabel(0)).toBe('Додати пару');
    expect(additionalSubmitLabel(1)).toBe('Додати пару');
    expect(additionalSubmitLabel(2)).toBe(`Додати 2${NBSP}пари`);
    expect(additionalSubmitLabel(5)).toBe(`Додати 5${NBSP}пар`);
  });
});

describe('hasUnsavedInput — чи загубить закриття щось введене', () => {
  const prefilled: NewChangeFormState = { ...EMPTY, groupId: 'g1', disciplineId: 'd1' };

  it('форма як відкрилася (порожня чи із заготовкою) — нічого не губимо', () => {
    expect(hasUnsavedInput(EMPTY, EMPTY)).toBe(false);
    expect(hasUnsavedInput(prefilled, { ...prefilled })).toBe(false);
  });

  it('лише інший вид зміни чи очищене поле — теж нічого', () => {
    expect(hasUnsavedInput(EMPTY, { ...EMPTY, mode: 'room' })).toBe(false);
    expect(hasUnsavedInput(prefilled, { ...prefilled, mode: 'room', disciplineId: null })).toBe(false);
  });

  it('обрані пари, інша дата, група чи текст примітки — є що губити', () => {
    expect(hasUnsavedInput(EMPTY, { ...EMPTY, pairs: [3] })).toBe(true);
    expect(hasUnsavedInput(EMPTY, { ...EMPTY, date: '2026-11-10' })).toBe(true);
    expect(hasUnsavedInput(prefilled, { ...prefilled, groupId: 'g2' })).toBe(true);
    expect(hasUnsavedInput(EMPTY, { ...EMPTY, reasonText: 'Відпрацювання' })).toBe(true);
  });

  it('пробіли в примітці й ті самі пари в іншому порядку — не введення', () => {
    expect(hasUnsavedInput(EMPTY, { ...EMPTY, reasonText: '   ' })).toBe(false);
    expect(hasUnsavedInput({ ...EMPTY, pairs: [5, 6] }, { ...EMPTY, pairs: [6, 5] })).toBe(false);
  });
});
