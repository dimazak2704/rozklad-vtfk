import { describe, expect, it } from 'vitest';
import type { ChangeDto, RoomRef } from '@/api/types';
import { bySubgroupText, changeHasTeacher, changeSideOf, changeSideRoom, changeSides, changeTeachers, isSplitChange } from './change-sides';

const t = (id: string) => ({ id, shortName: id, displayName: id });
const eng = { id: 'd-eng', shortName: 'Ін.мова', name: 'Іноземна мова', color: null };
const plain = { subgroup: 2, new: { discipline: eng, teacher: t('a'), room: null } } as Pick<ChangeDto, 'subgroup' | 'new' | 'secondSubgroup'>;
const split = { subgroup: 0, new: { discipline: eng, teacher: t('a'), room: null }, secondSubgroup: { discipline: eng, teacher: t('b'), room: null } };

describe('сторони зміни за підгрупами', () => {
  it('звичайна зміна — одна сторона своєї когорти', () => {
    expect(isSplitChange(plain)).toBe(false);
    expect(changeSides(plain)).toEqual([{ subgroup: 2, parties: plain.new }]);
    expect(changeTeachers(plain).map((x) => x.id)).toEqual(['a']);
  });

  it('поділена пара — 1 підгрупа з `new`, 2 — з `secondSubgroup`; моя сторона — за викладачем', () => {
    expect(isSplitChange(split)).toBe(true);
    expect(changeSides(split).map((side) => [side.subgroup, side.parties.teacher?.id])).toEqual([
      [1, 'a'],
      [2, 'b'],
    ]);
    expect(changeSideOf(split, 'b').subgroup).toBe(2);
    expect(changeSideOf(split, 'zzz').subgroup).toBe(1);
    expect(changeSideOf(split).subgroup).toBe(1);
    expect(changeTeachers(split).map((x) => x.id)).toEqual(['a', 'b']);
    expect(changeHasTeacher(split, 'b')).toBe(true);
    expect(changeHasTeacher(split, null)).toBe(false);
    expect(changeHasTeacher(plain, 'b')).toBe(false);
  });
});

describe('аудиторія сторони зміни — як ChangeEffectPlanner у core', () => {
  const r = (name: string): RoomRef => ({ id: `r-${name}`, name, type: 'CLASSROOM' });
  const original = { discipline: eng, teacher: t('x'), room: r('6') };
  const splitNoRooms = { ...split, original };

  it('1 підгрупа без вказаної — в аудиторії пари; 2-га — лише вказана', () => {
    const [first, second] = changeSides(splitNoRooms);
    expect(changeSideRoom(splitNoRooms, first!)?.name).toBe('6');
    expect(changeSideRoom(splitNoRooms, second!)).toBeNull();
    const withRooms = { ...splitNoRooms, new: { ...split.new, room: r('11') }, secondSubgroup: { ...split.secondSubgroup, room: r('12') } };
    expect(changeSides(withRooms).map((side) => changeSideRoom(withRooms, side)?.name)).toEqual(['11', '12']);
  });

  it('звичайна зміна (і пари 2 підгрупи) — вказана, інакше аудиторія пари', () => {
    const own = { ...plain, original, secondSubgroup: null };
    expect(changeSideRoom(own, changeSideOf(own))?.name).toBe('6');
  });

  it('рядок розпорядження: «6/12», «6/», однакові — один раз, обох немає — null', () => {
    expect(bySubgroupText('6', '12')).toBe('6/12');
    expect(bySubgroupText('6', null)).toBe('6/');
    expect(bySubgroupText(null, '12')).toBe('/12');
    expect(bySubgroupText('6', '6')).toBe('6');
    expect(bySubgroupText(null, undefined)).toBeNull();
  });
});
