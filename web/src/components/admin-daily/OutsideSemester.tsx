import type { IsoDate, SemesterDto } from '@/api/types';
import { Button, EmptyState } from '@/components/ui';
import { formatDateRange, formatWeekdayDate, formatWeekdayDateAfterDo } from '@/lib/date';
import { nearestStudyDay } from './study-days';

interface OutsideSemesterProps {
  date: IsoDate;
  semester: Pick<SemesterDto, 'startsOn' | 'endsOn'>;
  /** Що це означає для сторінки: «замін немає», «розпорядження не складають». */
  consequence: string;
  /** Речення після меж семестру. */
  note?: string;
  onGoTo: (day: IsoDate) => void;
}

/** Дата поза семестром: чому тут порожньо і дорога до найближчого навчального дня. */
export function OutsideSemester({ date, semester, consequence, note, onGoTo }: OutsideSemesterProps) {
  const nearest = nearestStudyDay(date, semester);
  return (
    <EmptyState
      title={`${formatWeekdayDate(date)} — поза семестром, ${consequence}.`}
      description={[`Семестр триває ${formatDateRange(semester.startsOn, semester.endsOn)}.`, note].filter(Boolean).join(' ')}
      action={
        <Button variant="secondary" onClick={() => onGoTo(nearest)}>
          До {formatWeekdayDateAfterDo(nearest)}
        </Button>
      }
    />
  );
}
