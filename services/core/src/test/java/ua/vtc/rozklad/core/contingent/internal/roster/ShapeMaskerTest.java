package ua.vtc.rozklad.core.contingent.internal.roster;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import ua.vtc.rozklad.core.contingent.RosterLayoutAdvisor.MaskedSheet;

/** What the masker lets out of core for the AI: shapes, headers and group codes, never a person's data. */
class ShapeMaskerTest {

    private final RosterWorkbookReader reader = new RosterWorkbookReader();
    private final GroupCodes codes = RosterTestGroups.codes();

    static List<String> fixtures() {
        return RosterFixtures.all().stream().map(RosterFixtures.Fixture::name).toList();
    }

    @ParameterizedTest
    @MethodSource("fixtures")
    void noNamePartRecordBookOrEmailLeavesCore(String file) {
        RosterWorkbook workbook = reader.read(RosterFixtures.read(file));

        String masked = flatten(new ShapeMasker(codes, Set.of()).mask(workbook).sheets());

        for (int seed = 1; seed <= 10; seed++) {
            for (RosterFixtures.Person person : RosterFixtures.people(seed, 12)) {
                assertThat(masked).doesNotContain(person.last(), person.first(), person.middle(),
                        person.last().toUpperCase(Locale.ROOT), person.recordBook(),
                        person.email().substring(0, person.email().indexOf('@')));
            }
        }
    }

    @Test
    void keepsHeadersGroupCodesAndShapes() {
        RosterWorkbook workbook = reader.read(RosterFixtures.read("01-clean-split.xlsx"));

        List<List<String>> rows = new ShapeMasker(codes, Set.of()).mask(workbook).sheets().getFirst().rows();

        assertThat(rows.get(0).getFirst()).isEqualTo("Список студентів групи 4КІ1");
        assertThat(rows.get(2)).containsExactly("№", "Прізвище", "Ім'я", "По батькові", "№ залікової книжки",
                "E-mail", "Форма навчання", "Підгрупа");
        assertThat(rows.get(3)).containsExactly("1", "[S1]", "[NAME]", "[NAME]", "[RECORD_BOOK]", "[EMAIL]",
                "бюджет", "1");
        assertThat(rows.get(4).get(1)).isEqualTo("[S2]");
    }

    @Test
    void masksPhonesDatesDottedTitlesAndUnknownText() {
        RosterWorkbook workbook = reader.read(RosterFixtures.read("02-pib-extra-columns.xlsx"));

        List<List<String>> rows = new ShapeMasker(codes, Set.of()).mask(workbook).sheets().getFirst().rows();

        // заголовок з датою «на 01.09.2026» — не словник, тож [TEXT]
        assertThat(rows.get(0).getFirst()).isEqualTo(ShapeMasker.TEXT);
        assertThat(rows.get(1)).contains("ПІБ", "Телефон");
        assertThat(rows.get(2)).containsExactly("1", "[S1]", ShapeMasker.DATE, ShapeMasker.PHONE,
                ShapeMasker.RECORD_BOOK, "б", "");
        assertThat(rows.get(4).get(6)).isEqualTo("староста");
    }

    @Test
    void sendsAtMostThirtyRowsAndPlainSheetNamesOnly() {
        byte[] file = RosterFixtures.xlsx(workbook -> {
            var sheet = workbook.createSheet("Вербовенко");
            RosterFixtures.put(sheet, 0, "ПІБ");
            int r = 1;
            for (RosterFixtures.Person p : RosterFixtures.people(12, 40)) {
                RosterFixtures.put(sheet, r++, p.full());
            }
            RosterFixtures.put(workbook.createSheet("Аркуш2"), 0, "ПІБ");
        });

        ShapeMasker.Masked masked = new ShapeMasker(codes, Set.of()).mask(reader.read(file));

        assertThat(masked.sheets()).extracting(MaskedSheet::name).containsExactly("[SHEET1]", "Аркуш2");
        assertThat(masked.sheets().getFirst().rows()).hasSize(ShapeMasker.MAX_ROWS);
        assertThat(masked.index("[SHEET1]")).isZero();
        assertThat(masked.index("Аркуш2")).isEqualTo(1);
        assertThat(masked.index(null)).isEqualTo(-1);
        assertThat(masked.index("Невідомий")).isEqualTo(-1);
    }

    @Test
    void aVocabularyWordThatIsARosterNameIsMaskedToo() {
        ShapeMasker masker = new ShapeMasker(codes, Set.of("староста"));

        assertThat(masker.cell("староста")).isEqualTo(ShapeMasker.TEXT);
        assertThat(new ShapeMasker(codes, Set.of()).cell("староста")).isEqualTo("староста");
    }

    @Test
    void cellShapes() {
        ShapeMasker masker = new ShapeMasker(codes, Set.of());

        assertThat(masker.cell("")).isEmpty();
        assertThat(masker.cell("12")).isEqualTo("12");
        assertThat(masker.cell("1234")).isEqualTo(ShapeMasker.RECORD_BOOK);
        assertThat(masker.cell("12345678901234")).isEqualTo(ShapeMasker.NUMBER);
        assertThat(masker.cell("ЗК-990001")).isEqualTo(ShapeMasker.RECORD_BOOK);
        assertThat(masker.cell("4 КІ 1")).isEqualTo("4 КІ 1");
        assertThat(masker.cell("І.О.")).isEqualTo(ShapeMasker.NAME);
        assertThat(masker.cell("Липодюк Олег")).isNull();
        assertThat(masker.cell("someone@example.com")).isEqualTo(ShapeMasker.EMAIL);
        assertThat(masker.cell("+380 67 000 11 22")).isEqualTo(ShapeMasker.PHONE);
        assertThat(masker.cell("01.09.2008")).isEqualTo(ShapeMasker.DATE);
        assertThat(masker.cell("П.І.Б.")).isEqualTo("ПІБ");
        assertThat(masker.cell("переведена з 3КІ2 у 2025")).isEqualTo(ShapeMasker.TEXT);
        // ім'я малими літерами не схоже на ім'я, але й не слово зі словника
        assertThat(masker.cell("липодюк олег")).isEqualTo(ShapeMasker.TEXT);
    }

    private static String flatten(List<MaskedSheet> sheets) {
        List<String> cells = new ArrayList<>();
        for (MaskedSheet sheet : sheets) {
            cells.add(sheet.name());
            sheet.rows().forEach(cells::addAll);
        }
        return String.join("|", cells);
    }
}
