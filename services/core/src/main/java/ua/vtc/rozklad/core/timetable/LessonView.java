package ua.vtc.rozklad.core.timetable;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.time.LocalTime;
import java.util.UUID;
import ua.vtc.rozklad.contracts.Parity;
import ua.vtc.rozklad.core.catalog.DisciplineRef;
import ua.vtc.rozklad.core.catalog.GroupRef;
import ua.vtc.rozklad.core.catalog.RoomRef;
import ua.vtc.rozklad.core.catalog.TeacherRef;

/**
 * {@code LessonView} of CONTRACTS.md §1: a dated lesson as students and teachers see it.
 * {@code original} carries what the applied change replaced (taken from the change row; after corrections, the
 * lesson of the timetable the chain of changes began with, not the previous version), and
 * {@code reasonText} the short public reason printed in orders («Відп.», «Зв.зам.» …).
 *
 * @param subgroup 0 = the whole group, 1..n = subgroup
 * @param parity   week parity of the template lesson behind a base-timetable lesson ({@code BOTH} = every
 *                 week); {@code null} for lessons a change or an additional/block pair created
 * @param mergedSubgroups {@code true} when the lesson takes place for both subgroups together («Об'єднання
 *                 підгруп», MERGE_SUBGROUPS); otherwise {@code null} and left out of the JSON
 */
public record LessonView(
        UUID id,
        int pair,
        LocalTime startsAt,
        LocalTime endsAt,
        DisciplineRef discipline,
        TeacherRef teacher,
        RoomRef room,
        GroupRef group,
        int subgroup,
        Parity parity,
        LessonViewKind kind,
        boolean online,
        Original original,
        String reasonText,
        UUID changeId,
        @JsonInclude(JsonInclude.Include.NON_NULL) Boolean mergedSubgroups) {

    /** The replaced lesson: every known field of the original plus its pair when the lesson was moved. */
    public record Original(DisciplineRef discipline, TeacherRef teacher, RoomRef room, Integer pair) {
    }
}
