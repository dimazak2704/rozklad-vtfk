package ua.vtc.rozklad.core.journal.internal.export;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.core.journal.ColumnKind;
import ua.vtc.rozklad.core.journal.ColumnState;
import ua.vtc.rozklad.core.journal.GradeScale;
import ua.vtc.rozklad.core.journal.JournalFinals.Control;
import ua.vtc.rozklad.core.journal.JournalFinals.Status;
import ua.vtc.rozklad.core.journal.internal.GradebookCsv;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.GradebookColumnDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.GradebookDto;
import ua.vtc.rozklad.core.journal.internal.export.GradebookSheet.Kind;
import ua.vtc.rozklad.core.journal.internal.export.GradebookSheet.SheetCell;
import ua.vtc.rozklad.core.journal.internal.export.GradebookSheet.SheetColumn;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsDtos.FinalValueDto;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsDtos.FinalsStateDto;

/** The semester final in the exports (lane 3-1a): the statement's value, the formula in the note, the tint. */
class GradebookSheetFinalsTest {

    private static final UUID FINAL = UUID.fromString("e0000000-0000-4000-8000-0000000000c9");

    @Test
    void theFinalColumnShowsTheStatementValueWithItsFormula() {
        GradebookSheet sheet = GradebookSheet.of(withFinals(), "I семестр 2026/2027", ExportSamples.GENERATED);

        SheetColumn column = sheet.columns().get(4);
        assertThat(column.kind()).isEqualTo(Kind.FINAL);
        assertThat(column.label()).isEqualTo("Підс.");
        assertThat(column.note()).isEqualTo("Форма контролю: іспит.\nВідомість закрито.");
        assertThat(sheet.columns().get(5).kind()).as("the summaries stay last").isEqualTo(Kind.AVERAGE);

        SheetCell computed = sheet.rows().get(0).cells().get(4);
        assertThat(computed.value()).isEqualTo(10);
        assertThat(computed.note()).isEqualTo("КП1 10 ×0,5 + Іспит 9 ×0,5 = 9,5 → 10");
        assertThat(computed.fill()).isNull();

        SheetCell incomplete = sheet.rows().get(1).cells().get(4);
        assertThat(incomplete.value()).isNull();
        assertThat(incomplete.note()).isEqualTo("Ще немає: Іспит.");

        SheetCell overridden = sheet.rows().get(2).cells().get(4);
        assertThat(overridden.value()).isEqualTo("на");
        assertThat(overridden.fill()).isEqualTo(GradebookSheet.MANUAL_FILL);
        assertThat(overridden.note()).startsWith("Виставлено вручну: Не з'явився");
        assertThat(sheet.rows().get(0).cells().get(5).value()).as("the final does not count in the average")
                .isEqualTo(new BigDecimal("9.67"));
    }

    @Test
    void theCsvShowsTheStatementValue() {
        String csv = new String(GradebookCsv.render(withFinals()), StandardCharsets.UTF_8);

        assertThat(csv).contains("Підс.").contains(";10\r\n").contains(";на\r\n");
    }

    private static GradebookDto withFinals() {
        GradebookDto base = ExportSamples.gradebook();
        List<GradebookColumnDto> columns = new ArrayList<>(base.columns());
        columns.add(new GradebookColumnDto(FINAL, ColumnKind.SEMESTER_FINAL, ColumnState.ACTIVE, 0,
                base.columns().getLast().date(), null, null, null, "Підсумкова", "Підс.", 990, null, null, null,
                false, false, "FINALS_LOCKED", 0, 0, null, null));
        // Ігор: «на» поставлено вручну; рядок студента не з журналу ігнорується
        List<FinalValueDto> finals = List.of(
                value(ExportSamples.S1, "10", "10", Status.COMPUTED, "КП1 10 ×0,5 + Іспит 9 ×0,5 = 9,5 → 10", null),
                value(ExportSamples.S2, null, null, Status.INCOMPLETE, "Ще немає: Іспит.", null),
                value(ExportSamples.S3, "0", "на", Status.OVERRIDDEN, "КП1 6 ×0,5 + Іспит 6 ×0,5 = 6 → 6",
                        "Не з'явився"),
                value(UUID.randomUUID(), "1", "1", Status.COMPUTED, "—", null));
        FinalsStateDto state = new FinalsStateDto(Control.EXAM, GradeScale.TWELVE, null, FINAL, null, true,
                Instant.parse("2026-12-28T10:00:00Z"), "Вигаданий О.П.", 1, 0, 3);
        return new GradebookDto(base.gradebook(), base.students(), columns, base.entries(), base.log(), base.marks(),
                base.labels(), base.studentLabels(), base.writeNeedsReason(), base.revision(), base.hoursPerPair(),
                base.scale(), base.writeSubgroups(), base.derived(), base.controlPeriods(), base.range(), finals,
                state);
    }

    private static FinalValueDto value(UUID student, String value, String display, Status status, String text,
                                       String reason) {
        BigDecimal number = value == null ? null : new BigDecimal(value);
        return new FinalValueDto(student, FINAL, number, display, status, null, number, number, text, List.of(),
                List.of(), reason, false, null);
    }
}
