package ua.vtc.rozklad.core.contingent.internal.roster;

import static org.assertj.core.api.Assertions.assertThat;
import static ua.vtc.rozklad.core.contingent.internal.roster.ColumnRole.BIRTH_DATE;
import static ua.vtc.rozklad.core.contingent.internal.roster.ColumnRole.EMAIL;
import static ua.vtc.rozklad.core.contingent.internal.roster.ColumnRole.FIRST_NAME;
import static ua.vtc.rozklad.core.contingent.internal.roster.ColumnRole.FULL_NAME;
import static ua.vtc.rozklad.core.contingent.internal.roster.ColumnRole.FUNDING;
import static ua.vtc.rozklad.core.contingent.internal.roster.ColumnRole.GROUP;
import static ua.vtc.rozklad.core.contingent.internal.roster.ColumnRole.LAST_NAME;
import static ua.vtc.rozklad.core.contingent.internal.roster.ColumnRole.MIDDLE_NAME;
import static ua.vtc.rozklad.core.contingent.internal.roster.ColumnRole.NOTE;
import static ua.vtc.rozklad.core.contingent.internal.roster.ColumnRole.PHONE;
import static ua.vtc.rozklad.core.contingent.internal.roster.ColumnRole.RECORD_BOOK;
import static ua.vtc.rozklad.core.contingent.internal.roster.ColumnRole.ROW_NUMBER;
import static ua.vtc.rozklad.core.contingent.internal.roster.ColumnRole.SUBGROUP;

import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.core.contingent.RosterLayoutAdvisor.NameOrder;

/** The rules path on the eight synthetic messy lists: layout, confidence and the groups found. */
class LayoutDetectorTest {

    private final RosterWorkbookReader reader = new RosterWorkbookReader();
    private final GroupCodes codes = RosterTestGroups.codes();

    @Test
    void cleanSplitListWithATitleAboveTheHeader() {
        LayoutDetector.Detection detection = detect("01-clean-split.xlsx");

        assertLayout(detection, 0, 3, 4, 15, NameOrder.UNKNOWN, Map.of(0, ROW_NUMBER, 1, LAST_NAME, 2, FIRST_NAME,
                3, MIDDLE_NAME, 4, RECORD_BOOK, 5, EMAIL, 6, FUNDING, 7, SUBGROUP));
        assertThat(detection.confident()).isTrue();
        assertThat(detection.columns()).containsEntry(1, LayoutDetector.HEADER_SURE);
    }

    @Test
    void dottedPibWithPhoneDateAndNote() {
        LayoutDetector.Detection detection = detect("02-pib-extra-columns.xlsx");

        assertLayout(detection, 0, 2, 3, 12, NameOrder.LAST_FIRST_MIDDLE, Map.of(0, ROW_NUMBER, 1, FULL_NAME,
                2, BIRTH_DATE, 3, PHONE, 4, RECORD_BOOK, 5, FUNDING, 6, NOTE));
        assertThat(detection.confident()).isTrue();
    }

    @Test
    void noHeaderFallsBackOnValuesWithLowerConfidence() {
        LayoutDetector.Detection detection = detect("03-no-header.xlsx");

        assertLayout(detection, 0, null, 1, 9, NameOrder.LAST_FIRST_MIDDLE, Map.of(0, ROW_NUMBER, 1, FULL_NAME,
                2, RECORD_BOOK, 3, EMAIL));
        assertThat(detection.confidence()).isEqualTo(0.8);
        assertThat(detection.columns()).containsEntry(1, LayoutDetector.VALUES);
    }

    @Test
    void twoGroupsOnOneSheetKeepOneLayout() {
        LayoutDetector.Detection detection = detect("04-two-groups-one-sheet.xlsx");

        assertLayout(detection, 0, 2, 3, 17, NameOrder.LAST_FIRST_MIDDLE, Map.of(0, ROW_NUMBER, 1, FULL_NAME,
                2, RECORD_BOOK, 3, EMAIL));
        assertThat(detection.confidence()).isEqualTo(1.0);
    }

    @Test
    void firstNameFirstFromTheHeaderAndAGroupColumn() {
        LayoutDetector.Detection detection = detect("05-group-column-first-name-first.xlsx");

        assertLayout(detection, 0, 1, 2, 9, NameOrder.FIRST_LAST, Map.of(0, FULL_NAME, 1, GROUP, 2, SUBGROUP,
                3, EMAIL));
    }

    @Test
    void legacyWorkbookPicksTheListSheet() {
        LayoutDetector.Detection detection = detect("06-legacy-multi-sheet.xls");

        assertLayout(detection, 1, 1, 2, 8, NameOrder.UNKNOWN, Map.of(0, ROW_NUMBER, 1, LAST_NAME, 2, FIRST_NAME,
                3, MIDDLE_NAME, 4, RECORD_BOOK));
    }

    @Test
    void officeHeaderAndFooterAreOutsideTheList() {
        LayoutDetector.Detection detection = detect("07-office-header-footer.xlsx");

        assertLayout(detection, 0, 5, 6, 16, NameOrder.LAST_FIRST_MIDDLE, Map.of(0, EMAIL, 2, FULL_NAME,
                3, FUNDING, 5, RECORD_BOOK));
        // порожні стовпці між даними: певно нічого
        assertThat(detection.columns()).containsEntry(1, 1.0).containsEntry(4, 1.0);
    }

    @Test
    void windows1251Csv() {
        LayoutDetector.Detection detection = detect("08-cp1251-semicolon.csv");

        assertLayout(detection, 0, 1, 2, 9, NameOrder.LAST_FIRST_MIDDLE, Map.of(0, FULL_NAME, 1, GROUP,
                2, RECORD_BOOK, 3, SUBGROUP));
    }

    @Test
    void firstNameAndPatronymicInOneColumnIsNotGuessed() {
        LayoutDetector.Detection detection = LayoutDetector.detect(reader.read(RosterFixtures.e2eMessy()), codes);

        assertThat(detection.layout().columns()).containsEntry(1, LAST_NAME).containsEntry(2, MIDDLE_NAME);
        assertThat(detection.layout().missingRoles()).containsExactly(FIRST_NAME);
        assertThat(detection.confidence()).isZero();
        assertThat(detection.confident()).isFalse();
    }

    @Test
    void anotherSheetThatLooksLikeAListGivesAWarning() {
        byte[] file = RosterFixtures.xlsx(workbook -> {
            for (String name : List.of("Основний", "Копія")) {
                var sheet = workbook.createSheet(name);
                RosterFixtures.put(sheet, 0, "ПІБ", "Підгрупа");
                int r = 1;
                for (RosterFixtures.Person p : RosterFixtures.people(name.length(), 4)) {
                    RosterFixtures.put(sheet, r++, p.full(), p.subgroup());
                }
            }
        });

        LayoutDetector.Detection detection = LayoutDetector.detect(reader.read(file), codes);

        assertThat(detection.layout().sheet()).isZero();
        assertThat(detection.warnings()).singleElement().asString().contains("«Копія»");
    }

    @Test
    void oneStudentHalvesTheConfidence() {
        byte[] file = RosterFixtures.xlsx(workbook -> {
            var sheet = workbook.createSheet("Аркуш1");
            RosterFixtures.put(sheet, 0, "ПІБ");
            RosterFixtures.put(sheet, 1, RosterFixtures.people(11, 1).getFirst().full());
        });

        LayoutDetector.Detection detection = LayoutDetector.detect(reader.read(file), codes);

        assertThat(detection.confidence()).isEqualTo(0.5);
        assertThat(detection.confident()).isFalse();
    }

    private LayoutDetector.Detection detect(String file) {
        return LayoutDetector.detect(reader.read(RosterFixtures.read(file)), codes);
    }

    private static void assertLayout(LayoutDetector.Detection detection, int sheet, Integer header, int first,
                                     Integer last, NameOrder order, Map<Integer, ColumnRole> columns) {
        RosterLayout layout = detection.layout();
        assertThat(layout.sheet()).as("sheet").isEqualTo(sheet);
        assertThat(layout.headerRow()).as("header row").isEqualTo(header);
        assertThat(layout.firstDataRow()).as("first data row").isEqualTo(first);
        assertThat(layout.lastDataRow()).as("last data row").isEqualTo(last);
        assertThat(layout.nameOrder()).as("name order").isEqualTo(order);
        assertThat(layout.columns()).as("columns").containsExactlyInAnyOrderEntriesOf(columns);
        assertThat(layout.missingRoles()).isEmpty();
    }
}
