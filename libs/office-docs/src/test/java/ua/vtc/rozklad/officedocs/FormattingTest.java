package ua.vtc.rozklad.officedocs;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import org.junit.jupiter.api.Test;

class FormattingTest {

    @Test
    void numbersUseADecimalCommaAndRoundHalfUpToTheColumnScale() {
        assertThat(CellText.of(new BigDecimal("4.5"), null)).isEqualTo("4,5");
        assertThat(CellText.of(new BigDecimal("4.50"), null)).isEqualTo("4,5");
        assertThat(CellText.of(new BigDecimal("1E+1"), null)).isEqualTo("10");
        assertThat(CellText.of(new BigDecimal("4.125"), 2)).isEqualTo("4,13");
        assertThat(CellText.of(new BigDecimal("4"), 1)).isEqualTo("4,0");
        assertThat(CellText.of(new BigDecimal("-0.5"), 0)).isEqualTo("-1");
    }

    @Test
    void datesBooleansAndEmptyValuesPrintTheUkrainianWay() {
        assertThat(CellText.of(LocalDate.of(2027, 1, 5), null)).isEqualTo("05.01.2027");
        assertThat(CellText.of(LocalDateTime.of(2027, 1, 5, 8, 30), null)).isEqualTo("05.01.2027 08:30");
        assertThat(CellText.of(true, null)).isEqualTo("так");
        assertThat(CellText.of(false, null)).isEqualTo("ні");
        assertThat(CellText.of(null, 2)).isEmpty();
        assertThat(CellText.of("н", 2)).isEqualTo("н");
    }

    @Test
    void sheetNamesAreSafeShortAndUnique() {
        SheetNames names = new SheetNames();
        assertThat(names.unique("Математика")).isEqualTo("Математика");
        assertThat(names.unique("математика")).isEqualTo("математика (2)");
        assertThat(names.unique("Математика")).isEqualTo("Математика (3)");
        assertThat(names.unique("Вища математика: ч.1/2 [лекції]?")).isEqualTo("Вища математика  ч.1 2  лекції");
        assertThat(names.unique("'Цитата'")).isEqualTo("Цитата");
        assertThat(names.unique("''")).isEqualTo(SheetNames.FALLBACK);

        String longName = "Основи програмування та алгоритмічні мови";
        String first = names.unique(longName);
        String second = names.unique(longName);
        assertThat(first).hasSize(31).isEqualTo(longName.substring(0, 31).strip());
        assertThat(second).hasSizeLessThanOrEqualTo(31).endsWith(" (2)");
        assertThat(SheetNames.safe(null)).isEqualTo(SheetNames.FALLBACK);
        assertThat(SheetNames.safe(" ")).isEqualTo(SheetNames.FALLBACK);
    }

    @Test
    void excelFormatsFollowTheValueTypeAndColumnDecimals() {
        assertThat(XlsxReportWriter.numberFormat(new BigDecimal("4.5"), 2)).isEqualTo("0.00");
        assertThat(XlsxReportWriter.numberFormat(new BigDecimal("4"), 0)).isEqualTo("0");
        assertThat(XlsxReportWriter.numberFormat(new BigDecimal("4.5"), null)).isNull();
        assertThat(XlsxReportWriter.numberFormat(LocalDate.of(2027, 1, 5), 2)).isEqualTo(XlsxReportWriter.DATE_FORMAT);
        assertThat(XlsxReportWriter.numberFormat(LocalDateTime.of(2027, 1, 5, 8, 0), null))
                .isEqualTo(XlsxReportWriter.DATE_TIME_FORMAT);
        assertThat(XlsxReportWriter.numberFormat("текст", 2)).isNull();
        assertThat(XlsxReportWriter.numberFormat(null, 2)).isNull();
    }

    @Test
    void keyValueLabelsSpanEnoughColumnsAndLeaveOneForTheValue() {
        assertThat(XlsxReportWriter.labelColumns(new double[] {10, 60, 20}, 5, 12)).isEqualTo(2);
        assertThat(XlsxReportWriter.labelColumns(new double[] {40, 60}, 5, 12)).isEqualTo(1);
        assertThat(XlsxReportWriter.labelColumns(new double[] {5, 5, 5}, 40, 12)).isEqualTo(2);
        assertThat(XlsxReportWriter.labelColumns(new double[] {5, 5}, 40, 12)).isEqualTo(1);
    }

    @Test
    void wrappedLineEstimateGrowsWithTextAndBreaks() {
        assertThat(XlsxReportWriter.estimatedLines("", 50, 12)).isEqualTo(1);
        assertThat(XlsxReportWriter.estimatedLines("коротко", 50, 12)).isEqualTo(1);
        assertThat(XlsxReportWriter.estimatedLines("а".repeat(60), 50, 12)).isEqualTo(3);
        assertThat(XlsxReportWriter.estimatedLines("а\nб\nв", 50, 12)).isEqualTo(3);
        assertThat(XlsxReportWriter.estimatedLines("а".repeat(10_000), 10, 12)).isEqualTo(15);
    }
}
