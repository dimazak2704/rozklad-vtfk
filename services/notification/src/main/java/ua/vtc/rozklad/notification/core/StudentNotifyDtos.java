package ua.vtc.rozklad.notification.core;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/**
 * What core's {@code /api/internal/notify/**} tells notification about one student (diploma lanes 2-3b → 2-4a).
 * Core builds these from {@code StudentJournalQueries}, so the journal's visibility rules (hidden columns, hidden
 * comments) already hold. The records mirror core's {@code cabinet.internal.notify.NotifyDtos}; unknown fields are
 * ignored (additive contract); fixtures are in {@code testdata/contracts/notify/} (owned by core).
 */
public final class StudentNotifyDtos {

    private StudentNotifyDtos() {
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record Group(UUID id, String code) {
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record Discipline(UUID id, String shortName, String name) {
    }

    /**
     * {@code GET /api/internal/notify/students/{id}/digest?since=}: the student's cells whose current value was
     * written at or after {@code since}, per gradebook. A deleted value is not listed; a corrected one is listed with
     * its current value. {@code accountId} is null when the student has no sign-in account (nobody to tell).
     */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public record StudentDigest(UUID studentId, UUID accountId, Instant since, Instant asOf, Integer entryCount,
                                List<DigestGradebook> gradebooks) {

        public StudentDigest {
            gradebooks = gradebooks == null ? List.of() : List.copyOf(gradebooks);
        }

        /** The group of the digest (the first gradebook's), null without entries. */
        public String groupCode() {
            return gradebooks.stream().map(DigestGradebook::group).filter(group -> group != null && group.code() != null)
                    .map(Group::code).findFirst().orElse(null);
        }

        /** Every entry as one flat line for the texts, in core's order. */
        public List<DigestItem> items() {
            List<DigestItem> items = new ArrayList<>();
            for (DigestGradebook gradebook : gradebooks) {
                for (DigestEntry entry : gradebook.entries()) {
                    items.add(DigestItem.of(gradebook, entry));
                }
            }
            return List.copyOf(items);
        }
    }

    /** One gradebook with new entries. {@code gradeScale}: FIVE, TWELVE or HUNDRED. */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public record DigestGradebook(UUID gradebookId, UUID semesterId, Group group, Discipline discipline,
                                  String gradeScale, List<DigestEntry> entries) {

        public DigestGradebook {
            entries = entries == null ? List.of() : List.copyOf(entries);
        }
    }

    /**
     * A cell as the student sees it. {@code pair} only for a LESSON column, {@code title} only for an own or control
     * period column; {@code comment} and {@code label} only when visible to the student.
     */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public record DigestEntry(UUID columnId, String columnKind, LocalDate date, Integer pair, String lessonKind,
                              String title, Integer grade, Mark mark, String comment, String label,
                              Instant updatedAt) {
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record Mark(String code, String meaning, boolean absence, boolean excused) {
    }

    /**
     * One digest line derived from a {@link DigestEntry} (not a wire type). {@code kind}: {@code GRADE} (value as
     * shown in the grid: «5», «12», «зар», «5 в») or {@code ABSENCE} (value is the mark code, {@code excused} from
     * the mark); {@code lessonDate} null for a column without a date.
     */
    public record DigestItem(UUID gradebookId, String disciplineName, UUID columnId, String columnTitle,
                             LocalDate lessonDate, String kind, String value, boolean excused, Instant changedAt) {

        static DigestItem of(DigestGradebook gradebook, DigestEntry entry) {
            Discipline discipline = gradebook.discipline();
            String name = discipline == null ? null
                    : discipline.name() != null && !discipline.name().isBlank() ? discipline.name()
                    : discipline.shortName();
            Mark mark = entry.mark();
            boolean absence = mark != null && mark.absence() && entry.grade() == null;
            String value;
            if (absence) {
                value = mark.code();
            } else {
                String grade = entry.grade() == null ? null : entry.grade().toString();
                String code = mark == null ? null : mark.code();
                value = grade == null ? code : code == null ? grade : grade + " " + code;
            }
            return new DigestItem(gradebook.gradebookId(), name, entry.columnId(), entry.title(), entry.date(),
                    absence ? "ABSENCE" : "GRADE", value, absence && mark.excused(), entry.updatedAt());
        }

        public boolean absence() {
            return "ABSENCE".equals(kind);
        }
    }

    /**
     * {@code GET /api/internal/notify/substitutions/{changeId}/students}: the students the change reaches on its
     * date (the group, or only the affected subgroup; {@code subgroupNumber} 0 = whole group), with an account that
     * may get personal messages. Empty unless the change is APPLIED.
     */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public record SubstitutionStudents(UUID changeId, LocalDate date, Integer pairFrom, Integer pairTo, Group group,
                                       Integer subgroupNumber, String status, List<SubstitutionStudent> students) {

        public SubstitutionStudents {
            students = students == null ? List.of() : List.copyOf(students);
        }
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record SubstitutionStudent(UUID studentId, UUID accountId) {
    }

    /**
     * {@code GET /api/internal/notify/students/{id}/bot-summary}: what the bot's menu shows a student in his
     * private chat: today's pairs of his subgroups, the semester's summary per discipline and the absences.
     * {@code group} is null when the student has no group today, {@code semester} null outside every semester.
     */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public record StudentBotSummary(UUID studentId, UUID accountId, LocalDate date, Group group, BotToday today,
                                    Semester semester, List<BotGrade> grades, BotAbsences absences) {

        public StudentBotSummary {
            grades = grades == null ? List.of() : List.copyOf(grades);
        }

        public String groupCode() {
            return group == null ? null : group.code();
        }

        public List<BotLesson> lessons() {
            return today == null ? List.of() : today.lessons();
        }
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record Semester(UUID id, String name) {
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record BotToday(boolean studyDay, String note, List<BotLesson> lessons) {

        public BotToday {
            lessons = lessons == null ? List.of() : List.copyOf(lessons);
        }
    }

    /** {@code changed}: a published change replaced or moved the regular pair. */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public record BotLesson(int pair, LocalTime startsAt, LocalTime endsAt, String discipline, String teacher,
                            String room, int subgroup, String kind, boolean changed, boolean online) {
    }

    /** The student's summary of one gradebook; {@code average} null without grades. */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public record BotGrade(UUID gradebookId, String discipline, String gradeScale, BigDecimal average,
                           int gradedCount, BigDecimal lastControlPeriod, int twos, int notCertified) {
    }

    /** Hours missed in the semester up to today; {@code excusedHours} by the mark only (DEC-14). */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public record BotAbsences(int pairs, int hours, int excusedHours, int unexcusedHours) {
    }
}
