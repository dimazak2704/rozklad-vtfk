import type { TeacherRef } from '@/api/types';
import { cn } from '@/lib/cn';
import { useTeacherLabel } from '../useTeacherLabel';
import { useCallAhead } from './useTeacherReply';

interface CallNoteProps {
  /** Кого призначає дія; null — нікого. */
  teacher: Pick<TeacherRef, 'id' | 'shortName' | 'displayName'> | null | undefined;
  /** Режим погодження саме цієї пари: прохання йде лише в CONFIRM. */
  approvalMode: string | null | undefined;
  className?: string;
}

/** Біля «Надіслати прохання»: до цього викладача воно не дійде, тож треба дзвонити. Видно ще до дії. */
export function CallNote({ teacher, approvalMode, className }: CallNoteProps) {
  const name = useTeacherLabel();
  const ahead = useCallAhead(teacher?.id, approvalMode === 'CONFIRM');
  if (!teacher || !ahead) return null;
  return (
    <p role="status" className={cn('text-ui text-pretty text-change', className)}>
      {ahead(name(teacher))}
    </p>
  );
}
