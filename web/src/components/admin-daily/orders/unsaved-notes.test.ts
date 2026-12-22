/**
 * Незбережені примітки за id документа: що лишається людині, коли примітки тим часом міняє сервер, і коли правку
 * вважаємо збереженою.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { discardNotes, editNotes, hasUnsavedNotes, newNoteRow, notesSaved, notesToSave, rebaseNotes, unsavedNoteTexts, type NoteRow } from './unsaved-notes';

const rows = (...texts: string[]): NoteRow[] => texts.map((text, index) => ({ key: `r${index}`, text }));
const texts = (list: readonly NoteRow[]) => list.map((row) => row.text);
const order = (notes: string[], id = 'o-1') => ({ id, notes });

afterEach(() => discardNotes());

describe('rebaseNotes', () => {
  it('чуже нове — в кінець, прибране на сервері зникає, власне не чіпаємо', () => {
    const draft = { base: ['Практика 2КІ3', 'НС 3Ф'], rows: rows('Практика 2КІ3', 'НС 3Ф', 'Спортзал') };
    expect(texts(rebaseNotes(draft, ['Практика 2КІ3', 'НС 1М']))).toEqual(['Практика 2КІ3', 'Спортзал', 'НС 1М']);
  });

  it('примітку, яку людина вже править, зміна на сервері не прибирає', () => {
    const draft = { base: ['НС 3Ф'], rows: rows('НС 3Ф до п’ятниці') };
    expect(texts(rebaseNotes(draft, []))).toEqual(['НС 3Ф до п’ятниці']);
  });

  it('однаковий текст від колеги не дублюється', () => {
    expect(texts(rebaseNotes({ base: [], rows: rows(' Спортзал ') }, ['Спортзал']))).toEqual([' Спортзал ']);
  });

  it('на сервері нічого не змінилося — рядки ті самі, з тими самими ключами', () => {
    const draft = { base: ['НС 3Ф'], rows: rows('НС 3Ф', '') };
    expect(rebaseNotes(draft, ['НС 3Ф'])).toBe(draft.rows);
  });
});

describe('правки документа', () => {
  it('кожен документ має своє; відкинути одне не чіпає іншого', () => {
    editNotes(order([], 'a'), () => rows('Перше'));
    editNotes(order([], 'b'), () => rows('Друге'));
    discardNotes('a');
    expect(hasUnsavedNotes('a')).toBe(false);
    expect(unsavedNoteTexts('b')).toEqual(['Друге']);
  });

  it('порожнє поле й повернений текст — не правка', () => {
    editNotes(order(['НС 3Ф']), (list) => [...list, newNoteRow()]);
    expect(hasUnsavedNotes('o-1')).toBe(false);
    editNotes(order(['НС 3Ф']), () => rows('НС 3Ф', 'Спортзал'));
    expect(hasUnsavedNotes('o-1')).toBe(true);
    editNotes(order(['НС 3Ф']), () => rows('НС 3Ф'));
    expect(hasUnsavedNotes('o-1')).toBe(false);
  });

  it('збережено разом з приміткою колеги: незбереженого не лишається', () => {
    // людина почала з порожнього, колега тим часом додав своє, редактор показав і зберіг обидві
    editNotes(order([]), () => rows('Спортзал'));
    const sent = rebaseNotes({ base: [], rows: rows('Спортзал') }, ['НС 3Ф']);
    notesSaved(order(['НС 3Ф']), order(notesToSave(sent)), sent);
    expect(hasUnsavedNotes('o-1')).toBe(false);
  });

  it('дописане, поки йшов запит, лишається незбереженим поверх збереженого', () => {
    const before = order(['НС 3Ф']);
    const sent = rows('НС 3Ф', 'Спортзал');
    editNotes(before, () => [...sent, { key: 'late', text: 'Бібліотека' }]);
    notesSaved(before, order(['НС 3Ф', 'Спортзал']), sent);
    expect(unsavedNoteTexts('o-1')).toEqual(['НС 3Ф', 'Спортзал', 'Бібліотека']);
    // збережене вже на сервері: повернення до нього — не правка
    editNotes(order(['НС 3Ф', 'Спортзал']), (list) => list.filter((row) => row.key !== 'late'));
    expect(hasUnsavedNotes('o-1')).toBe(false);
  });
});
