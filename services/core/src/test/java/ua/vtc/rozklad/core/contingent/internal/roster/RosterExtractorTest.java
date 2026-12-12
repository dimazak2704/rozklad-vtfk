package ua.vtc.rozklad.core.contingent.internal.roster;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.core.catalog.GroupInfo;
import ua.vtc.rozklad.core.contingent.RosterLayoutAdvisor.NameOrder;

/** The layout applied to the real file: names, groups, skipped and blocking rows. */
class RosterExtractorTest {

    private final RosterWorkbookReader reader = new RosterWorkbookReader();
    private final GroupCodes codes = RosterTestGroups.codes();
    private final GroupInfo ki41 = RosterTestGroups.group(RosterTestGroups.KI41, "4КІ1");

    @Test
    void splitsOneSheetIntoGroupsByTitleRows() {
        RosterExtractor.Extraction extraction = extract("04-two-groups-one-sheet.xlsx", null);

        assertThat(extraction.sections()).extracting(RosterExtractor.Section::label).containsExactly("4КІ1", "4КІ2");
        assertThat(extraction.students()).isEqualTo(12);
        assertThat(extraction.issues()).isEmpty();
        RosterExtractor.Student first = extraction.sections().get(1).students().getFirst();
        RosterFixtures.Person person = RosterFixtures.people(5, 6).getFirst();
        assertThat(first.lastName()).isEqualTo(person.last());
        assertThat(first.middleName()).isEqualTo(person.middle());
        assertThat(first.row()).isEqualTo(12);
    }

    @Test
    void groupColumnAndFirstNameFirst() {
        RosterExtractor.Extraction extraction = extract("05-group-column-first-name-first.xlsx", null);

        assertThat(extraction.sections()).extracting(s -> s.label() + ":" + s.students().size())
                .containsExactly("4КІ1:5", "4КІ2:3");
        RosterFixtures.Person person = RosterFixtures.people(6, 8).getFirst();
        RosterExtractor.Student first = extraction.sections().getFirst().students().getFirst();
        assertThat(first.lastName()).isEqualTo(person.last());
        assertThat(first.firstName()).isEqualTo(person.first());
        assertThat(first.middleName()).isNull();
        assertThat(first.subgroup()).isEqualTo("1");
    }

    @Test
    void upperCaseSurnamesAreWrittenNormallyAndTheChosenGroupTakesUnnamedRows() {
        RosterExtractor.Extraction extraction = extract("03-no-header.xlsx", ki41);

        RosterExtractor.Section section = extraction.sections().getFirst();
        assertThat(section.group()).isEqualTo(ki41);
        assertThat(section.students().getFirst().lastName()).isEqualTo(RosterFixtures.people(3, 9).getFirst().last());
    }

    @Test
    void withoutAnyGroupTheRowsWaitInASectionWithoutGroup() {
        RosterExtractor.Extraction extraction = extract("03-no-header.xlsx", null);

        RosterExtractor.Section section = extraction.sections().getFirst();
        assertThat(section.group()).isNull();
        assertThat(section.code()).isNull();
        assertThat(section.label()).isEqualTo("—");
    }

    @Test
    void aSheetNamedAfterAGroupNamesItsRows() {
        RosterExtractor.Extraction extraction = extract("06-legacy-multi-sheet.xls", ki41);

        assertThat(extraction.sections()).singleElement()
                .satisfies(section -> assertThat(section.label()).isEqualTo("4КІ2"));
    }

    @Test
    void footerRowsAreSkippedWithoutBlocking() {
        RosterWorkbook workbook = reader.read(RosterFixtures.read("07-office-header-footer.xlsx"));
        RosterLayout layout = LayoutDetector.detect(workbook, codes).layout();
        RosterLayout toTheEnd = new RosterLayout(layout.sheet(), layout.headerRow(), layout.firstDataRow(), null,
                layout.columns(), layout.nameOrder());

        RosterExtractor.Extraction extraction = RosterExtractor.extract(workbook, toTheEnd, codes, null);

        assertThat(extraction.students()).isEqualTo(11);
        assertThat(extraction.issues()).extracting(RosterExtractor.Issue::row).containsExactly(18, 19);
        assertThat(extraction.blocked()).isFalse();
    }

    @Test
    void unknownGroupCodesAndInitialsAreReported() {
        byte[] file = RosterFixtures.xlsx(workbook -> {
            var sheet = workbook.createSheet("Аркуш1");
            RosterFixtures.put(sheet, 0, "Прізвище", "Ім'я", "Група");
            RosterFixtures.put(sheet, 1, "Липодюк", "Олег", "9ЗЗ9");
            RosterFixtures.put(sheet, 2, "Медодюк", "О.", "4КІ1");
            RosterFixtures.put(sheet, 3, "Росодюк", "Ніна", "4КІ1");
        });
        RosterWorkbook workbook = reader.read(file);
        RosterLayout layout = new RosterLayout(0, 1, 2, null, Map.of(0, ColumnRole.LAST_NAME, 1,
                ColumnRole.FIRST_NAME, 2, ColumnRole.GROUP), NameOrder.UNKNOWN);

        RosterExtractor.Extraction extraction = RosterExtractor.extract(workbook, layout, codes, null);

        assertThat(extraction.sections()).extracting(RosterExtractor.Section::label).containsExactly("9ЗЗ9", "4КІ1");
        assertThat(extraction.sections().getFirst().group()).isNull();
        assertThat(extraction.sections().get(1).students()).hasSize(1);
        assertThat(extraction.issues()).singleElement().satisfies(issue -> {
            assertThat(issue.row()).isEqualTo(3);
            assertThat(issue.blocking()).isTrue();
            assertThat(issue.message()).contains("ініціали");
        });
    }

    @Test
    void layoutProblemsAndMissingRoles() {
        RosterWorkbook workbook = reader.read(RosterFixtures.read("01-clean-split.xlsx"));

        RosterLayout twoNames = new RosterLayout(0, 3, 4, null, Map.of(1, ColumnRole.FULL_NAME, 2,
                ColumnRole.FULL_NAME), NameOrder.LAST_FIRST_MIDDLE);
        assertThat(twoNames.problems(workbook)).containsKey("columns");

        RosterLayout mixed = new RosterLayout(0, 3, 4, null, Map.of(1, ColumnRole.FULL_NAME, 2,
                ColumnRole.FIRST_NAME), NameOrder.LAST_FIRST_MIDDLE);
        assertThat(mixed.problems(workbook)).containsValue("ПІБ і окремі частини імені разом позначати не можна.");

        RosterLayout outside = new RosterLayout(0, 20, 30, 10, Map.of(40, ColumnRole.FULL_NAME),
                NameOrder.LAST_FIRST_MIDDLE);
        assertThat(outside.problems(workbook)).containsKeys("headerRow", "firstDataRow", "lastDataRow", "columns");
        assertThat(new RosterLayout(5, null, 1, null, Map.of(), NameOrder.UNKNOWN).problems(workbook))
                .containsOnlyKeys("sheet");

        assertThat(new RosterLayout(0, null, 1, null, Map.of(), NameOrder.UNKNOWN).missingRoles())
                .containsExactly(ColumnRole.FULL_NAME);
        assertThat(new RosterLayout(0, null, 1, null, Map.of(1, ColumnRole.LAST_NAME), NameOrder.UNKNOWN)
                .missingRoles()).containsExactly(ColumnRole.FIRST_NAME);
        assertThat(new RosterLayout(0, null, 1, null, Map.of(1, ColumnRole.FIRST_NAME), NameOrder.UNKNOWN)
                .missingRoles()).containsExactly(ColumnRole.LAST_NAME);
        // відсутнє ім'я — не суперечність
        assertThat(new RosterLayout(0, 3, 4, null, Map.of(0, ColumnRole.ROW_NUMBER), NameOrder.UNKNOWN)
                .problems(workbook)).isEmpty();
    }

    @Test
    void skippedRowsAreSummarisedAsRanges() {
        List<RosterImportDtos.IssueDto> issues = List.of(new RosterImportDtos.IssueDto(20, "x", false),
                new RosterImportDtos.IssueDto(22, "x", false), new RosterImportDtos.IssueDto(23, "x", false),
                new RosterImportDtos.IssueDto(24, "блок", true));

        assertThat(RosterImportService.skippedRows(issues))
                .contains("Рядки 20, 22–23 пропущено: у них немає ПІБ студента.");
        assertThat(RosterImportService.skippedRows(issues.subList(0, 1)))
                .contains("Рядок 20 пропущено: у ньому немає ПІБ студента.");
        assertThat(RosterImportService.skippedRows(List.of())).isEmpty();
    }

    private RosterExtractor.Extraction extract(String file, GroupInfo chosen) {
        RosterWorkbook workbook = reader.read(RosterFixtures.read(file));
        return RosterExtractor.extract(workbook, LayoutDetector.detect(workbook, codes).layout(), codes, chosen);
    }
}
