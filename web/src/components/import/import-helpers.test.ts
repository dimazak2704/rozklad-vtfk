import { describe, expect, it } from 'vitest';
import type { ImportReportRow } from '@/api/import';
import { needsDecision, typedDraft } from '@/api/import';
import { decisionRows, initialDecision, isComplete, toMapping, type EntityReportRow } from './decisions';
import { detectImportKind, fileProblem, formatBytes, formatElapsed, kindAccepts, MAX_IMPORT_BYTES, readByAi, usesVision } from './detect';
import { importStatusLabel, summarySentence } from './labels';

describe('визначення виду імпорту', () => {
  it.each([
    ['Розклад 2025-2026.xlsx', 'TIMETABLE_XLSX'],
    ['навчальний план КІ.xlsx', 'CURRICULUM'],
    ['Програма ЕУІТП.docx', 'DISCIPLINE_PROGRAM'],
    ['working-program-ndeksm.doc', 'DISCIPLINE_PROGRAM'],
    ['розпорядження №35.docx', 'ORDER_DOCUMENT'],
    ['Доповнення №36.docx', 'ORDER_DOCUMENT'],
    ['order-035-2026-10-19.jpg', 'ORDER_DOCUMENT'],
    ['IMG_2041.PNG', 'ORDER_DOCUMENT'],
    ['Графік освітнього процесу 2026-2027.xlsx', 'ACADEMIC_CALENDAR_XLSX'],
    ['grafik_29 veresnia.xlsx', 'ACADEMIC_CALENDAR_XLSX'],
    ['план-скан.pdf', 'CURRICULUM'],
    ['програма КБ.pdf', 'DISCIPLINE_PROGRAM'],
  ])('%s → %s', (name, kind) => {
    expect(detectImportKind(name)?.kind).toBe(kind);
  });

  it('незнайомий формат не вгадує', () => {
    expect(detectImportKind('розклад.ods')).toBeNull();
    expect(detectImportKind('без-розширення')).toBeNull();
  });

  it('пояснює, що з файлом не так', () => {
    expect(fileProblem({ name: 'розклад.ods', size: 10 })).toMatch(/не підходить/);
    expect(fileProblem({ name: 'розклад.xlsx', size: 0 })).toBe('Файл «розклад.xlsx» порожній.');
    expect(fileProblem({ name: 'скан.pdf', size: MAX_IMPORT_BYTES + 1 })).toBe('Файл «скан.pdf» більший за 20 МБ.');
    expect(fileProblem({ name: 'скан.pdf', size: 1024 })).toBeNull();
  });

  it('формати за видом і витрати ШІ', () => {
    expect(kindAccepts('TIMETABLE_XLSX', 'Розклад.XLSX')).toBe(true);
    expect(kindAccepts('TIMETABLE_XLSX', 'розклад.pdf')).toBe(false);
    expect(kindAccepts('ACADEMIC_CALENDAR_XLSX', 'графік.xlsx')).toBe(true);
    expect(kindAccepts('ACADEMIC_CALENDAR_XLSX', 'графік практик.pdf')).toBe(false);
    expect(usesVision('ORDER_DOCUMENT', 'фото.jpg')).toBe(true);
    expect(usesVision('ORDER_DOCUMENT', 'розпорядження.docx')).toBe(false);
    expect(usesVision('TIMETABLE_XLSX', 'розклад.xlsx')).toBe(false);
    expect(formatBytes(1_468_006)).toBe('1,4 МБ');
    expect(formatBytes(512)).toBe('1 КБ');
  });

  it('хто читає файл під час розбору і скільки минуло', () => {
    expect(readByAi({ kind: 'ORDER_DOCUMENT', fileName: 'фото.jpg' })).toBe(true);
    expect(readByAi({ kind: 'CURRICULUM', fileName: 'план.xlsx' })).toBe(true);
    expect(readByAi({ kind: 'ORDER_DOCUMENT', fileName: 'розпорядження.docx' })).toBe(false);
    expect(readByAi({ kind: 'TIMETABLE_XLSX', fileName: 'розклад.xlsx' })).toBe(false);
    expect(formatElapsed(8)).toBe('8 с');
    expect(formatElapsed(65)).toBe('1 хв 05 с');
  });
});

describe('підсумок імпорту', () => {
  // назва без збігу — не завжди «новий запис»: розпорядження каталог не змінює, дублікат ще чекає рішення
  it('не обіцяє нових записів для назв без збігу', () => {
    const sentence = summarySentence({ recognized: 1, unknown: 1, conflicts: 1, warnings: 2 });
    expect(sentence).toBe('1 назва з каталогу, 1 назва не з каталогу, 1 чекає рішення, 2 попередження.');
    expect(summarySentence({ recognized: 74, unknown: 9, conflicts: 0, warnings: 0 })).toContain('9 назв не з каталогу');
    expect(sentence).not.toContain('нов');
  });

  it('`recognized` — збіги з каталогом, а не розібрані рядки: перший імпорт у порожній каталог не каже «0 рядків розпізнано»', () => {
    const first = summarySentence({ recognized: 0, unknown: 337, conflicts: 0, warnings: 85 });
    expect(first).toBe('337\u00a0назв не з каталогу, 85\u00a0попереджень.');
    expect(first).not.toMatch(/розпізнано|рядк/);
    expect(summarySentence({ recognized: 0, unknown: 0, conflicts: 0, warnings: 0 })).toBe('Зауважень немає.');
  });

  // у розпорядженні рішень щодо назв немає: «1 чекає рішення» поруч із «Рішення 0» збивало з пантелику
  it('для розпорядження — зауваження до виправлення, а не рішення', () => {
    const plain = (conflicts: number) => summarySentence({ recognized: 0, unknown: 0, conflicts, warnings: 0 }, 'ORDER_DOCUMENT').replace(/\s/g, ' ');
    expect([1, 2, 5].map(plain)).toEqual(['1 зауваження до виправлення.', '2 зауваження до виправлення.', '5 зауважень до виправлення.']);
    expect(importStatusLabel('NEEDS_REVIEW', false, 'ORDER_DOCUMENT')).toBe('Потрібна перевірка');
    expect(importStatusLabel('NEEDS_REVIEW', false, 'TIMETABLE_XLSX')).toBe('Потрібні рішення');
  });
});

const row = (patch: Partial<ImportReportRow> & Pick<ImportReportRow, 'type' | 'raw'>): ImportReportRow => ({
  severity: 'OK',
  suggestions: [],
  location: 'Розклад друк',
  ...patch,
});

describe('рішення щодо назв', () => {
  const typo = row({ type: 'TEACHER', raw: 'Граболінська', severity: 'WARN', suggestions: [{ id: 't1', label: 'Гарболінська', score: 0.94 }] });
  const fresh = row({ type: 'TEACHER', raw: 'Ємельяненко', severity: 'INFO' });
  const known = row({ type: 'GROUP', raw: 'ІКІ1', severity: 'WARN', matched: { id: 'g1', label: '1КІ1', score: 0.9 } });
  const cell = row({ type: 'LESSON', raw: 'Крисак Л./Можаровська', severity: 'INFO' });

  it('рішення потрібне для можливих дублікатів і нових записів, а не для знайдених чи службових рядків', () => {
    expect(needsDecision(typo)).toBe(true);
    expect(needsDecision(known)).toBe(false);
    expect(decisionRows({ report: [typo, fresh, known, cell], mappings: [] }).map((r) => r.raw)).toEqual(['Граболінська', 'Ємельяненко']);
  });

  it('зауваження розбору (mappable: false) — не рішення: «Вернигорв», «1ТК 1» лишаються у «Звіті»', () => {
    // як у звіті schedule-2025-26.xlsx на стенді: описки, обʼєднані під час розбору, без matched і suggestions
    const merged = row({ type: 'TEACHER', raw: 'Вернигорв', severity: 'WARN', suggestions: [], mappable: false });
    const fixedCode = row({ type: 'GROUP', raw: '1ТК 1', severity: 'INFO', suggestions: [], mappable: false });
    const ambiguous = row({ type: 'TEACHER', raw: 'Харченко', severity: 'WARN', suggestions: [{ id: 't2', label: 'Харченко О.А.', score: 0.9 }], mappable: false });
    expect(decisionRows({ report: [merged, fixedCode, ambiguous, fresh], mappings: [] }).map((r) => r.raw)).toEqual(['Ємельяненко']);
    expect(needsDecision(ambiguous)).toBe(false);
  });

  it('уже вирішені рядки лишаються в списку, щоб рішення можна було змінити', () => {
    const decided = { ...typo, severity: 'OK' as const, matched: { id: 't1', label: 'Гарболінська', score: 1 } };
    const rows = decisionRows({ report: [decided], mappings: [{ type: 'TEACHER', raw: 'Граболінська', targetId: 't1', addAlias: true }] });
    expect(rows).toHaveLength(1);
    expect(initialDecision(rows[0] as EntityReportRow, { type: 'TEACHER', raw: 'Граболінська', targetId: 't1', addAlias: true })).toEqual({
      action: 'alias',
      targetId: 't1',
    });
  });

  it('початковий стан: дублікат — не вирішено, нове без кандидатів — створити', () => {
    expect(initialDecision(typo as EntityReportRow, undefined)).toEqual({ action: null, targetId: null });
    expect(initialDecision(fresh as EntityReportRow, undefined)).toEqual({ action: 'create', targetId: null });
  });

  it('нову дисципліну навчального плану (рядок-помилку) не створюємо без явного вибору', () => {
    const elective = row({
      type: 'DISCIPLINE',
      raw: 'Вибірковий освітній компонент 1',
      severity: 'ERROR',
      message: '«Вибірковий освітній компонент 1» — місце для вибіркової дисципліни, а не її назва.',
    });
    expect(decisionRows({ report: [elective], mappings: [] }).map((r) => r.raw)).toEqual(['Вибірковий освітній компонент 1']);
    expect(initialDecision(elective as EntityReportRow, undefined)).toEqual({ action: null, targetId: null });
    expect(
      initialDecision(elective as EntityReportRow, { type: 'DISCIPLINE', raw: 'Вибірковий освітній компонент 1', targetId: null, createNew: {}, addAlias: false }),
    ).toEqual({ action: 'create', targetId: null });
  });

  it('рішення → mappings[] за контрактом', () => {
    const entity = typo as EntityReportRow;
    expect(toMapping(entity, { action: 'alias', targetId: 't1' })).toEqual({
      type: 'TEACHER',
      raw: 'Граболінська',
      targetId: 't1',
      createNew: null,
      addAlias: true,
    });
    expect(toMapping(entity, { action: 'create', targetId: null })).toEqual({
      type: 'TEACHER',
      raw: 'Граболінська',
      targetId: null,
      createNew: {},
      addAlias: false,
    });
    expect(toMapping(entity, { action: 'existing', targetId: null })).toBeNull();
    expect(isComplete({ action: 'existing', targetId: null })).toBe(false);
    expect(isComplete({ action: 'create', targetId: null })).toBe(true);
  });
});

describe('чернетка за видом імпорту', () => {
  it('перевіряє форму, а не вірить наосліп', () => {
    expect(typedDraft({ kind: 'ORDER_DOCUMENT', draft: { rows: [], notes: [], kind: 'ORDER', warnings: [] } })?.kind).toBe('ORDER_DOCUMENT');
    expect(typedDraft({ kind: 'TIMETABLE_XLSX', draft: { rows: [] } })).toBeNull();
    expect(typedDraft({ kind: 'CURRICULUM', draft: null })).toBeNull();
    expect(typedDraft({ kind: 'ACADEMIC_CALENDAR_XLSX', draft: { groups: [], periods: [], codes: [] } })?.kind).toBe('ACADEMIC_CALENDAR_XLSX');
    expect(typedDraft({ kind: 'ACADEMIC_CALENDAR_XLSX', draft: { rows: [] } })).toBeNull();
  });
});
