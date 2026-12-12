package ua.vtc.rozklad.core.reports.internal;

import com.fasterxml.jackson.annotation.JsonProperty;
import java.time.LocalDate;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import ua.vtc.rozklad.core.catalog.DisciplineRef;
import ua.vtc.rozklad.core.catalog.GroupRef;
import ua.vtc.rozklad.core.catalog.TeacherRef;

/**
 * D-01 «Пропуски групи»: the hours every student of a group missed over a period, per discipline, split into
 * excused and unexcused (DEC-14). Served as JSON by {@code GET /api/me/reports/absences} (and its admin mirror) and
 * printed by {@link AbsenceMonthlyBuilder}.
 *
 * @param curator     {@code null} when the group has none
 * @param from        first day, inclusive
 * @param to          last day, inclusive
 * @param today       the day the report was made (Kyiv)
 * @param month       {@code true} when the period is exactly one calendar month
 * @param disciplines disciplines with at least one absence in the period, by name
 * @param students    everyone who belonged to the group on a day of the period, in roster order
 */
public record GroupAbsenceReport(GroupRef group, TeacherRef curator, LocalDate from, LocalDate to, LocalDate today,
                                 boolean month, List<DisciplineRef> disciplines, List<Line> students,
                                 Totals totals) {

    public GroupAbsenceReport {
        Objects.requireNonNull(group, "group");
        Objects.requireNonNull(from, "from");
        Objects.requireNonNull(to, "to");
        Objects.requireNonNull(today, "today");
        Objects.requireNonNull(totals, "totals");
        disciplines = List.copyOf(disciplines);
        students = List.copyOf(students);
    }

    /** Missed hours and the excused part of them. */
    public record Hours(int total, int excused) {

        @JsonProperty
        public int unexcused() {
            return total - excused;
        }

        static Hours of(AbsenceTally.Hours hours) {
            return new Hours(hours.total(), hours.excused());
        }
    }

    /** Hours of one discipline; listed only when non-zero. */
    public record DisciplineHours(UUID disciplineId, int total, int excused) {

        @JsonProperty
        public int unexcused() {
            return total - excused;
        }
    }

    /** A student as the report names them. */
    public record Student(UUID id, String fullName, String shortName) {
    }

    /**
     * One student.
     *
     * @param joined first day in the group when it falls inside the period, otherwise {@code null}
     * @param left   last day in the group when it falls inside the period, otherwise {@code null}
     */
    public record Line(Student student, LocalDate joined, LocalDate left, Hours hours,
                       List<DisciplineHours> disciplines) {

        public Line {
            Objects.requireNonNull(student, "student");
            Objects.requireNonNull(hours, "hours");
            disciplines = List.copyOf(disciplines);
        }
    }

    /** Sums over the students. */
    public record Totals(Hours hours, List<DisciplineHours> disciplines, int students, int studentsWithAbsences) {

        public Totals {
            Objects.requireNonNull(hours, "hours");
            disciplines = List.copyOf(disciplines);
        }
    }
}
