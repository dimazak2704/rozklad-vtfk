import type { TimetableConflict } from '@/api/timetable';
import type { ConflictOwner, PublicRoomDto, TemplateLessonDto, Uuid } from '@/api/types';
import { formatDayMonthShort } from '@/lib/date';
import { capitalize, countLabel, weekdayShort } from '@/lib/labels';
import { roomLabel } from '@/lib/schedule';
import { formatTeacherName } from '@/lib/teacher-name';
import { CONFLICT_KIND_LABEL } from './labels';

export interface ConflictSummary {
  title: string;
  detail: string;
  when: string;
  lessons: TemplateLessonDto[];
  /** Чиє це вікно чи день: туди веде «Показати в сітці». Без нього — невідомо або вид конфлікту власника не має. */
  owner?: ConflictOwner;
}

/** RoomOccupancyRule counts a stream once and checks each week independently. */
function peakOccupancy(lessons: readonly TemplateLessonDto[]): number {
  const count = (week: 'NUMERATOR' | 'DENOMINATOR') => new Set(
    lessons.filter((lesson) => lesson.parity === 'BOTH' || lesson.parity === week).map((lesson) => lesson.streamId ?? lesson.id),
  ).size;
  return Math.max(count('NUMERATOR'), count('DENOMINATOR'));
}

function briefList(values: string[]): string {
  const labels = [...new Set(values)];
  return labels.length <= 2 ? labels.join(' · ') : `${labels.slice(0, 2).join(' · ')} +${labels.length - 2}`;
}

/**
 * Чиє вікно, коли сервер цього не сказав: лише якщо всі заняття довкола спільні або для групи, або для викладача.
 * Спільні для обох — невідомо, чиє: вікно може бути і в групи, і в її викладача.
 */
function windowOwner(lessons: readonly TemplateLessonDto[]): ConflictOwner | null {
  const first = lessons[0];
  if (!first) return null;
  const oneGroup = lessons.every((lesson) => lesson.group.id === first.group.id);
  const teacher = lessons.every((lesson) => lesson.teacher?.id === first.teacher?.id) ? first.teacher : null;
  if (oneGroup === Boolean(teacher)) return null;
  return teacher ? { type: 'TEACHER', id: teacher.id, label: teacher.shortName } : { type: 'GROUP', id: first.group.id, label: first.group.code };
}

/** Викладач — як у клітинках сітки («Марценюк Н. М.»), а не «Марценюк Н.М.» із сервера; група — своїм кодом. */
const ownerName = (owner: ConflictOwner): string =>
  owner.type === 'TEACHER' ? formatTeacherName({ shortName: owner.label }, 'grid') : owner.label;

/** Never parse a translated message. The server explanation remains available for every item. */
export function summarizeConflict(
  conflict: TimetableConflict,
  lessonsById: ReadonlyMap<Uuid, TemplateLessonDto>,
  roomsById: ReadonlyMap<Uuid, PublicRoomDto>,
): ConflictSummary {
  const lessons = conflict.lessonIds.map((id) => lessonsById.get(id)).filter((lesson) => lesson !== undefined);
  const first = lessons[0];
  const weekday = conflict.weekday ?? first?.weekday;
  const day = conflict.date ? formatDayMonthShort(conflict.date) : weekday ? weekdayShort(weekday) : null;
  const when = [day, `${conflict.pair} пара`].filter(Boolean).join(' · ');
  const title = CONFLICT_KIND_LABEL[conflict.kind];
  const fallback = { title, detail: conflict.message, when, lessons };
  if (!first || lessons.length !== conflict.lessonIds.length) return fallback;

  const groups = lessons.map((lesson) => lesson.group.code);
  const group = lessons.every((lesson) => lesson.group.id === first.group.id) ? first.group.code : null;
  const teacher = first.teacher && lessons.every((lesson) => lesson.teacher?.id === first.teacher?.id)
    ? formatTeacherName(first.teacher, 'grid')
    : null;
  const subjects = briefList(lessons.map((lesson) => lesson.discipline.shortName));
  const slot = { when, lessons };
  switch (conflict.kind) {
    case 'ROOM': {
      const room = first.room && roomsById.get(first.room.id);
      // Mixed or stale references can occur as the board refreshes after a move.
      if (!room || !lessons.every((l) => l.room?.id === room.id && l.weekday === weekday && l.pair === conflict.pair)) return fallback;
      const concurrent = peakOccupancy(lessons);
      if (concurrent <= room.maxParallel || room.maxParallel < 1) return fallback;
      const name = room.type === 'GYM' && /^с\.?\s*з\.?$/iu.test(room.name) ? 'Спортзал' : capitalize(roomLabel(room.name) ?? room.name);
      const onePerGroup = !lessons.some((lesson) => lesson.streamId) && new Set(groups).size === lessons.length;
      const count = onePerGroup
        ? countLabel(concurrent, ['група', 'групи', 'груп'])
        : countLabel(concurrent, ['заняття', 'заняття', 'занять']);
      const detail = room.maxParallel > 1 || !onePerGroup || groups.length > 2
        ? `${count}, ліміт ${room.maxParallel}`
        : briefList(groups);
      return { ...slot, title: name, detail };
    }
    case 'TEACHER':
      return teacher ? { ...slot, title: teacher, detail: group ? `${group} · ${subjects}` : briefList(groups) } : fallback;
    case 'GROUP':
      return group ? { ...slot, title: `Накладка в ${group}`, detail: subjects } : fallback;
    case 'UNAVAILABLE':
    case 'UNWANTED':
      return teacher ? { ...slot, title, detail: `${teacher} · ${briefList(groups)}` } : fallback;
    case 'ROOM_TYPE':
    case 'CAPACITY':
      return { ...slot, title, detail: [group, subjects, roomLabel(first.room?.name)].filter(Boolean).join(' · ') };
    case 'WINDOW': {
      const owner = conflict.owner ?? windowOwner(lessons);
      if (!owner) return fallback;
      return { ...slot, title: owner.type === 'TEACHER' ? 'Вікно у викладача' : 'Вікно у групи', detail: ownerName(owner), owner };
    }
    case 'DISCIPLINE_REPEAT':
    case 'SHIFT':
      return { ...slot, title, detail: [group, subjects].filter(Boolean).join(' · ') };
    case 'BROKEN_DAY':
    case 'DAY_OVERLOAD':
      return conflict.owner
        ? { ...slot, title, detail: ownerName(conflict.owner), owner: conflict.owner }
        : { ...slot, title, detail: group ?? conflict.message };
  }
}
