import type { IsoDate, SemesterDto } from '@/api/types';
import { compareIsoDates, isWeekend, shiftStudyDay } from '@/lib/date';

type Bounds = Pick<SemesterDto, 'startsOn' | 'endsOn'>;

/** Чи жоден день проміжку не належить семестру (або семестру ще немає): пар, замін і розпоряджень на ці дні немає. */
export function outsideSemester(from: IsoDate, to: IsoDate, semester: Bounds | null): boolean {
  return !semester || compareIsoDates(to, semester.startsOn) < 0 || compareIsoDates(from, semester.endsOn) > 0;
}

/** Найближчий до дати поза семестром будній день семестру: перший, якщо він ще попереду, або останній. */
export function nearestStudyDay(date: IsoDate, { startsOn, endsOn }: Bounds): IsoDate {
  const ahead = compareIsoDates(date, startsOn) < 0;
  const edge = ahead ? startsOn : endsOn;
  return isWeekend(edge) ? shiftStudyDay(edge, ahead ? 1 : -1) : edge;
}
