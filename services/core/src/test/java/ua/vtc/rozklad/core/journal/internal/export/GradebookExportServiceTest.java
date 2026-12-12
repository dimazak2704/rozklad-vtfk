package ua.vtc.rozklad.core.journal.internal.export;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.LocalDate;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.core.calendar.SemesterInfo;

/** The pure parts of the export service: download names, the semester title and {@code If-None-Match}. */
class GradebookExportServiceTest {

    @Test
    void fileNamesAreSafeOnEverySystem() {
        assertThat(GradebookExportService.fileName("4КІ1 СТП", "xlsx")).isEqualTo("4КІ1 СТП.xlsx");
        assertThat(GradebookExportService.fileName("4КІ1  Мат/Стат: \"1\"?", "pdf")).isEqualTo("4КІ1 Мат Стат 1.pdf");
        assertThat(GradebookExportService.fileName("..", "docx")).isEqualTo("journal.docx");
        assertThat(GradebookExportService.fileName("а".repeat(200), "xlsx")).hasSize(155);
    }

    @Test
    void theSemesterTitleKeepsTheYearOnce() {
        assertThat(GradebookExportService.title(semester("I семестр 2026/2027", "2026/2027")))
                .isEqualTo("I семестр 2026/2027");
        assertThat(GradebookExportService.title(semester("I семестр", "2026/2027"))).isEqualTo("I семестр 2026/2027");
        assertThat(GradebookExportService.title(semester(" ", null))).isEqualTo("1 семестр");
    }

    @Test
    void ifNoneMatchAcceptsListsWeakTagsAndAStar() {
        assertThat(GradebookExportService.matches("\"a\", W/\"b\"", "\"b\"")).isTrue();
        assertThat(GradebookExportService.matches("*", "\"x\"")).isTrue();
        assertThat(GradebookExportService.matches("\"a\"", "\"b\"")).isFalse();
    }

    private static SemesterInfo semester(String name, String year) {
        return new SemesterInfo(UUID.randomUUID(), name, 1, year, LocalDate.of(2026, 9, 1),
                LocalDate.of(2026, 12, 31), null, null, 16, null, true);
    }
}
