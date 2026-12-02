/** Відкрита зміна дати для тестів «Розкладу дня»: за замовчуванням заміна викладача 1М на 2 парі. */
import type { ChangeDto, TeacherRef } from '@/api/types';
import { FIXTURE_LESSON } from '@/mocks/fixtures/lesson-options';

interface OpenChangePatch extends Partial<Omit<ChangeDto, 'new'>> {
  newTeacher?: TeacherRef;
}

export function openChange({ newTeacher, ...patch }: OpenChangePatch = {}): ChangeDto {
  return {
    id: `c-${patch.kind ?? 'REPLACE_TEACHER'}-${patch.pairFrom ?? 2}`,
    kind: 'REPLACE_TEACHER',
    status: 'PENDING_CONFIRMATION',
    date: '2026-11-09',
    pairFrom: 2,
    pairTo: 2,
    group: FIXTURE_LESSON.group,
    subgroup: 0,
    original: { discipline: FIXTURE_LESSON.discipline, teacher: FIXTURE_LESSON.teacher, room: FIXTURE_LESSON.room },
    new: { discipline: null, teacher: newTeacher ?? null, room: null },
    reasonCode: 'ABSENT',
    reasonText: null,
    absenceId: null,
    confirmDeadline: null,
    respondedAt: null,
    orderId: null,
    history: [],
    approvalMode: 'CONFIRM',
    originalLessonId: null,
    swapLessonId: null,
    swapFromPair: null,
    printedReason: null,
    responseComment: null,
    remindedAt: null,
    createdBy: null,
    createdAt: '2026-11-08T10:00:00Z',
    version: 0,
    ...patch,
  };
}
