import { useState } from 'react';
import { useMyAbsences, useMySchedule } from '@/api/me';
import type { AbsenceDto, IsoDate, Uuid } from '@/api/types';
import { addDays, compareIsoDates, kyivClock, nearestStudyDay } from '@/lib/date';
import { latestStart } from './absence-schema';
import { firstAbsenceDay } from './my-day';
import { useAssignedScheduleState } from './useAssignedSchedule';

/** Скільки днів наперед шукаємо мою найближчу пару: два тижні — і чисельник, і знаменник. */
const LOOK_AHEAD_DAYS = 13;

interface AbsenceStart {
  /** День, з якого форма починає. */
  first: IsoDate;
  /** День, з якого вона починає знову, коли цю відсутність щойно надіслано. */
  next: (created: AbsenceDto) => IsoDate;
}

/**
 * З якого дня починає форма відсутності (`firstAbsenceDay`), або null, доки мій розклад і відсутності вантажаться.
 * `deleted` — відсутності, які щойно видалили: вони вже не займають дня. `first` рахуємо раз: коли форма вже на екрані, вибір у календарі не має стрибнути, бо скінчилася пара чи оновились дані.
 */
export function useFirstAbsenceDay(teacherId: Uuid, today: IsoDate, deleted: ReadonlySet<Uuid>): AbsenceStart | null {
  const schedule = useMySchedule(today, addDays(today, LOOK_AHEAD_DAYS));
  const absences = useMyAbsences();
  const { data, pending } = useAssignedScheduleState(schedule.data);
  const [first, setFirst] = useState<IsoDate | null>(null);
  const propose = (created: readonly AbsenceDto[]): IsoDate => {
    const day = firstAbsenceDay(data?.days, today, teacherId, kyivClock().minutes, [
      ...(absences.data ?? []).filter((absence) => !deleted.has(absence.id)),
      ...created,
    ]);
    // відсутність уже внесено на місяці вперед: з дня поза межею почати не можна, тож лишаємо найближчий
    return compareIsoDates(day, latestStart(today)) > 0 ? nearestStudyDay(today) : day;
  };
  if (first === null && !schedule.isPending && !absences.isPending && !pending) setFirst(propose([]));
  return first === null ? null : { first, next: (created) => propose([created]) };
}
