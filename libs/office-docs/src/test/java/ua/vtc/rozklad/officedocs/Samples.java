package ua.vtc.rozklad.officedocs;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Synthetic documents for the writer tests: generated names only, no real students. */
final class Samples {

    private static final String[] SURNAMES = {"Бондаренко", "Ткачук", "Мельничук", "Кравець", "Олійник", "Шевчук",
            "Коваль", "Гончаренко", "Лисенко", "Савчук", "Руденко", "Мороз"};
    private static final String[] NAMES = {"Олена", "Андрій", "Ірина", "Максим", "Софія", "Денис", "Юлія", "Тарас",
            "Марія", "Богдан", "Ярина", "Євген"};

    private Samples() {
    }

    /** «Surname Name» for the n-th synthetic student (deterministic). */
    static String student(int n) {
        return SURNAMES[n % SURNAMES.length] + " " + NAMES[(n * 7 + n / SURNAMES.length) % NAMES.length];
    }

    /** A rating list: grouped headers, numbers, dates, separators after rows 4 and 17, a section, a draft mark. */
    static ReportDocument ratingList(int students) {
        Table.Builder table = Table.builder()
                .column(Column.number("№", 10))
                .column(Column.text("Прізвище, ім'я", 60))
                .column(Column.decimal("Середній бал", 22, 2))
                .column(Column.decimal("Додаткові бали", 22, 1))
                .column(Column.decimal("Рейтинговий бал", 25, 3))
                .column(Column.date("Дата", 25))
                .group("Успішність", 2, 2)
                .frozenColumns(2);
        for (int i = 1; i <= students; i++) {
            RowStyle style = i <= 4 ? RowStyle.SUCCESS : RowStyle.NORMAL;
            Cell score = Cell.of(new BigDecimal("4.5").subtract(BigDecimal.valueOf(i, 2)));
            if (i == 3) {
                score = score.withComment("Перескладання 12.01.2027");
            }
            table.row(Row.styled(style, i, student(i), score, i % 5 * 0.5, 90.0 - i * 0.25,
                    LocalDate.of(2027, 1, 20)));
            if (i == 4 || i == 17) {
                table.separator();
            }
        }
        table.row(Row.section("Не допущені до рейтингу"));
        table.row(Row.styled(RowStyle.MUTED, students + 1, student(students + 1), null, null, null, null));

        Map<String, String> header = new LinkedHashMap<>();
        header.put("Група", "4КІ1");
        header.put("Семестр", "1 семестр 2026/2027 н. р.");
        return ReportDocument.builder("Рейтинговий список 4КІ1")
                .landscape()
                .draft()
                .title(Title.of("РЕЙТИНГОВИЙ СПИСОК", "студентів групи 4КІ1"))
                .keyValues(KeyValueHeader.of(header))
                .table(table.build())
                .paragraph(Paragraph.note("Примітка: бали округлено до тисячних."))
                .signatures(new Signatures(List.of(
                        new Signatures.Signatory("Заступник директора", "Н. Коваленко"),
                        new Signatures.Signatory("Куратор групи", ""))))
                .legend(LegendEntry.fill(Fill.GREEN, "У межах ліміту стипендії"))
                .legend(LegendEntry.symbol("н", "відсутність на занятті"))
                .build();
    }

    /** One big table for the streaming path. */
    static ReportDocument longList(int rows) {
        Table.Builder table = Table.builder()
                .column(Column.number("№", 10))
                .column(Column.text("Студент", 60))
                .column(Column.number("Пропуски, год", 25))
                .column(Column.date("Дата", 25));
        List<Row> list = new ArrayList<>(rows);
        for (int i = 1; i <= rows; i++) {
            list.add(Row.of(i, student(i), i % 9 * 2, LocalDate.of(2026, 9, 1).plusDays(i % 120)));
        }
        return ReportDocument.builder("Звіт про пропуски")
                .title(Title.of("ЗВІТ ПРО ПРОПУСКИ"))
                .table(table.rows(list).build())
                .build();
    }
}
