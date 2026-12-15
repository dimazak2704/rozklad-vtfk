import { describe, expect, it } from 'vitest';
import type { OrderItemDto } from '@/api/types';
import { correctionDiff } from './correction-diff';

function row(id: string, groupCode: string, pairLabel: string, roomText: string | null): OrderItemDto {
  return {
    id,
    groupCode,
    pairLabel,
    rowType: 'REPLACEMENT',
    fromDiscipline: 'СТП',
    fromTeacher: 'Кренцін',
    reasonText: 'Зв.зам.',
    toDiscipline: 'НДКС',
    toTeacher: 'Непийвода',
    roomText,
    changeId: null,
  };
}

describe('correctionDiff', () => {
  it('рядок зі зміненою аудиторією — і новий, і вилучений; однакові рядки з іншим id — без змін', () => {
    const published = { items: [row('a', '4КІ1', '2', '6'), row('b', '4КІ2', '4', '6')], roomChanges: [], notes: ['НС'] };
    const correction = { items: [row('c', '4КІ1', '2', '12'), row('d', '4КІ2', '4', '6')], roomChanges: [], notes: ['НС'] };

    const diff = correctionDiff(published, correction);

    expect(diff.added.map((item) => item.roomText)).toEqual(['12']);
    expect(diff.removed.map((item) => item.roomText)).toEqual(['6']);
    expect(diff.removed[0]?.groupCode).toBe('4КІ1');
    expect(diff.notesChanged).toBe(false);
  });

  it('повтори рахуються поштучно, а змінені примітки помічаються', () => {
    const twice = { items: [row('a', '1М', '3', '110'), row('b', '1М', '3', '110')], roomChanges: [], notes: [] };
    const once = { items: [row('c', '1М', '3', '110')], roomChanges: [], notes: ['Практика'] };

    const diff = correctionDiff(twice, once);

    expect(diff.added).toEqual([]);
    expect(diff.removed).toHaveLength(1);
    expect(diff.notesChanged).toBe(true);
  });
});
