/** Тексти про пари шаблону: що писати в клітинці, підпис для читача екрана, короткі назви слотів. */
import type { TimetableConflict } from '@/api/timetable';
import type { MoveLessonRequest, TemplateLessonDto } from '@/api/types';
import { capitalize, countLabel, weekdayName, weekdayShort } from '@/lib/labels';
import { roomLabel } from '@/lib/schedule';
import { formatTeacherName, type TeacherNameOptions } from '@/lib/teacher-name';
import type { BoardView } from './grid';
import { CONFLICT_KIND_LABEL, PARITY_SHORT } from './labels';

/**
 * Що писати в клітинці залежно від подання: групі — викладача, викладачу — групу, аудиторії — обох.
 * `lines` — те саме по частинах (вузька доріжка підгрупи ставить кожну окремим рядком), `detail` — одним рядком.
 */
export function chipText(
  lesson: TemplateLessonDto,
  view: BoardView,
  names: TeacherNameOptions = {},
): { title: string; detail: string; lines: string[]; room: string | null; teacher: string | null } {
  const room = roomLabel(lesson.room?.name);
  const cohort = lesson.subgroup > 0 ? `${lesson.group.code}/${lesson.subgroup}` : lesson.group.code;
  // викладач у клітинці — «Прізвище І. Б.» (lib/teacher-name)
  const teacher = lesson.teacher ? formatTeacherName(lesson.teacher, 'grid', names) : null;
  const parts =
    view === 'group'
      ? { title: lesson.discipline.shortName, lines: [teacher, room] }
      : view === 'teacher'
        ? { title: cohort, lines: [lesson.discipline.shortName, room] }
        : { title: cohort, lines: [lesson.discipline.shortName, teacher] };
  const lines = parts.lines.filter((line): line is string => Boolean(line));
  return { title: parts.title, detail: lines.join(' · '), lines, room, teacher: view === 'teacher' ? null : teacher };
}

/** Preserve the visible label. Add only the omitted entity, slot and short conflict summary. */
export function lessonAriaLabel(
  lesson: TemplateLessonDto,
  conflicts: readonly TimetableConflict[],
  view: BoardView,
  visible: ReturnType<typeof chipText>,
): string {
  const parts = [
    visible.title,
    ...visible.lines,
    lesson.discipline.name !== lesson.discipline.shortName ? lesson.discipline.name : null,
    view === 'group' ? lesson.group.code : null,
    view === 'group' && lesson.subgroup > 0 ? `${lesson.subgroup} підгрупа` : null,
    view === 'teacher' && lesson.teacher ? formatTeacherName(lesson.teacher, 'grid') : null,
    view === 'room' ? roomLabel(lesson.room?.name) : null,
    `${weekdayName(lesson.weekday)}, ${lesson.pair} пара, ${PARITY_SHORT[lesson.parity]}`,
  ];
  const hard = conflicts.filter((c) => c.severity === 'HARD');
  if (hard.length > 0) {
    const kinds = [...new Set(hard.map((conflict) => CONFLICT_KIND_LABEL[conflict.kind]))];
    parts.push(`${countLabel(hard.length, ['конфлікт', 'конфлікти', 'конфліктів'])} — ${kinds.join(', ')}`);
  }
  const warnings = conflicts.length - hard.length;
  if (warnings > 0) parts.push(countLabel(warnings, ['попередження', 'попередження', 'попереджень']));
  if (lesson.online) parts.push('онлайн');
  if (lesson.streamId) parts.push('потік');
  if (lesson.pinned) parts.push('закріплена');
  return parts.filter(Boolean).join(', ');
}

/** «Середа, 4 пара, чисельник» */
export function slotLong(slot: Pick<MoveLessonRequest, 'weekday' | 'pair' | 'parity'>): string {
  return `${capitalize(weekdayName(slot.weekday))}, ${slot.pair} пара, ${PARITY_SHORT[slot.parity]}`;
}

/** «ср 4 (ч)» — для тостів і історії. */
export function slotShort(slot: Pick<MoveLessonRequest, 'weekday' | 'pair' | 'parity'>): string {
  const parity = slot.parity === 'BOTH' ? '' : slot.parity === 'NUMERATOR' ? ' (ч)' : ' (з)';
  return `${weekdayShort(slot.weekday).toLocaleLowerCase('uk')} ${slot.pair}${parity}`;
}

/** «СТП · 4КІ3/1» */
export function lessonShort(lesson: Pick<TemplateLessonDto, 'discipline' | 'group' | 'subgroup'>): string {
  return `${lesson.discipline.shortName} · ${lesson.group.code}${lesson.subgroup > 0 ? `/${lesson.subgroup}` : ''}`;
}

/** Повна назва пари для підтверджень: «СТП · 4КІ3 — вівторок, 4 пара, щотижня». */
export function lessonTitle(lesson: TemplateLessonDto): string {
  return `${lessonShort(lesson)} — ${weekdayName(lesson.weekday)}, ${lesson.pair} пара, ${PARITY_SHORT[lesson.parity]}`;
}
