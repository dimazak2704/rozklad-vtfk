package ua.vtc.rozklad.core.cabinet.internal.notify;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.contracts.LessonKind;
import ua.vtc.rozklad.core.cabinet.internal.CabinetProblems;
import ua.vtc.rozklad.core.cabinet.internal.notify.NotifyDtos.BotAbsences;
import ua.vtc.rozklad.core.cabinet.internal.notify.NotifyDtos.DigestEntry;
import ua.vtc.rozklad.core.journal.ColumnKind;
import ua.vtc.rozklad.core.journal.GradeAverages;
import ua.vtc.rozklad.core.journal.GradeScale;
import ua.vtc.rozklad.core.journal.GradebookRef;
import ua.vtc.rozklad.core.journal.LabelTarget;
import ua.vtc.rozklad.core.journal.MarkAverageMode;
import ua.vtc.rozklad.core.journal.StudentAbsence;
import ua.vtc.rozklad.core.journal.StudentGradebookEntries;
import ua.vtc.rozklad.core.shared.error.FieldValidationException;

/** The digest's cell selection, the bot's absence totals and the If-Match parsing. */
class NotifyUnitTest {

    private static final Instant SINCE = Instant.parse("2026-11-20T08:00:00Z");

    @Test
    void theDigestTakesOnlyCellsWrittenAfterSinceInGridOrder() {
        UUID first = UUID.randomUUID();
        UUID second = UUID.randomUUID();
        UUID old = UUID.randomUUID();
        UUID absent = UUID.randomUUID();
        UUID label = UUID.randomUUID();
        StudentGradebookEntries book = new StudentGradebookEntries(
                new GradebookRef(UUID.randomUUID(), UUID.randomUUID(), UUID.randomUUID(), UUID.randomUUID(), 3,
                        GradeScale.FIVE),
                List.of(column(old, 1), column(first, 2), column(second, 3)),
                List.of(new StudentGradebookEntries.Cell(second, null, absent, null, null, SINCE.plusSeconds(120)),
                        new StudentGradebookEntries.Cell(first, 5, null, "Молодець", label, SINCE.plusSeconds(60)),
                        new StudentGradebookEntries.Cell(old, 4, null, null, null, SINCE)),
                List.of(new StudentGradebookEntries.Mark(absent, "н", "Відсутність", true, false,
                        MarkAverageMode.IGNORE, null, null)),
                List.of(new StudentGradebookEntries.Label(label, LabelTarget.CELL, "Перездача", null, null)),
                List.of(), GradeAverages.summarize(List.of()), List.of());

        List<DigestEntry> entries = StudentDigestService.entries(book, SINCE);

        assertThat(entries).extracting(DigestEntry::columnId).containsExactly(first, second);
        assertThat(entries.getFirst()).satisfies(entry -> {
            assertThat(entry.grade()).isEqualTo(5);
            assertThat(entry.comment()).isEqualTo("Молодець");
            assertThat(entry.label()).isEqualTo("Перездача");
            assertThat(entry.pair()).isEqualTo(2);
        });
        assertThat(entries.get(1).mark().code()).isEqualTo("н");
        assertThat(entries.get(1).mark().absence()).isTrue();
        assertThat(StudentDigestService.entries(book, SINCE.plusSeconds(600))).isEmpty();
    }

    @Test
    void absenceTotalsSplitTheExcusedHours() {
        UUID student = UUID.randomUUID();
        UUID discipline = UUID.randomUUID();
        BotAbsences totals = BotSummaryService.absences(List.of(
                new StudentAbsence(student, LocalDate.of(2026, 11, 2), 1, discipline, 2, false),
                new StudentAbsence(student, LocalDate.of(2026, 11, 3), 2, discipline, 2, true),
                new StudentAbsence(student, LocalDate.of(2026, 11, 4), 3, discipline, 1, false)));
        assertThat(totals).isEqualTo(new BotAbsences(3, 5, 2, 3));
        assertThat(BotSummaryService.absences(List.of())).isEqualTo(new BotAbsences(0, 0, 0, 0));
    }

    @Test
    void ifMatchIsOptionalButMustHoldAVersion() {
        assertThat(CabinetProblems.optionalVersion(null)).isNull();
        assertThat(CabinetProblems.optionalVersion(" ")).isNull();
        assertThat(CabinetProblems.optionalVersion("\"3\"")).isEqualTo(3L);
        assertThat(CabinetProblems.optionalVersion("W/\"4\"")).isEqualTo(4L);
        assertThat(CabinetProblems.optionalVersion("5")).isEqualTo(5L);
        assertThatThrownBy(() -> CabinetProblems.optionalVersion("abc")).isInstanceOf(FieldValidationException.class);
    }

    private static StudentGradebookEntries.Column column(UUID id, int pair) {
        return new StudentGradebookEntries.Column(id, ColumnKind.LESSON, LocalDate.of(2026, 11, 20), pair, 0,
                LessonKind.LECTURE, null, null, pair, true, null, null);
    }
}
