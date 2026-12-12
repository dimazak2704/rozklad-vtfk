import { describe, expect, it } from 'vitest';
import { ApiError } from '@/api/errors';
import type { ExtraTypesDto } from '@/api/rating';
import { draftErrors, hasErrors, move, newRow, sameDraft, serverErrors, toDraft, toUpdate } from './extra-types-draft';

const DTO: ExtraTypesDto = {
  version: 3,
  claimWindowDays: 14,
  types: [
    { id: 'b', name: 'Конференція', description: null, points: 3, evidenceRequired: true, active: true, position: 1 },
    { id: 'old', name: 'Старе', description: null, points: 1, evidenceRequired: false, active: false, position: 2 },
    { id: 'a', name: 'Олімпіада', description: 'Обласний етап', points: 5, evidenceRequired: true, active: true, position: 0 },
  ],
  updatedAt: null,
  updatedBy: null,
};

describe('extras catalogue draft', () => {
  it('orders active rows by position and keeps inactive ones last', () => {
    expect(toDraft(DTO).rows.map((r) => r.id)).toEqual(['a', 'b', 'old']);
  });

  it('sends active rows first, stored inactive rows too, and drops new rows removed before saving', () => {
    const draft = toDraft(DTO);
    const added = { ...newRow(), name: '  Хакатон ', points: 2 };
    const removedNew = { ...newRow(), name: 'Чернетка', active: false };
    const update = toUpdate({ ...draft, rows: [...draft.rows, added, removedNew] }, DTO.version);
    expect(update.version).toBe(3);
    expect(update.types.map((t) => t.name)).toEqual(['Олімпіада', 'Конференція', 'Хакатон', 'Старе']);
    expect(update.types[2]).not.toHaveProperty('id');
    expect(update.types[0]).toMatchObject({ id: 'a', description: 'Обласний етап' });
    expect(update.types[1]).toMatchObject({ description: null });
  });

  it('notices changes in order and values only', () => {
    const draft = toDraft(DTO);
    expect(sameDraft(draft, toDraft(DTO))).toBe(true);
    expect(sameDraft({ ...draft, rows: move(draft.rows, 'a', 1) }, draft)).toBe(false);
    expect(sameDraft({ ...draft, claimWindowDays: 15 }, draft)).toBe(false);
  });

  it('moves among active rows and stops at the ends', () => {
    const rows = toDraft(DTO).rows;
    expect(move(rows, 'b', -1).map((r) => r.id)).toEqual(['b', 'a', 'old']);
    expect(move(rows, 'a', -1).map((r) => r.id)).toEqual(['a', 'b', 'old']);
    expect(move(rows, 'b', 1).map((r) => r.id)).toEqual(['a', 'b', 'old']);
  });

  it('checks names, duplicates among active rows, points and the window', () => {
    const draft = toDraft(DTO);
    const [a, b, old] = draft.rows;
    const errors = draftErrors({
      claimWindowDays: 181,
      rows: [a!, { ...b!, name: ' олімпіада ', points: 0 }, { ...old!, name: 'Олімпіада' }, { ...newRow(), name: '', points: 1.234 }],
    });
    expect(errors.window).toBeTruthy();
    expect(errors.rows[b!.key]).toEqual({ name: 'Така назва вже є в переліку.', points: 'Від 0,01 до 100 балів.' });
    // an inactive row may repeat a name
    expect(errors.rows[old!.key]).toBeUndefined();
    expect(Object.keys(Object.values(errors.rows).at(-1)!)).toEqual(['name', 'points']);
    expect(hasErrors(draftErrors(draft))).toBe(false);
    expect(draftErrors({ ...draft, claimWindowDays: null }).window).toBeTruthy();
  });

  it('maps server field errors back to the rows in the order they were sent', () => {
    const draft = toDraft(DTO);
    const error = new ApiError({
      status: 400,
      errors: [
        { field: 'types[1].name', message: 'Зайнята назва' },
        { field: 'types[2].points', message: 'Забагато' },
        { field: 'claimWindowDays', message: 'Задовго' },
      ],
    });
    const mapped = serverErrors(error, draft)!;
    expect(mapped.window).toBe('Задовго');
    expect(mapped.rows.b).toEqual({ name: 'Зайнята назва' });
    expect(mapped.rows.old).toEqual({ points: 'Забагато' });
    expect(serverErrors(new ApiError({ status: 409 }), draft)).toBeNull();
    expect(serverErrors(new Error('x'), draft)).toBeNull();
  });
});
