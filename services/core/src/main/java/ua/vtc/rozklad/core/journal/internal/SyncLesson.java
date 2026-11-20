package ua.vtc.rozklad.core.journal.internal;

import java.time.LocalDate;
import java.util.Objects;
import java.util.UUID;
import java.util.stream.Stream;
import ua.vtc.rozklad.contracts.LessonKind;
import ua.vtc.rozklad.core.journal.JournalColumn.LessonLink;
import ua.vtc.rozklad.core.timetable.LessonOrigin;

/**
 * A SCHEDULED dated lesson as the column sync sees it (JPQL constructor expression). A lesson made by a change
 * carries the lessons that change replaced: {@code replacedLessonId} ({@code change.original_lesson_id}) and
 * {@code swappedLessonId} ({@code change.swap_lesson_id}: the moved pair of a SWAP, the partner of a MERGE).
 */
public record SyncLesson(UUID lessonId, UUID disciplineId, LocalDate date, int pair, int subgroup, UUID teacherId,
                         LessonOrigin origin, LessonKind kind, boolean online, UUID changeId, UUID replacedLessonId,
                         UUID swappedLessonId) {

    LessonLink link() {
        return new LessonLink(lessonId, origin, kind, teacherId, online, changeId);
    }

    /** The lesson itself and the lessons its change replaced: a column linked to any of them may follow it. */
    Stream<UUID> sources() {
        return Stream.of(lessonId, replacedLessonId, swappedLessonId).filter(Objects::nonNull).distinct();
    }
}
