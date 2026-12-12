package ua.vtc.rozklad.notification.core;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

/**
 * What core's {@code /api/internal/notify/**} tells notification about one student (diploma lanes 2-3b → 2-4a).
 * Core builds these from {@code StudentJournalQueries}, so the journal's visibility rules (hidden columns, hidden
 * comments) already hold. Unknown fields are ignored (additive contract); fixtures are in
 * {@code testdata/contracts/notify/}.
 */
public final class StudentNotifyDtos {

    private StudentNotifyDtos() {
    }

    /**
     * {@code GET /api/internal/notify/students/{id}/digest?since=}: the student's grades and absences whose
     * current value changed at or after {@code since}. A deleted value is not listed; a corrected one is listed
     * with its current value. {@code accountId} is null when the student has no sign-in account (nobody to tell).
     */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public record StudentDigest(UUID studentId, UUID accountId, String groupCode, List<DigestItem> items) {

        public StudentDigest {
            items = items == null ? List.of() : List.copyOf(items);
        }
    }

    /**
     * One cell. {@code kind}: {@code GRADE} (value as shown in the grid, «5», «12», «зар.») or {@code ABSENCE}
     * (value «н» or «нп» for an excused one); {@code lessonDate} null for a column without a date.
     */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public record DigestItem(UUID gradebookId, String disciplineName, UUID columnId, String columnTitle,
                             LocalDate lessonDate, String kind, String value, Instant changedAt) {

        public boolean absence() {
            return "ABSENCE".equals(kind);
        }
    }

    /**
     * {@code GET /api/internal/notify/substitutions/{changeId}/students}: the students the change reaches on its
     * date (the group, or only the affected subgroup), with an account that may get personal messages.
     */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public record SubstitutionStudents(UUID changeId, LocalDate date, List<SubstitutionStudent> students) {

        public SubstitutionStudents {
            students = students == null ? List.of() : List.copyOf(students);
        }
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record SubstitutionStudent(UUID studentId, UUID accountId) {
    }

    /**
     * {@code GET /api/internal/notify/students/{id}/bot-summary}: what the bot's menu shows a student in his
     * private chat: today's pairs of his subgroup, the latest grades per discipline and the semester's absences.
     */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public record StudentBotSummary(UUID studentId, String groupCode, LocalDate date, List<SummaryLesson> lessons,
                                    List<SummaryDiscipline> grades, SummaryAbsences absences) {

        public StudentBotSummary {
            lessons = lessons == null ? List.of() : List.copyOf(lessons);
            grades = grades == null ? List.of() : List.copyOf(grades);
        }
    }

    /** {@code changed}: a published substitution replaced the regular pair. */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public record SummaryLesson(int pair, String time, String discipline, String room, boolean changed) {
    }

    /** {@code average} formatted by core («4,5»), null without grades; {@code latest} newest first. */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public record SummaryDiscipline(String disciplineName, String average, List<String> latest) {

        public SummaryDiscipline {
            latest = latest == null ? List.of() : List.copyOf(latest);
        }
    }

    /** Missed academic hours this semester, and how many of them are without an excuse. */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public record SummaryAbsences(int hours, int unexcusedHours) {
    }
}
