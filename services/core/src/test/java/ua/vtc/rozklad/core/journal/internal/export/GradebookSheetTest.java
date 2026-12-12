package ua.vtc.rozklad.core.journal.internal.export;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.tuple;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.core.journal.GradeScale;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.GradebookDto;
import ua.vtc.rozklad.core.journal.internal.export.GradebookSheet.Kind;
import ua.vtc.rozklad.core.journal.internal.export.GradebookSheet.LegendLine;
import ua.vtc.rozklad.core.journal.internal.export.GradebookSheet.SheetCell;
import ua.vtc.rozklad.core.journal.internal.export.GradebookSheet.SheetColumn;
import ua.vtc.rozklad.core.journal.internal.export.GradebookSheet.SheetRow;

/** How a gradebook read becomes the export's table: columns, typed cells, fills, notes, summaries and legend. */
class GradebookSheetTest {

    private final GradebookSheet sheet = ExportSamples.sheet();

    @Test
    void hiddenColumnsAreLeftOutAndTheSummariesCloseTheRow() {
        assertThat(sheet.columns()).extracting(SheetColumn::kind, SheetColumn::date, SheetColumn::label)
                .containsExactly(
                        tuple(Kind.LESSON, LocalDate.of(2026, 10, 19), "п.1"),
                        tuple(Kind.LESSON, LocalDate.of(2026, 10, 20), "п.3 пг.1"),
                        tuple(Kind.CUSTOM, LocalDate.of(2026, 10, 20), "КР1"),
                        tuple(Kind.CONTROL_PERIOD, null, "КП1"),
                        tuple(Kind.AVERAGE, null, "Середній бал"),
                        tuple(Kind.ABSENCE_HOURS, null, "Пропуски, год"));
        SheetColumn first = sheet.columns().getFirst();
        assertThat(first.note()).isEqualTo("Тема: Вступ до UML");
        assertThat(first.fill()).isEqualTo("DEEAF8");
        assertThat(first.caption()).isEqualTo("19.10 п.1");
        assertThat(sheet.columns().get(2).note()).isEqualTo("Контрольна робота 1");
        assertThat(sheet.columns().get(3).period()).isEqualTo("01.09–31.10");
        assertThat(sheet.columns().get(3).caption()).isEqualTo("КП1");
    }

    @Test
    void gradesAreNumbersMarksAreCodesAndBothAreText() {
        SheetRow first = sheet.rows().getFirst();
        assertThat(first.cells().get(0).value()).isEqualTo(10);
        assertThat(first.cells().get(0).note()).isEqualTo("Коментар: Добре відповідав");
        assertThat(first.cells().get(0).fill()).as("the column's colour").isEqualTo("DEEAF8");
        assertThat(first.cells().get(1).value()).isEqualTo("7 в");
        assertThat(first.cells().get(1).fill()).as("the label's colour").isEqualTo("FFF2CC");
        assertThat(first.cells().get(1).note()).isEqualTo("Мітка: Перездача");
        assertThat(first.cells().get(2).value()).isEqualTo(12);
        SheetRow second = sheet.rows().get(1);
        assertThat(second.cells().get(0).value()).isEqualTo("н");
        assertThat(second.cells().get(2)).isEqualTo(SheetCell.EMPTY);
    }

    @Test
    void controlPeriodsKeepTheirDecimalsAndExplainHandSetAndMissingValues() {
        SheetCell computed = sheet.rows().get(0).cells().get(3);
        assertThat(computed.value()).isEqualTo(new BigDecimal("9.7"));
        assertThat(computed.decimals()).isEqualTo(1);
        assertThat(computed.fill()).isNull();
        SheetCell tooFew = sheet.rows().get(1).cells().get(3);
        assertThat(tooFew.value()).isEqualTo("н/а");
        assertThat(tooFew.note()).isEqualTo("Замало оцінок для КП.");
        SheetCell manual = sheet.rows().get(2).cells().get(3);
        assertThat(manual.value()).isEqualTo(new BigDecimal("6"));
        assertThat(manual.decimals()).isZero();
        assertThat(manual.fill()).isEqualTo(GradebookSheet.MANUAL_FILL);
        assertThat(manual.note()).isEqualTo("Виставлено вручну: Довідка про хворобу");
    }

    @Test
    void theAverageFollowsTheJournalRulesAndAbsencesCountInHours() {
        // 10, 7 і 12 (прихований стовпець з 1 не рахується, КП теж), «н» без оцінки ігнорується
        assertThat(sheet.rows().get(0).cells().get(4).value()).isEqualTo(new BigDecimal("9.67"));
        assertThat(sheet.rows().get(0).cells().get(5)).isEqualTo(SheetCell.EMPTY);
        assertThat(sheet.rows().get(1).cells().get(4)).isEqualTo(SheetCell.EMPTY);
        assertThat(sheet.rows().get(1).cells().get(5).value()).isEqualTo(4);
        assertThat(sheet.rows().get(2).cells().get(4).value()).isEqualTo(new BigDecimal("4.00"));
    }

    @Test
    void inactiveStudentsAreMarkedWithTheirStatus() {
        assertThat(sheet.rows()).extracting(SheetRow::number, SheetRow::name, SheetRow::inactive).containsExactly(
                tuple(1, "Тестенко Олег", false),
                tuple(2, "Прикладна Марія", false),
                tuple(3, "Зразковий Ігор (відраховано)", true));
    }

    @Test
    void theHeaderFactsTopicsAndLegendDescribeWhatTheGradebookUses() {
        assertThat(sheet.title()).isEqualTo("4КІ1 · Сучасні технології проєктування");
        assertThat(sheet.name()).isEqualTo("СТП");
        assertThat(sheet.facts()).extracting(GradebookSheet.Fact::label, GradebookSheet.Fact::value).contains(
                tuple("Семестр", "I семестр 2026/2027"), tuple("Викладач", "Вигаданий О.П."),
                tuple("Шкала оцінювання", "1–12 балів"), tuple("Сформовано", "20.11.2026 10:00"));
        assertThat(sheet.topics()).extracting(GradebookSheet.TopicLine::pair, GradebookSheet.TopicLine::kind,
                GradebookSheet.TopicLine::topic).containsExactly(tuple("1", "лекція", "Вступ до UML"),
                tuple("3, пг.1", "лекція", ""));
        assertThat(sheet.legend()).extracting(LegendLine::symbol, LegendLine::meaning, LegendLine::fill).contains(
                tuple("1–12", "шкала оцінювання журналу, балів", null),
                tuple("н", "відсутність, пропуск 2 год", null),
                tuple("в", "відмінна робота", null),
                tuple("Перездача", "мітка: оцінку перескладено", "FFF2CC"),
                tuple("", "колір стовпця: Модуль 1", "DEEAF8"),
                tuple("", "КП виставлено вручну; причина — у примітці клітинки", "FFF2CC"),
                tuple("н/а", "замало оцінок, щоб обчислити КП", null));
    }

    @Test
    void aGradebookWithoutColumnsStillHasItsSummariesAndScale() {
        GradebookDto full = ExportSamples.gradebook("Фіз", "Фізика", GradeScale.FIVE);
        GradebookDto empty = new GradebookDto(full.gradebook(), full.students(), List.of(), List.of(), List.of(),
                full.marks(), full.labels(), List.of(), false, 0, 2, full.scale(), List.of(), List.of(), List.of(),
                "all");

        GradebookSheet blank = GradebookSheet.of(empty, null, ExportSamples.GENERATED);

        assertThat(blank.columns()).extracting(SheetColumn::kind).containsExactly(Kind.AVERAGE, Kind.ABSENCE_HOURS);
        assertThat(blank.rows()).allSatisfy(row -> assertThat(row.cells()).allMatch(SheetCell::isEmpty));
        assertThat(blank.facts()).extracting(GradebookSheet.Fact::label).doesNotContain("Семестр");
        assertThat(blank.legend().getFirst().symbol()).isEqualTo("1–5");
        assertThat(blank.topics()).isEmpty();
    }
}
