package ua.vtc.rozklad.core.cabinet.internal.notify;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;
import java.util.UUID;
import ua.vtc.rozklad.contracts.ChangeStatus;
import ua.vtc.rozklad.contracts.LessonKind;
import ua.vtc.rozklad.core.journal.ColumnKind;
import ua.vtc.rozklad.core.journal.GradeScale;
import ua.vtc.rozklad.core.timetable.LessonViewKind;

/**
 * Bodies of the cabinet's internals for notification ({@code /api/internal/notify/**}, SERVICE_NOTIFICATION, lane
 * 2-3b; fixtures in {@code testdata/contracts/notify/}). Contracts on RabbitMQ carry ids only (DEC-09): notification
 * fetches these at send time. Student data here is the addressed student's own and only what the student sees.
 */
public final class NotifyDtos {

    private NotifyDtos() {
    }

    public record GroupDto(UUID id, String code) {
    }

    public record DisciplineDto(UUID id, String shortName, String name) {
    }

    /**
     * {@code GET /api/internal/notify/students/{studentId}/digest?since=[&gradebookId=…]}: the student's cells
     * written after {@code since}, as the student sees them now (a corrected grade in its final state, a deleted one
     * absent). Fixture {@code student-digest.json}.
     *
     * @param accountId the student's sign-in account ({@code null} when none is linked)
     */
    public record StudentDigestDto(UUID studentId, UUID accountId, Instant since, Instant asOf, int entryCount,
                                   List<DigestGradebook> gradebooks) {

        public StudentDigestDto {
            gradebooks = List.copyOf(gradebooks);
        }
    }

    /** One gradebook with new entries, gradebooks by discipline name. */
    public record DigestGradebook(UUID gradebookId, UUID semesterId, GroupDto group, DisciplineDto discipline,
                                  GradeScale gradeScale, List<DigestEntry> entries) {

        public DigestGradebook {
            entries = List.copyOf(entries);
        }
    }

    /**
     * A cell as the student sees it, in grid order.
     *
     * @param pair       the pair of a LESSON column, otherwise {@code null}
     * @param title      the teacher's title of an own or control period column, otherwise {@code null}
     * @param mark       the mark of the cell («н», «зар» …), {@code null} without one
     * @param comment    the teacher's comment, only when made public
     * @param label      the cell's label name, only when visible to students
     */
    public record DigestEntry(UUID columnId, ColumnKind columnKind, LocalDate date, Integer pair,
                              LessonKind lessonKind, String title, Integer grade, MarkDto mark, String comment,
                              String label, Instant updatedAt) {
    }

    public record MarkDto(String code, String meaning, boolean absence, boolean excused) {
    }

    /**
     * {@code GET /api/internal/notify/students/{studentId}/bot-summary}: what the bot's private menus «Сьогодні»,
     * «Мої оцінки», «Мої пропуски» show. Fixture {@code student-bot-summary.json}.
     *
     * @param group    the student's group today ({@code null} when none)
     * @param semester the active semester ({@code null} outside every semester; then grades and absences are empty)
     */
    public record BotSummaryDto(UUID studentId, UUID accountId, LocalDate date, GroupDto group, BotToday today,
                                SemesterDto semester, List<BotGrade> grades, BotAbsences absences) {

        public BotSummaryDto {
            grades = List.copyOf(grades);
        }
    }

    public record SemesterDto(UUID id, String name) {
    }

    /** Today's own lessons (whole group and own subgroups, changes applied). */
    public record BotToday(boolean studyDay, String note, List<BotLesson> lessons) {

        public BotToday {
            lessons = List.copyOf(lessons);
        }
    }

    public record BotLesson(int pair, LocalTime startsAt, LocalTime endsAt, String discipline, String teacher,
                            String room, int subgroup, LessonViewKind kind, boolean changed, boolean online) {
    }

    /** The student's summary of one gradebook of the semester, by discipline name. */
    public record BotGrade(UUID gradebookId, String discipline, GradeScale gradeScale, BigDecimal average,
                           int gradedCount, BigDecimal lastControlPeriod, int twos, int notCertified) {
    }

    /** Hours missed in the semester up to today; {@code excusedHours} by the mark only (DEC-14, no curator excuses). */
    public record BotAbsences(int pairs, int hours, int excusedHours, int unexcusedHours) {
    }

    /**
     * {@code GET /api/internal/notify/substitutions/{changeId}/students}: who a published change concerns. Fixture
     * {@code substitution-students.json}.
     *
     * @param subgroupNumber 0 = the whole group
     * @param students       students of the group on the date in the affected subgroup with a linked, switched-on
     *                       sign-in account; empty unless {@code status} is APPLIED (a change is pushed only once it
     *                       is published)
     */
    public record SubstitutionStudentsDto(UUID changeId, LocalDate date, int pairFrom, int pairTo, GroupDto group,
                                          int subgroupNumber, ChangeStatus status, List<AddressedStudent> students) {

        public SubstitutionStudentsDto {
            students = List.copyOf(students);
        }
    }

    public record AddressedStudent(UUID studentId, UUID accountId) {
    }
}
