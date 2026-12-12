package ua.vtc.rozklad.core.journal.internal.export;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.time.LocalDate;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import org.apache.poi.ss.usermodel.CellType;
import org.apache.poi.ss.usermodel.DateUtil;
import org.apache.poi.ss.util.PaneInformation;
import org.apache.poi.xssf.usermodel.XSSFCell;
import org.apache.poi.xssf.usermodel.XSSFCellStyle;
import org.apache.poi.xssf.usermodel.XSSFSheet;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.core.journal.GradeScale;

/**
 * The workbook reopened with POI, as Excel and Google Sheets would read it: frozen header and name columns,
 * numeric grades and КП values, real dates, Cyrillic sheet names of at most 31 characters, fills and notes.
 */
class GradebookXlsxTest {

    @Test
    void aGradebookOpensWithFrozenHeaderNumbersDatesFillsAndNotes() throws IOException {
        try (XSSFWorkbook workbook = open(GradebookXlsx.render(List.of(ExportSamples.sheet()), "20.11.2026 10:00"))) {
            assertThat(workbook.getNumberOfSheets()).isEqualTo(2);
            XSSFSheet sheet = workbook.getSheet("СТП");
            assertThat(workbook.getSheetName(1)).isEqualTo("Умовні позначення");

            PaneInformation pane = sheet.getPaneInformation();
            assertThat(pane.isFreezePane()).isTrue();
            assertThat(pane.getVerticalSplitPosition()).isEqualTo((short) 2);
            assertThat(pane.getHorizontalSplitPosition()).isEqualTo((short) 3);

            assertThat(sheet.getRow(0).getCell(0).getStringCellValue())
                    .startsWith("4КІ1 · Сучасні технології проєктування · семестр I семестр 2026/2027");
            XSSFCell date = sheet.getRow(1).getCell(2);
            assertThat(date.getCellType()).isEqualTo(CellType.NUMERIC);
            assertThat(DateUtil.isCellDateFormatted(date)).isTrue();
            assertThat(date.getLocalDateTimeCellValue().toLocalDate()).isEqualTo(LocalDate.of(2026, 10, 19));
            assertThat(sheet.getRow(2).getCell(2).getStringCellValue()).isEqualTo("п.1");
            assertThat(sheet.getRow(2).getCell(2).getCellComment().getString().getString())
                    .isEqualTo("Тема: Вступ до UML");
            assertThat(sheet.getRow(1).getCell(5).getStringCellValue()).isEqualTo("КП1");
            assertThat(sheet.getRow(2).getCell(5).getStringCellValue()).isEqualTo("01.09–31.10");

            XSSFCell grade = sheet.getRow(3).getCell(2);
            assertThat(grade.getCellType()).isEqualTo(CellType.NUMERIC);
            assertThat(grade.getNumericCellValue()).isEqualTo(10.0);
            assertThat(fill(grade)).isEqualTo("DEEAF8");
            assertThat(grade.getCellComment().getString().getString()).isEqualTo("Коментар: Добре відповідав");
            assertThat(sheet.getRow(3).getCell(3).getStringCellValue()).isEqualTo("7 в");
            XSSFCell kp = sheet.getRow(3).getCell(5);
            assertThat(kp.getNumericCellValue()).isEqualTo(9.7);
            assertThat(kp.getCellStyle().getDataFormatString()).isEqualTo("0.0");
            XSSFCell manual = sheet.getRow(5).getCell(5);
            assertThat(manual.getNumericCellValue()).isEqualTo(6.0);
            assertThat(fill(manual)).isEqualTo("FFF2CC");
            assertThat(manual.getCellComment().getString().getString())
                    .isEqualTo("Виставлено вручну: Довідка про хворобу");
            XSSFCell average = sheet.getRow(3).getCell(6);
            assertThat(average.getNumericCellValue()).isEqualTo(9.67);
            assertThat(average.getCellStyle().getDataFormatString()).isEqualTo("0.00");
            assertThat(sheet.getRow(4).getCell(7).getNumericCellValue()).isEqualTo(4.0);
            assertThat(sheet.getRow(5).getCell(1).getStringCellValue()).isEqualTo("Зразковий Ігор (відраховано)");
            assertThat(sheet.getRow(5).getCell(1).getCellStyle().getFont().getItalic()).isTrue();
            assertThat(sheet.getCTWorksheet().getAutoFilter().getRef()).isEqualTo("A3:H6");

            XSSFSheet legend = workbook.getSheet("Умовні позначення");
            assertThat(legend.getRow(1).getCell(0).getStringCellValue()).isEqualTo("Позначення");
            Set<String> symbols = new HashSet<>();
            for (int r = 2; r <= legend.getLastRowNum(); r++) {
                if (legend.getRow(r) != null) {
                    symbols.add(legend.getRow(r).getCell(0).getStringCellValue());
                }
            }
            assertThat(symbols).contains("н", "в", "Перездача", "н/а", "1–12");
        }
    }

    @Test
    void aGroupHasASheetPerDisciplineWithUniqueCyrillicNamesOfAtMost31Characters() throws IOException {
        GradebookSheet first = GradebookSheet.of(ExportSamples.gradebook("Англійська мова (за професійним "
                + "спрямуванням)", "Англійська мова", GradeScale.TWELVE), null, ExportSamples.GENERATED);
        GradebookSheet second = GradebookSheet.of(ExportSamples.gradebook("Англійська мова (за професійним "
                + "спрямуванням) пг.2", "Англійська мова", GradeScale.TWELVE), null, ExportSamples.GENERATED);
        GradebookSheet odd = GradebookSheet.of(ExportSamples.gradebook("Мат/Стат: [1]?", "Математика",
                GradeScale.FIVE), null, ExportSamples.GENERATED);

        try (XSSFWorkbook workbook = open(GradebookXlsx.render(List.of(first, second, odd), "20.11.2026 10:00"))) {
            assertThat(workbook.getNumberOfSheets()).isEqualTo(4);
            assertThat(workbook.getSheetName(0)).isEqualTo("Англійська мова (за професійним");
            assertThat(workbook.getSheetName(1)).isEqualTo("Англійська мова (за професі (2)");
            assertThat(workbook.getSheetName(2)).isEqualTo("Мат Стат   1");
            for (int i = 0; i < workbook.getNumberOfSheets(); i++) {
                assertThat(workbook.getSheetName(i).length()).isLessThanOrEqualTo(31);
            }
        }
    }

    @Test
    void sheetNamesAreSafeAndUnique() {
        Set<String> taken = new HashSet<>();
        assertThat(GradebookXlsx.unique("СТП", taken)).isEqualTo("СТП");
        assertThat(GradebookXlsx.unique("стп", taken)).isEqualTo("стп (2)");
        assertThat(GradebookXlsx.unique("  '' ", taken)).isEqualTo("Аркуш");
        assertThat(GradebookXlsx.unique(null, taken)).isEqualTo("Аркуш (2)");
    }

    @Test
    void controlCharactersAreDroppedAndAnEmptyListIsRefused() {
        assertThat(GradebookXlsx.clean("а\u0001б\r\nв\tг")).isEqualTo("аб\nв\tг");
        assertThat(GradebookXlsx.clean(null)).isNull();
        assertThatThrownBy(() -> GradebookXlsx.render(List.of(), "")).isInstanceOf(IllegalArgumentException.class);
    }

    private static XSSFWorkbook open(byte[] bytes) throws IOException {
        return new XSSFWorkbook(new ByteArrayInputStream(bytes));
    }

    private static String fill(XSSFCell cell) {
        XSSFCellStyle style = cell.getCellStyle();
        return style.getFillForegroundXSSFColor().getARGBHex().substring(2);
    }
}
