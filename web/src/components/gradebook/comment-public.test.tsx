import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { entriesByKey } from '@/api/gradebook';
import { testEntry, testGradebook } from '@/test/gradebook';
import { applyPatch, cellValueOf, planField, sameValue, type GridSnapshot } from './editing';
import { CommentDialog } from './GradebookDialogs';
import { toOp } from './useGradebookWriter';

function snapshotWith(entry: ReturnType<typeof testEntry>): GridSnapshot {
  const gradebook = testGradebook({ students: 2, columns: 2, entries: [entry] });
  return { columns: gradebook.columns, students: gradebook.students, entries: entriesByKey(gradebook.entries), marks: new Map() };
}

describe('коментар, який бачить студент (DEC-16)', () => {
  it('значення клітинки несе прапорець; без коментаря він не тримається', () => {
    const entry = testEntry(0, 0, { grade: 4, comment: 'Звіт без висновків', commentPublic: true });
    const value = cellValueOf(entry, new Map());
    expect(value).toMatchObject({ comment: 'Звіт без висновків', commentPublic: true });
    expect(applyPatch(value, { comment: null })).toMatchObject({ grade: 4, comment: null, commentPublic: false });
    expect(cellValueOf(testEntry(0, 0, { grade: 4, comment: null, commentPublic: true }), new Map())?.commentPublic).toBe(false);
  });

  it('зміна лише прапорця — теж зміна клітинки; той самий прапорець — ні', () => {
    const grid = snapshotWith(testEntry(0, 0, { grade: 5, comment: 'Молодець', commentPublic: false }));
    const rect = { top: 1, left: 0, bottom: 1, right: 0 };
    expect(planField(grid, rect, { comment: 'Молодець', commentPublic: true }).changes).toHaveLength(1);
    expect(planField(grid, rect, { comment: 'Молодець', commentPublic: false }).changes).toHaveLength(0);
    expect(sameValue({ grade: 5, markCode: null, comment: null, labelId: null, commentPublic: true }, { grade: 5, markCode: null, comment: null, labelId: null })).toBe(true);
  });

  it('у пакет іде `commentPublic` з коментарем; прибраний коментар не шле true, яке core відхилить', () => {
    const base = { columnId: 'col-0', studentId: 'student-0' };
    expect(toOp({ ...base, patch: { comment: 'Видно', commentPublic: true } }, 2)).toMatchObject({ comment: 'Видно', commentPublic: true, baseVersion: 2 });
    expect(toOp({ ...base, patch: { commentPublic: true } }, 2)).toMatchObject({ commentPublic: true });
    expect(toOp({ ...base, patch: { comment: null, commentPublic: true } }, 2)).not.toHaveProperty('commentPublic');
    expect(toOp({ ...base, patch: { comment: null, commentPublic: false } }, 2)).toMatchObject({ comment: null, commentPublic: false });
    expect(toOp({ ...base, patch: { grade: 5 } }, null)).not.toHaveProperty('commentPublic');
  });
});

describe('CommentDialog: «Коментар бачить студент»', () => {
  it('без тексту прапорець вимкнено; з текстом зберігає коментар разом з прапорцем', async () => {
    const onSave = vi.fn();
    const user = userEvent.setup();
    render(<CommentDialog open target="Студент01 І., 01.09 пара 1" initial="" onSave={onSave} onClose={() => undefined} />);
    const dialog = screen.getByRole('dialog', { name: 'Коментар' });
    const shown = within(dialog).getByRole('checkbox', { name: /Коментар бачить студент/ });
    expect(shown).toBeDisabled();
    await user.type(within(dialog).getByRole('textbox', { name: /Текст коментаря/ }), 'Перездати до пʼятниці');
    expect(shown).toBeEnabled();
    await user.click(shown);
    await user.click(within(dialog).getByRole('button', { name: 'Зберегти' }));
    expect(onSave).toHaveBeenCalledWith('Перездати до пʼятниці', true);
  });

  it('прибраний текст знімає показ студентові', async () => {
    const onSave = vi.fn();
    const user = userEvent.setup();
    render(<CommentDialog open target="клітинка" initial="Було" initialPublic onSave={onSave} onClose={() => undefined} />);
    const dialog = screen.getByRole('dialog', { name: 'Коментар' });
    expect(within(dialog).getByRole('checkbox', { name: /Коментар бачить студент/ })).toBeChecked();
    await user.clear(within(dialog).getByRole('textbox', { name: /Текст коментаря/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Прибрати коментар' }));
    expect(onSave).toHaveBeenCalledWith(null, false);
  });
});
