package ua.vtc.rozklad.core.accounting.internal;

import java.time.LocalDate;
import java.util.UUID;
import ua.vtc.rozklad.core.timetable.LessonOrigin;

/** Projection of a SCHEDULED lesson of one teacher for {@link TeacherLedger} (JPQL constructor expression). */
public record TeacherLessonFact(UUID lessonId, UUID semesterId, LocalDate date, int pair, UUID groupId,
                                UUID disciplineId, int subgroup, UUID streamId, LessonOrigin origin) {
}
