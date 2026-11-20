package ua.vtc.rozklad.core.contingent.internal;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.core.contingent.Funding;
import ua.vtc.rozklad.core.contingent.internal.StudentTsv.Row;
import ua.vtc.rozklad.core.contingent.internal.StudentTsv.RowError;

/** Generated names only: real student lists never go into the repository. */
class StudentTsvTest {

    @Test
    void positionalColumnsWithEverything() {
        List<Row> rows = StudentTsv.parse("Тестенко Марія Іванівна\tКІ-0101\tmaria@example.com\tбюджет\t1\n"
                + "Прикладний Олег\t\t\tконтракт\t2\r\n");

        assertThat(rows).hasSize(2);
        Row first = rows.getFirst();
        assertThat(first.line()).isEqualTo(1);
        assertThat(first.lastName()).isEqualTo("Тестенко");
        assertThat(first.firstName()).isEqualTo("Марія");
        assertThat(first.middleName()).isEqualTo("Іванівна");
        assertThat(first.recordBookNo()).isEqualTo("КІ-0101");
        assertThat(first.email()).isEqualTo("maria@example.com");
        assertThat(first.funding()).isEqualTo(Funding.REGIONAL_ORDER);
        assertThat(first.subgroup()).isEqualTo(1);
        assertThat(first.valid()).isTrue();
        Row second = rows.get(1);
        assertThat(second.middleName()).isNull();
        assertThat(second.recordBookNo()).isNull();
        assertThat(second.email()).isNull();
        assertThat(second.funding()).isEqualTo(Funding.CONTRACT);
        assertThat(second.subgroup()).isEqualTo(2);
    }

    @Test
    void onlyNamesAndBlankLines() {
        List<Row> rows = StudentTsv.parse("\nТестенко Марія\n\n  Прикладний   Олег  Петрович \n\t\t\n");

        assertThat(rows).extracting(Row::line).containsExactly(2, 4);
        assertThat(rows.get(1).lastName()).isEqualTo("Прикладний");
        assertThat(rows.get(1).middleName()).isEqualTo("Петрович");
        assertThat(rows).allMatch(Row::valid);
    }

    @Test
    void headerMapsColumnsInAnyOrder() {
        List<Row> rows = StudentTsv.parse("""
                №\tПідгрупа\tПІБ\tE-mail\tФінансування\t№ залікової книжки
                1\t2\tТестенко Марія\tm@example.com\tК\t0101
                2.\t1\tПрикладний Олег\t\tБюджет\t
                """);

        assertThat(rows).hasSize(2);
        assertThat(rows.getFirst().line()).isEqualTo(2);
        assertThat(rows.getFirst().subgroup()).isEqualTo(2);
        assertThat(rows.getFirst().email()).isEqualTo("m@example.com");
        assertThat(rows.getFirst().funding()).isEqualTo(Funding.CONTRACT);
        assertThat(rows.getFirst().recordBookNo()).isEqualTo("0101");
        assertThat(rows.get(1).lastName()).isEqualTo("Прикладний");
        assertThat(rows.get(1).funding()).isEqualTo(Funding.REGIONAL_ORDER);
    }

    @Test
    void anEmailInTheSecondColumnMeansNoRecordBookColumn() {
        List<Row> rows = StudentTsv.parse("Тестенко Марія\tm@example.com\tінше\t1\nПрикладний Олег\t\tконтракт");

        assertThat(rows.getFirst().email()).isEqualTo("m@example.com");
        assertThat(rows.getFirst().funding()).isEqualTo(Funding.OTHER);
        assertThat(rows.getFirst().subgroup()).isEqualTo(1);
        assertThat(rows.get(1).funding()).isEqualTo(Funding.CONTRACT);
    }

    @Test
    void quotedCellsFromSheetsAreUnwrapped() {
        List<Row> rows = StudentTsv.parse("\"Тестенко Марія\"\t\"0101\"");

        assertThat(rows.getFirst().lastName()).isEqualTo("Тестенко");
        assertThat(rows.getFirst().recordBookNo()).isEqualTo("0101");
    }

    @Test
    void rowErrorsAreUkrainianAndKeyedByColumn() {
        List<Row> rows = StudentTsv.parse("""
                Тестенко\t\tне-пошта\tстипендія\t12
                0101\tТестенко Марія
                """);

        assertThat(rows.getFirst().errors()).extracting(RowError::column)
                .containsExactly(StudentTsv.NAME, StudentTsv.EMAIL, StudentTsv.FUNDING, StudentTsv.SUBGROUP);
        assertThat(rows.getFirst().errors().getFirst().message()).isEqualTo("Вкажіть прізвище та ім'я: «Тестенко».");
        assertThat(rows.getFirst().errors().get(2).message())
                .isEqualTo("Невідоме фінансування «стипендія»: вкажіть «бюджет», «контракт» або «інше».");
        assertThat(rows.get(1).errors()).extracting(RowError::column).containsExactly(StudentTsv.NAME);
        assertThat(rows.get(1).errors().getFirst().message()).contains("порядок стовпців");
    }

    @Test
    void duplicatesInsideThePasteAreFlaggedOnTheLaterRow() {
        List<Row> rows = StudentTsv.parse("""
                Тестенко Марія\t0101\ta@example.com
                Прикладний Олег\t0101\tA@example.com
                Зразкова Ніна
                зразкова  ніна
                """);

        assertThat(rows.getFirst().valid()).isTrue();
        assertThat(rows.get(1).errors()).extracting(RowError::message).containsExactly(
                "Номер залікової книжки вже є в рядку 1.", "Цей e-mail уже є в рядку 1.");
        assertThat(rows.get(2).valid()).isTrue();
        assertThat(rows.get(3).errors()).extracting(RowError::column).containsExactly(StudentTsv.NAME);
    }

    @Test
    void fundingWords() {
        assertThat(StudentTsv.funding("Бюджет")).contains(Funding.REGIONAL_ORDER);
        assertThat(StudentTsv.funding("регіональне  замовлення")).contains(Funding.REGIONAL_ORDER);
        assertThat(StudentTsv.funding("к.")).contains(Funding.CONTRACT);
        assertThat(StudentTsv.funding("CONTRACT")).contains(Funding.CONTRACT);
        assertThat(StudentTsv.funding("пільга")).isEmpty();
    }

    @Test
    void emptyPasteHasNoRows() {
        assertThat(StudentTsv.parse(" \n\t\n")).isEmpty();
    }
}
