import { describe, expect, it } from 'vitest';
import type { BellSlotDto, ChangeDto } from '@/api/types';
import { teacherNamed } from '@/mocks/fixtures';
import { changesForTeacher } from '@/mocks/handlers/public';
import { changeDetailsLesson, changeStatusNote } from './change-details';

const krentsin = teacherNamed('Кренцін');
const NOW = new Date('2026-11-09T08:05:00Z');

const BELLS: BellSlotDto[] = [
  { pair: 1, startsAt: '08:30', endsAt: '09:30' },
  { pair: 2, startsAt: '09:40', endsAt: '10:40' },
  { pair: 3, startsAt: '11:00', endsAt: '12:00' },
] as BellSlotDto[];

function confirmed(patch: Partial<ChangeDto> = {}): ChangeDto {
  const found = changesForTeacher(krentsin.id, NOW).find((change) => change.status === 'PENDING_CONFIRMATION');
  if (!found) throw new Error('у демо-даних немає запиту на заміну');
  return { ...found, status: 'CONFIRMED', teacherAnswer: 'CONFIRM', ...patch };
}

describe('деталі рядка «Мої заміни»', () => {
  it('заняття картки — з самої заміни: нова дисципліна, моя аудиторія, кого заміняю, і жодних даних публічної сітки', () => {
    const change = confirmed({ pairFrom: 1, pairTo: 1 });
    const lesson = changeDetailsLesson(change, BELLS, krentsin.id);
    expect(lesson).toMatchObject({
      id: `change-${change.id}`,
      pair: 1,
      startsAt: '08:30',
      endsAt: '09:30',
      kind: 'SUBSTITUTED',
      group: change.group,
      room: change.new.room ?? change.original.room,
      changeId: change.id,
      original: { teacher: change.original.teacher },
    });
    expect(lesson?.teacher?.id).toBe(krentsin.id);
  });

  it('кілька пар поспіль — одне заняття від початку першої до кінця останньої', () => {
    const lesson = changeDetailsLesson(confirmed({ kind: 'ADDITIONAL', pairFrom: 1, pairTo: 3 }), BELLS, krentsin.id);
    expect(lesson).toMatchObject({ pair: 1, pairTo: 3, startsAt: '08:30', endsAt: '12:00', kind: 'ADDITIONAL' });
    const block = changeDetailsLesson(confirmed({ kind: 'BLOCK', pairFrom: 1, pairTo: 3 }), BELLS, krentsin.id);
    expect(block).toMatchObject({ pair: 1, pairTo: 3, startsAt: '08:30', endsAt: '12:00', kind: 'BLOCK' });
    // без дзвінків — самі пари
    expect(changeDetailsLesson(confirmed({ kind: 'ADDITIONAL', pairFrom: 1, pairTo: 3 }))).toMatchObject({ pair: 1, pairTo: 3, startsAt: null, endsAt: null });
  });

  it('зміна аудиторії й скасування — не «Заміна»; без дисципліни картки немає', () => {
    expect(changeDetailsLesson(confirmed({ kind: 'ROOM_CHANGE' }), BELLS)?.kind).toBe('ROOM_CHANGED');
    expect(changeDetailsLesson(confirmed({ kind: 'CANCEL' }), BELLS)?.kind).toBe('CANCELLED');
    const base = confirmed();
    const bare = { ...base, new: { ...base.new, discipline: null }, original: { ...base.original, discipline: null } };
    expect(changeDetailsLesson(bare, BELLS)).toBeNull();
  });

  it('пояснення до стану: не опубліковано, у розпорядженні, розпорядження виправили, «Не можу» після публікації', () => {
    expect(changeStatusNote(confirmed())).toMatch(/^Розпорядження ще не опубліковано: у розкладі групи й аудиторії/);
    expect(changeStatusNote(confirmed({ status: 'APPLIED' }))).toMatch(/вже в опублікованому розпорядженні/);
    expect(changeStatusNote(confirmed({ status: 'APPLIED', supersededBy: { changeId: 'x', kind: 'CANCEL', orderId: null } }))).toMatch(
      /^Розпорядження виправили: вести цю пару вам уже не потрібно\.$/,
    );
    expect(changeStatusNote(confirmed({ status: 'APPLIED', approvalMode: 'NOTIFY', teacherAnswer: 'DECLINE' }))).toMatch(/Диспетчер вирішить/);
    expect(changeStatusNote(confirmed({ status: 'DECLINED' }))).toBeNull();
    const several = { status: 'APPLIED', kind: 'ADDITIONAL', pairFrom: 1, pairTo: 2 } as const;
    expect(changeStatusNote(confirmed({ ...several, supersededBy: { changeId: 'x', kind: 'CANCEL', orderId: null } }))).toMatch(/вести ці пари вам уже не потрібно\.$/);
    expect(changeStatusNote(confirmed({ ...several, teacherAnswer: 'DECLINE' }))).toMatch(/хто проведе пари, і/);
  });
});
