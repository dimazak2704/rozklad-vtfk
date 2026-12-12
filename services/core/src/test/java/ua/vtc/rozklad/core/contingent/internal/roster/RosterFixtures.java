package ua.vtc.rozklad.core.contingent.internal.roster;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.Charset;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.function.Supplier;
import org.apache.poi.hssf.usermodel.HSSFWorkbook;
import org.apache.poi.ss.usermodel.Cell;
import org.apache.poi.ss.usermodel.CellStyle;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.ss.usermodel.SheetVisibility;
import org.apache.poi.ss.usermodel.Workbook;
import org.apache.poi.ss.util.CellRangeAddress;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;

/**
 * The synthetic messy group lists of S-10 ({@code testdata/rosters/*}, {@code web/e2e/fixtures/roster-messy.xlsx}).
 * Every name is generated from invented surname stems: no real list was used. Groups {@code 4КІ1} and {@code 4КІ2}
 * as in the other contingent tests. Regenerate the committed files with {@link RosterFixturesWriterTest}.
 */
final class RosterFixtures {

    static final Path DIR = Path.of("../../testdata/rosters");
    static final Path E2E = Path.of("../../web/e2e/fixtures/roster-messy.xlsx");

    private static final String[] STEMS = {"Вербо", "Ясно", "Лісо", "Зоре", "Тихо", "Срібно", "Яворо", "Медо",
            "Вітро", "Колосо", "Росо", "Житно", "Хмаро", "Дубо", "Липо", "Гроно", "Ворно", "Сніго", "Квіто", "Бджоло"};
    private static final String[] MALE_ENDINGS = {"венко", "цький", "вич", "дюк", "ланчук"};
    private static final String[] FEMALE_ENDINGS = {"венко", "цька", "вич", "дюк", "ланчук"};
    private static final String[] MALE = {"Іван", "Олег", "Тарас", "Богдан", "Максим", "Назар", "Андрій", "Остап"};
    private static final String[] FEMALE = {"Марія", "Олена", "Ірина", "Софія", "Дарина", "Оксана", "Ніна", "Леся"};
    private static final String[] FATHERS = {"Петр", "Василь", "Степан", "Роман", "Юрі", "Михайл", "Григорі",
            "Олександр"};

    private RosterFixtures() {
    }

    /** One generated student. */
    record Person(String last, String first, String middle, String recordBook, String email, String funding,
                  int subgroup) {

        String full() {
            return last + " " + first + " " + middle;
        }
    }

    /** {@code count} generated students; {@code seed} keeps two lists apart. */
    static List<Person> people(int seed, int count) {
        List<Person> people = new ArrayList<>();
        for (int i = 0; i < count; i++) {
            int n = seed * 37 + i * 7;
            boolean female = (i + seed) % 2 == 1;
            String stem = STEMS[(n + i) % STEMS.length];
            String last = stem + (female ? FEMALE_ENDINGS : MALE_ENDINGS)[(n / 3) % MALE_ENDINGS.length];
            String first = (female ? FEMALE : MALE)[(n / 2) % MALE.length];
            String father = FATHERS[(n / 5) % FATHERS.length];
            String middle = father + (female ? patronymicFemale(father) : patronymicMale(father));
            String book = "%02d%04d".formatted(20 + seed, 100 + i);
            String email = "s%d.%02d@demo.rozklad.local".formatted(seed, i + 1);
            people.add(new Person(last, first, middle, book, email, i % 4 == 3 ? "контракт" : "бюджет",
                    i % 2 + 1));
        }
        return people;
    }

    private static String patronymicMale(String father) {
        return father.endsWith("і") ? "йович" : "ович";
    }

    private static String patronymicFemale(String father) {
        return father.endsWith("і") ? "ївна" : "івна";
    }

    /** The fixture files: name → bytes. */
    static List<Fixture> all() {
        return List.of(
                new Fixture("01-clean-split.xlsx", RosterFixtures::cleanSplit),
                new Fixture("02-pib-extra-columns.xlsx", RosterFixtures::pibExtraColumns),
                new Fixture("03-no-header.xlsx", RosterFixtures::noHeader),
                new Fixture("04-two-groups-one-sheet.xlsx", RosterFixtures::twoGroupsOneSheet),
                new Fixture("05-group-column-first-name-first.xlsx", RosterFixtures::groupColumn),
                new Fixture("06-legacy-multi-sheet.xls", RosterFixtures::legacyMultiSheet),
                new Fixture("07-office-header-footer.xlsx", RosterFixtures::officeHeaderFooter),
                new Fixture("08-cp1251-semicolon.csv", RosterFixtures::cp1251Csv));
    }

    record Fixture(String name, Supplier<byte[]> bytes) {
    }

    // 1: заголовок-шапка, окремі стовпці ПІБ, усе за правилами
    static byte[] cleanSplit() {
        return xlsx(workbook -> {
            Sheet sheet = workbook.createSheet("Аркуш1");
            put(sheet, 0, "Список студентів групи 4КІ1");
            put(sheet, 2, "№", "Прізвище", "Ім'я", "По батькові", "№ залікової книжки", "E-mail", "Форма навчання",
                    "Підгрупа");
            int r = 3;
            for (Person p : people(1, 12)) {
                put(sheet, r, r - 2, p.last(), p.first(), p.middle(), p.recordBook(), p.email(), p.funding(),
                        p.subgroup());
                r++;
            }
        });
    }

    // 2: «П.І.Б.» одним стовпцем, телефон, дата народження, примітка, об'єднана клітинка заголовка
    static byte[] pibExtraColumns() {
        return xlsx(workbook -> {
            Sheet sheet = workbook.createSheet("4КІ1");
            put(sheet, 0, "Група 4КІ1 — контингент на 01.09.2026");
            sheet.addMergedRegion(new CellRangeAddress(0, 0, 0, 6));
            put(sheet, 1, "№ п/п", "П.І.Б.", "Дата народження", "Телефон", "Залікова книжка", "Бюджет/контракт",
                    "Примітка");
            CellStyle date = workbook.createCellStyle();
            date.setDataFormat(workbook.createDataFormat().getFormat("dd.mm.yyyy"));
            int r = 2;
            for (Person p : people(2, 10)) {
                Row row = put(sheet, r, r - 1, p.full());
                Cell born = row.createCell(2);
                born.setCellValue(LocalDate.of(2008, 1 + r % 12, 1 + r));
                born.setCellStyle(date);
                put(row, 3, "+38050000%04d".formatted(r));
                put(row, 4, Long.parseLong(p.recordBook()));
                put(row, 5, p.funding().equals("бюджет") ? "б" : "к");
                put(row, 6, r == 4 ? "староста" : "");
                r++;
            }
        });
    }

    // 3: без рядка заголовків, прізвища великими літерами, номер залікової числом
    static byte[] noHeader() {
        return xlsx(workbook -> {
            Sheet sheet = workbook.createSheet("Аркуш1");
            int r = 0;
            for (Person p : people(3, 9)) {
                put(sheet, r, r + 1, p.last().toUpperCase(java.util.Locale.ROOT) + " " + p.first() + " " + p.middle(),
                        Long.parseLong(p.recordBook()), p.email());
                r++;
            }
        });
    }

    // 4: дві групи на одному аркуші, кожна зі своїм заголовком і повтором шапки
    static byte[] twoGroupsOneSheet() {
        return xlsx(workbook -> {
            Sheet sheet = workbook.createSheet("Списки");
            int r = 0;
            for (String code : List.of("4КІ1", "4КІ2")) {
                put(sheet, r++, "Група " + code);
                put(sheet, r++, "№", "ПІБ студента", "Номер залікової книжки", "Пошта");
                int n = 1;
                for (Person p : people(code.endsWith("1") ? 4 : 5, 6)) {
                    put(sheet, r++, n++, p.full(), p.recordBook(), p.email());
                }
                r++;
            }
        });
    }

    // 5: стовпець «Група» з кодами, ім'я перед прізвищем, без по батькові
    static byte[] groupColumn() {
        return xlsx(workbook -> {
            Sheet sheet = workbook.createSheet("Студенти");
            put(sheet, 0, "Ім'я та прізвище", "Група", "Підгр.", "e-mail");
            int r = 1;
            List<Person> people = people(6, 8);
            for (int i = 0; i < people.size(); i++) {
                Person p = people.get(i);
                put(sheet, r++, p.first() + " " + p.last(), i < 5 ? "4КІ1" : "4КІ2", p.subgroup(), p.email());
            }
        });
    }

    // 6: старий .xls, перший аркуш — пояснення, прихований аркуш, № формулою
    static byte[] legacyMultiSheet() {
        return write(new HSSFWorkbook(), workbook -> {
            Sheet notes = workbook.createSheet("Пояснення");
            put(notes, 0, "Список для імпорту в розклад");
            put(notes, 1, "Заповнено секретарем відділення");
            Sheet hidden = workbook.createSheet("Службовий");
            put(hidden, 0, "ключ", "значення");
            workbook.setSheetVisibility(1, SheetVisibility.VERY_HIDDEN);
            Sheet list = workbook.createSheet("4КІ2");
            put(list, 0, "№", "Прізвище", "Ім'я", "По батькові", "Номер залікової");
            int r = 1;
            for (Person p : people(7, 7)) {
                Row row = list.createRow(r);
                row.createCell(0).setCellFormula("ROW()-1");
                put(row, 1, p.last());
                put(row, 2, p.first());
                put(row, 3, p.middle());
                put(row, 4, p.recordBook());
                r++;
            }
            workbook.getCreationHelper().createFormulaEvaluator().evaluateAll();
        });
    }

    // 7: «канцелярська» шапка, порожні стовпці, переставлені стовпці, підсумок і підпис унизу
    static byte[] officeHeaderFooter() {
        return xlsx(workbook -> {
            Sheet sheet = workbook.createSheet("Контингент");
            put(sheet, 0, "Вінницький технічний фаховий коледж");
            put(sheet, 1, "Відділення комп'ютерної інженерії");
            put(sheet, 2, "Список здобувачів освіти групи 4КІ2");
            put(sheet, 4, "Пошта", "", "Прізвище, ім'я, по батькові", "Фінансування", "", "№ заліковки");
            int r = 5;
            List<Person> people = people(8, 11);
            for (Person p : people) {
                put(sheet, r++, p.email(), "", p.full(), p.funding(), "", p.recordBook());
            }
            r++;
            put(sheet, r++, "Всього: " + people.size());
            put(sheet, r, "Куратор групи", "", "_____________");
        });
    }

    // 8: CSV з Excel «CSV (розділювач — крапка з комою)» у windows-1251, з лапками
    static byte[] cp1251Csv() {
        StringBuilder text = new StringBuilder("\"ПІБ\";\"Група\";\"№ залікової\";\"Підгрупа\"\r\n");
        for (Person p : people(9, 8)) {
            text.append('"').append(p.full()).append("\";4КІ1;").append(p.recordBook()).append(';')
                    .append(p.subgroup()).append("\r\n");
        }
        return text.toString().getBytes(Charset.forName("windows-1251"));
    }

    /**
     * The page test's file ({@code web/e2e/fixtures/roster-messy.xlsx}, the stand walk of 1-6b): the rules find the
     * surname but read «Ім'я по батькові» as the patronymic, so without the AI the page asks for the first-name
     * column ({@code missingRoles = [FIRST_NAME]}); the demo AI's sample answer
     * ({@code importer ai-demo/STUDENT_LIST_LAYOUT.json}) fits it exactly. One group, every row importable.
     */
    static byte[] e2eMessy() {
        return xlsx(workbook -> {
            Sheet sheet = workbook.createSheet("Аркуш1");
            put(sheet, 0, "Список групи 4КІ1");
            put(sheet, 1, "№", "Прізвище", "Ім'я по батькові", "Залік.", "Підгр.", "Контакт", "Інфо");
            int r = 2;
            for (Person p : people(10, 8)) {
                put(sheet, r, r - 1, p.last(), p.first() + " " + p.middle(), p.recordBook(), p.subgroup(), p.email(),
                        r % 3 == 0 ? "з 2 курсу" : "");
                r++;
            }
        });
    }

    // --- POI helpers -----------------------------------------------------------------------------------------

    interface Fill {
        void fill(Workbook workbook) throws IOException;
    }

    static byte[] xlsx(Fill fill) {
        return write(new XSSFWorkbook(), fill);
    }

    static byte[] write(Workbook workbook, Fill fill) {
        try (workbook; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            fill.fill(workbook);
            workbook.write(out);
            return out.toByteArray();
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    static Row put(Sheet sheet, int rowIndex, Object... values) {
        Row row = sheet.getRow(rowIndex) == null ? sheet.createRow(rowIndex) : sheet.getRow(rowIndex);
        for (int c = 0; c < values.length; c++) {
            put(row, c, values[c]);
        }
        return row;
    }

    static void put(Row row, int column, Object value) {
        if (value == null || "".equals(value)) {
            return;
        }
        Cell cell = row.createCell(column);
        if (value instanceof Number number) {
            cell.setCellValue(number.doubleValue());
        } else {
            cell.setCellValue(value.toString());
        }
    }

    static byte[] read(String name) {
        try {
            return Files.readAllBytes(DIR.resolve(name));
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }
}
