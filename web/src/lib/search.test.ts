import { describe, expect, it } from 'vitest';
import {
  canonicalGroupCode,
  compactKey,
  editDistance,
  fromEnglishLayout,
  fuzzyFilter,
  groupCodeVariants,
  isFullGroupCode,
  matchScore,
  normalizeText,
} from './search';

describe('canonicalGroupCode', () => {
  it.each([
    ['4ki1', '4КІ1'],
    ['4КІ1', '4КІ1'],
    ['4кі1', '4КІ1'],
    ['ІКІ1', '1КІ1'],
    ['1ТК 1', '1ТК1'],
    ['4КИ1', '4КІ1'],
    ['3 ф', '3Ф'],
  ])('%s → %s', (raw, expected) => {
    expect(canonicalGroupCode(raw)).toBe(expected);
  });

  it('повертає null для тексту, що не схожий на код групи', () => {
    expect(canonicalGroupCode('кренцін')).toBeNull();
    expect(canonicalGroupCode('6')).toBeNull();
    expect(canonicalGroupCode('')).toBeNull();
  });
});

describe('groupCodeVariants', () => {
  it('дає і візуальний, і фонетичний варіант для латиниці', () => {
    expect(groupCodeVariants('2ob')).toEqual(expect.arrayContaining(['2ОБ']));
    expect(groupCodeVariants('4ki1')).toEqual(['4КІ1']);
  });
});

describe('isFullGroupCode', () => {
  it('приймає лише код із курсом, літерами й номером', () => {
    expect(isFullGroupCode('4КІ1')).toBe(true);
    expect(isFullGroupCode('1ТК1')).toBe(true);
    expect(isFullGroupCode('4К')).toBe(false);
    expect(isFullGroupCode('4КІ')).toBe(false);
  });
});

describe('normalizeText', () => {
  it('зводить регістр, апострофи та латинські двійники в кириличному слові', () => {
    expect(normalizeText('П’ятниця')).toBe('пятниця');
    expect(normalizeText("Компʼютерні мережі")).toBe('компютерні мережі');
    // «o» та «p» латинські всередині кириличного слова
    expect(normalizeText('Кренцiн Пpокопчук')).toBe('кренцін прокопчук');
  });

  it('не чіпає латинські слова', () => {
    expect(normalizeText('Python')).toBe('python');
  });

  it('стискає пробіли', () => {
    expect(normalizeText('  Укр.   мова ')).toBe('укр. мова');
  });
});

describe('compactKey', () => {
  it('прибирає крапки й пробіли для абревіатур', () => {
    expect(compactKey('Укр.мова.')).toBe(compactKey('Укр. мова'));
    expect(compactKey('Вс.Іст.')).toBe(compactKey('Вс.іст.'));
  });
});

describe('fromEnglishLayout', () => {
  it('виправляє незмінену розкладку клавіатури', () => {
    expect(fromEnglishLayout('rhtywsy')).toBe('кренцін');
  });
});

describe('editDistance', () => {
  it('рахує вставки, заміни та перестановки', () => {
    expect(editDistance('кренцін', 'кренцін')).toBe(0);
    expect(editDistance('граболінська', 'гарболінська')).toBe(1);
    expect(editDistance('герасменко', 'герасименко')).toBe(1);
    expect(editDistance('abc', 'xyz', 1)).toBe(2);
  });
});

describe('matchScore і fuzzyFilter', () => {
  const items = [
    { label: '4КІ1', type: 'group' },
    { label: '4КІ2', type: 'group' },
    { label: 'Кренцін М.Д.', type: 'teacher' },
    { label: 'Непийвода М.В.', type: 'teacher' },
    { label: 'ауд. 6', type: 'room' },
    { label: 'ауд. 16', type: 'room' },
    { label: 'ауд. 306', type: 'room' },
  ];
  const texts = (item: (typeof items)[number]) => [item.label];

  it('латинський код групи знаходить кириличну групу першою', () => {
    expect(fuzzyFilter(items, '4ki1', texts)[0]?.label).toBe('4КІ1');
  });

  it('початок прізвища знаходить викладача', () => {
    expect(fuzzyFilter(items, 'кренц', texts).map((i) => i.label)).toEqual(['Кренцін М.Д.']);
  });

  it('номер аудиторії збігається лише з цілим числом', () => {
    expect(fuzzyFilter(items, '6', texts).map((i) => i.label)).toEqual(['ауд. 6']);
  });

  it('пробачає одну одруківку в довгому слові', () => {
    expect(matchScore('непиввода', 'Непийвода М.В.')).toBeGreaterThanOrEqual(40);
  });

  it('пропущена літера в короткому прізвищі не ховає викладача, хоч яку пропущено', () => {
    for (const query of ['стахва', 'стхова', 'сахова', 'стахов']) expect(matchScore(query, 'Стахова Т.А.'), query).toBeGreaterThanOrEqual(40);
    for (const query of ['крнцін', 'кренцн', 'кецін']) expect(matchScore(query, 'Кренцін М.Д.') > 0, query).toBe(query !== 'кецін');
  });

  it('короткі й чужі запити шуму не додають', () => {
    const names = ['Стахова Т.А.', 'Кренцін М.Д.', 'Ткач Ж.М.', 'Ковальчук О.П.', 'Непийвода М.В.', '4КІ1', '3ОБ', 'ауд. 301'];
    // до трьох літер — лише точний початок чи частина; дві помилки в короткому слові — вже інша людина
    for (const query of ['стх', 'крн', 'стхв', 'кавач', 'сахва', 'петро', '302']) {
      expect(names.filter((name) => matchScore(query, name) > 0), query).toEqual([]);
    }
  });

  it('знаходить прізвище, набране в англійській розкладці', () => {
    expect(fuzzyFilter(items, 'rhtywsy', texts)[0]?.label).toBe('Кренцін М.Д.');
  });

  it('латиниця, набрана фонетично, знаходить групу', () => {
    const groups = [{ label: '2ОД' }, { label: '2ОБ' }];
    expect(fuzzyFilter(groups, '2ob', (g) => [g.label])[0]?.label).toBe('2ОБ');
  });

  it('код групи, набраний в англійській розкладці, знаходить саме цю групу, а не схожу', () => {
    // «4кі2» на англійській розкладці — «4rs2»; фонетично це «4рс2», і від 4РТ2 його відділяє одна літера
    const groups = ['4РТ2', '4КІ1', '4КІ2', '1КІ1', '2ЕА1'];
    expect(fuzzyFilter(groups, '4rs2', (code) => [code])[0]).toBe('4КІ2');
    expect(fuzzyFilter(groups, '1rs', (code) => [code])).toEqual(['1КІ1']);
    expect(fuzzyFilter(groups, '2tf1', (code) => [code])[0]).toBe('2ЕА1');
    expect(fuzzyFilter(groups, '4ki2', (code) => [code])[0]).toBe('4КІ2');
  });

  it('код без однієї літери знаходить групу, якщо курс і номер ті самі', () => {
    const groups = ['4КІ1', '4КІ2', '3КІ2', '4РТ2', '4ОП12'];
    expect(fuzzyFilter(groups, '4к2', (code) => [code])).toEqual(['4КІ2']);
    expect(fuzzyFilter(groups, '4і2', (code) => [code])).toEqual(['4КІ2']);
    expect(fuzzyFilter(groups, '4у2', (code) => [code])).toEqual([]);
  });

  it('порожній запит повертає список без змін', () => {
    expect(fuzzyFilter(items, '  ', texts)).toHaveLength(items.length);
  });
});
