package ua.vtc.rozklad.core.journal.internal;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import ua.vtc.rozklad.core.journal.GradeScale;
import ua.vtc.rozklad.core.journal.GradeScaleSource;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.core.catalog.DisciplineRef;
import ua.vtc.rozklad.core.catalog.GroupRef;
import ua.vtc.rozklad.core.contingent.StudentRef;
import ua.vtc.rozklad.core.contingent.StudentStatus;
import ua.vtc.rozklad.core.journal.ColumnKind;
import ua.vtc.rozklad.core.journal.ColumnState;
import ua.vtc.rozklad.core.journal.ControlPeriodStatus;
import ua.vtc.rozklad.core.journal.DictionaryScope;
import ua.vtc.rozklad.core.journal.GradebookRole;
import ua.vtc.rozklad.core.journal.MarkAverageMode;
import ua.vtc.rozklad.core.journal.internal.DictionaryDtos.MarkDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.DerivedValueDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.GradebookColumnDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.GradebookDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.GradebookEntryDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.GradebookStudentDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.GradebookSummaryDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.StudentNameDto;

/** CSV for Excel and Sheets: BOM, «;», CRLF, Ukrainian headers, «5 в» cells, quoting and no formula injection. */
class GradebookCsvTest {

    private static final UUID MARK = UUID.randomUUID();

    @Test
    void rendersHeadersRowsAndCells() {
        GradebookColumnDto pair = column(ColumnKind.LESSON, LocalDate.of(2026, 11, 19), 3, 1, null, null);
        GradebookColumnDto module = column(ColumnKind.MODULE, LocalDate.of(2026, 11, 27), null, 0, "Модуль 1", "М1");
        GradebookColumnDto lab = column(ColumnKind.LAB, LocalDate.of(2026, 11, 27), null, 0, "Лаб; 1", null);
        UUID first = UUID.randomUUID();
        UUID second = UUID.randomUUID();
        GradebookDto gradebook = gradebook(List.of(pair, module, lab),
                List.of(student(first, 1, "Тестенко", "Олег", "Ігорович"), student(second, 2, "=Шкідлива", "Ніна",
                        null)),
                List.of(entry(pair.id(), first, 5, MARK), entry(module.id(), first, 11, null),
                        entry(pair.id(), second, null, MARK)));

        byte[] csv = GradebookCsv.render(gradebook);

        assertThat(csv).startsWith((byte) 0xEF, (byte) 0xBB, (byte) 0xBF);
        assertThat(new String(csv, 3, csv.length - 3, StandardCharsets.UTF_8)).isEqualTo(
                "№;Студент;19.11 п.3 пг.1;М1;\"Лаб; 1\"\r\n"
                        + "1;Тестенко Олег Ігорович;5 в;11;\r\n"
                        + "2;\"'=Шкідлива Ніна\";в;;\r\n");
        assertThat(GradebookCsv.fileName(gradebook)).isEqualTo("4КІ1 СТП_1.csv");
    }

    @Test
    void aControlPeriodCellShowsItsValueAsTheGridDoes() {
        UUID column = UUID.randomUUID();
        UUID student = UUID.randomUUID();

        assertThat(GradebookCsv.controlPeriod(null)).isEmpty();
        assertThat(GradebookCsv.controlPeriod(new DerivedValueDto(column, student, new BigDecimal("4.3"),
                ControlPeriodStatus.COMPUTED, false, null))).isEqualTo("4,3");
        assertThat(GradebookCsv.controlPeriod(new DerivedValueDto(column, student, new BigDecimal("3"),
                ControlPeriodStatus.OVERRIDDEN, true, "Перескладання"))).isEqualTo("3");
        assertThat(GradebookCsv.controlPeriod(new DerivedValueDto(column, student, null,
                ControlPeriodStatus.TOO_FEW_GRADES, false, null))).isEqualTo("н/а");
    }

    @Test
    void quotesOnlyWhatNeedsIt() {
        assertThat(GradebookCsv.quote("просто")).isEqualTo("просто");
        assertThat(GradebookCsv.quote("з \"лапками\"")).isEqualTo("\"з \"\"лапками\"\"\"");
        assertThat(GradebookCsv.quote("+380")).isEqualTo("\"'+380\"");
        assertThat(GradebookCsv.quote("")).isEmpty();
    }

    private static GradebookDto gradebook(List<GradebookColumnDto> columns, List<GradebookStudentDto> students,
                                          List<GradebookEntryDto> entries) {
        GradebookSummaryDto summary = new GradebookSummaryDto(UUID.randomUUID(), UUID.randomUUID(),
                new GroupRef(UUID.randomUUID(), "4КІ1", 4),
                new DisciplineRef(UUID.randomUUID(), "СТП/1", "Сучасні технології проєктування", null), List.of(),
                GradebookRole.OWNER, false, List.of(), students.size(), columns.size(), 0, null, 3,
                GradeScale.FIVE);
        MarkDto late = new MarkDto(MARK, DictionaryScope.COLLEGE, "в", "Запізнився", false, null,
                MarkAverageMode.IGNORE, null, "change", true, true, 20, 0, false);
        return new GradebookDto(summary, students, columns, entries, List.of(), List.of(late), List.of(), List.of(),
                false, 3, 2, new GradebookDtos.GradeScaleDto(GradeScale.FIVE, 1, 5, GradeScaleSource.COLLEGE, false, true, 0), List.of(),
                List.of(), List.of(), "all");
    }

    private static GradebookColumnDto column(ColumnKind kind, LocalDate date, Integer pair, int subgroup,
                                             String title, String shortTitle) {
        return new GradebookColumnDto(UUID.randomUUID(), kind, ColumnState.ACTIVE, subgroup, date, pair, null, null,
                title, shortTitle, pair == null ? 101 : pair, null, null, null, true, true, null, 0, 0, null, null);
    }

    private static GradebookStudentDto student(UUID id, int position, String last, String first, String middle) {
        return new GradebookStudentDto(StudentNameDto.of(new StudentRef(id, last, first, middle)), position,
                LocalDate.of(2026, 9, 1), null, List.of(), StudentStatus.STUDYING, List.of());
    }

    private static GradebookEntryDto entry(UUID column, UUID student, Integer grade, UUID mark) {
        return new GradebookEntryDto(UUID.randomUUID(), column, student, grade, mark, null, null, null, 0,
                Instant.parse("2026-11-20T08:00:00Z"), "Кренцін М.Д.", false);
    }
}
