package ua.vtc.rozklad.core.journal;

import java.time.LocalDate;
import java.util.Objects;
import java.util.UUID;

/**
 * Hours a student missed at one pair: an absence mark («н» or a teacher's absence mark) in an ACTIVE LESSON column,
 * inside the student's membership in the gradebook's group. One row per (student, date, pair) however many columns
 * hold the absence (a stream, a merged subgroup pair).
 *
 * @param hours   the mark's {@code absence_hours}, otherwise the hours of a pair (setting
 *                {@code accounting.hoursPerPair})
 * @param excused the absence mark is an excused one (DEC-14); a pair held in several columns is excused when any of
 *                them is. Curator excuse ranges are applied by the curator module, not here
 */
public record StudentAbsence(UUID studentId, LocalDate date, int pair, UUID disciplineId, int hours,
                             boolean excused) {

    public StudentAbsence {
        Objects.requireNonNull(studentId, "studentId");
        Objects.requireNonNull(date, "date");
        Objects.requireNonNull(disciplineId, "disciplineId");
    }
}
