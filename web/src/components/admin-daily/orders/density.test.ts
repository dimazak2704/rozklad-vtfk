import { describe, expect, it } from 'vitest';
import type { OrderItemDto } from '@/api/types';
import {
  cellLines,
  COLUMN_TWIPS,
  mergedText,
  ORDER_DENSITY_METRICS,
  orderDensity,
  orderReasonText,
  orderTableLines,
  textWidth,
} from './density';

function item(overrides: Partial<OrderItemDto> = {}): OrderItemDto {
  return {
    id: 'i',
    groupCode: '1КІ1',
    pairLabel: '3',
    rowType: 'REPLACEMENT',
    fromDiscipline: 'Матем.',
    fromTeacher: 'Овчар Ін.',
    reasonText: 'Відп.',
    toDiscipline: 'Прав.',
    toTeacher: 'Андрух',
    roomText: '202',
    changeId: null,
    ...overrides,
  };
}

const rows = (count: number, overrides: Partial<OrderItemDto> = {}) => Array.from({ length: count }, () => item(overrides));
const order = (items: OrderItemDto[], notes: string[] = [], roomChanges: OrderItemDto[] = []) => ({
  kind: 'ORDER' as const,
  items,
  roomChanges,
  notes,
});

describe('щільність таблиці розпорядження (те саме правило, що в DOCX)', () => {
  it('колонки — 18 см, як у DOCX', () => {
    expect(COLUMN_TWIPS.reduce((sum, width) => sum + width, 0)).toBe(10205);
  });

  it('ділить комірку на рядки: «/» — лише у викладача й аудиторії', () => {
    expect(cellLines('Крисак Л./Можаровська', true)).toEqual(['Крисак Л.', 'Можаровська']);
    expect(cellLines('Харченко О.\nГарболінська')).toEqual(['Харченко О.', 'Гарболінська']);
    expect(cellLines('Фіз 1/2')).toEqual(['Фіз 1/2']);
    expect(cellLines('  ')).toEqual([]);
    expect(cellLines(null)).toEqual([]);
  });

  it('оцінює ширину з запасом, як Java textWidth', () => {
    // 1 велика + 11 малих (з них «М», «ш», «ч»… лише «ш» широка) — ті самі ваги, що в OrderDocxRenderer
    expect(textWidth('Михальчишина')).toBe(175 + 125 + 125 + 125 + 125 + 125 + 125 + 175 + 125 + 125 + 125 + 125);
    expect(textWidth('304')).toBe(360);
    expect(textWidth('Ін. мова')).toBe(175 + 125 + 80 + 60 + 175 + 125 + 125 + 125);
  });

  it('рахує рядки за найвищою коміркою, роздільник, розділ і заглушку аудиторій', () => {
    // 2 рядки змін (другий — двоповерховий) + роздільник + розділ + порожня заглушка
    expect(orderTableLines({ items: [item(), item({ toTeacher: 'Крисак Л./Можаровська' })], roomChanges: [] })).toBe(6);
    expect(orderTableLines({ items: [], roomChanges: rows(2, { roomText: '304/309' }) })).toBe(2 + 4);
    // довга «Об’єднання підгруп: Прав. (Можаровська) — обидві підгрупи» за оцінкою займає 3 рядки обʼєднаної комірки
    expect(orderTableLines({ items: [item({ rowType: 'MERGE_SUBGROUPS', toTeacher: 'Можаровська' })], roomChanges: [] })).toBe(3 + 3);
  });

  it('12 pt, доки все вміщається на A4; далі 11 pt, потім 10 pt', () => {
    // n рядків змін + 3 службові; без приміток 12 pt тримається до 35 рядків таблиці
    expect(orderDensity(order(rows(32)))).toBe('normal');
    expect(orderDensity(order(rows(33)))).toBe('compact');
    expect(orderDensity(order(rows(34)))).toBe('compact');
    expect(orderDensity(order(rows(35)))).toBe('dense');
  });

  it('примітки й рядок доповнення забирають місце в таблиці', () => {
    expect(orderDensity(order(rows(32), ['Групи навчаються дистанційно.']))).toBe('compact');
    expect(orderDensity({ ...order(rows(31)), kind: 'AMENDMENT' })).toBe('normal');
    expect(orderDensity({ ...order(rows(32)), kind: 'AMENDMENT' })).toBe('compact');
  });

  it('примітки й підпис зменшуються разом із таблицею (№70: 12/14 pt, №105: 10/12 pt)', () => {
    expect(ORDER_DENSITY_METRICS.normal).toMatchObject({ fontPt: 12, notesPt: 14, signaturePt: 13 });
    expect(ORDER_DENSITY_METRICS.compact).toMatchObject({ fontPt: 11, notesPt: 13, signaturePt: 12 });
    expect(ORDER_DENSITY_METRICS.dense).toMatchObject({ fontPt: 10, notesPt: 12, signaturePt: 11 });
  });
});

describe('текст комірок — той самий, що друкує DOCX', () => {
  it('вичитаний предмет без причини — «Вичит.», інша причина лишається', () => {
    expect(orderReasonText({ rowType: 'FINISHED', reasonText: null })).toBe('Вичит.');
    expect(orderReasonText({ rowType: 'FINISHED', reasonText: '  ' })).toBe('Вичит.');
    expect(orderReasonText({ rowType: 'FINISHED', reasonText: 'Хвороба' })).toBe('Хвороба');
    expect(orderReasonText({ rowType: 'REPLACEMENT', reasonText: null })).toBeNull();
  });

  it('обʼєднання підгруп — з типографським апострофом і без двокрапки, коли нічого не відомо', () => {
    expect(mergedText({ toDiscipline: 'Ін.мова', toTeacher: 'Можаровська' })).toBe('Об’єднання підгруп: Ін.мова (Можаровська) — обидві підгрупи');
    expect(mergedText({ toDiscipline: 'Ін.мова', toTeacher: null })).toBe('Об’єднання підгруп: Ін.мова — обидві підгрупи');
    expect(mergedText({ toDiscipline: null, toTeacher: 'Крисак Л.' })).toBe('Об’єднання підгруп: Крисак Л. — обидві підгрупи');
    expect(mergedText({ toDiscipline: ' ', toTeacher: null })).toBe('Об’єднання підгруп — обидві підгрупи');
  });
});
