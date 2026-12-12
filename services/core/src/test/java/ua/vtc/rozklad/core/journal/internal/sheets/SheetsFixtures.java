package ua.vtc.rozklad.core.journal.internal.sheets;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Path;
import java.time.DayOfWeek;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.OptionalInt;
import java.util.Random;
import java.util.Set;
import java.util.UUID;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.ss.usermodel.Workbook;
import org.apache.poi.ss.util.CellRangeAddress;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import ua.vtc.rozklad.contracts.LessonKind;
import ua.vtc.rozklad.core.contingent.StudentRef;
import ua.vtc.rozklad.core.journal.ColumnKind;
import ua.vtc.rozklad.core.journal.GradeScale;
import ua.vtc.rozklad.core.journal.internal.sheets.MigrationModel.Target;

/**
 * Synthetic semesters and Sheets journals for the migration tests and the research harness (A-01). Every name is
 * generated from invented stems; no real journal was used. A {@link Semester} is the gradebook side (lessons on two
 * weekdays, a roster); {@link #journal} writes the teacher's Sheets side with the habits seen in college journals:
 * headers in several spellings, a pair moved to another day («swap»), a cancelled pair that still got a column,
 * a pair the teacher never wrote down, row numbers, КП, the semester mark and the average, a duplicated row, a typo
 * and Latin «i» in a name. The ground truth says which lesson every column belongs to.
 */
final class SheetsFixtures {

    static final Path DIR = Path.of("../../testdata/sheets");
    static final LocalDate START = LocalDate.of(2026, 9, 1);
    static final LocalDate END = LocalDate.of(2026, 12, 27);

    private static final String[] STEMS = {"Вербо", "Ясно", "Лісо", "Зоре", "Тихо", "Срібно", "Яворо", "Медо",
            "Вітро", "Колосо", "Росо", "Житно", "Хмаро", "Дубо", "Липо", "Гроно", "Ворно", "Сніго", "Квіто", "Бджоло"};
    private static final String[] ENDINGS = {"венко", "вич", "дюк", "ланчук", "щук"};
    private static final String[] MALE = {"Іван", "Олег", "Тарас", "Богдан", "Максим", "Назар", "Андрій", "Остап"};
    private static final String[] FEMALE = {"Марія", "Олена", "Ірина", "Софія", "Дарина", "Оксана", "Ніна", "Леся"};
    private static final String[] MONTHS = {"січ", "лют", "бер", "квіт", "трав", "черв", "лип", "серп", "вер", "жов",
            "лист", "груд"};

    private SheetsFixtures() {
    }

    /** The gradebook side: lessons (one target per lesson) and the roster. */
    record Semester(List<Target> lessons, List<Target> own, List<StudentRef> roster) {

        List<Target> targets() {
            List<Target> all = new ArrayList<>(lessons);
            all.addAll(own);
            return all;
        }

        MigrationPlanner.Context context(LocalDate today, Map<String, MigrationPlanner.Existing> existing) {
            return new MigrationPlanner.Context(UUID.nameUUIDFromBytes("group".getBytes()), START, END, today,
                    GradeScale.FIVE, targets(), roster, (student, date) -> true,
                    (student, date) -> OptionalInt.empty(), Set.of("н", "в", "на"), existing);
        }
    }

    /** How messy the teacher's sheet is. */
    record Mess(int swaps, int cancelled, int missing, boolean duplicateRow, boolean typos, boolean monthBand,
                boolean usDates) {

        static final Mess CLEAN = new Mess(0, 0, 0, false, false, false, false);
    }

    /**
     * A generated Sheets journal: the bytes, the sheet as text and the truth: sheet column index → the lesson
     * target id it belongs to ({@code null} for a cancelled pair's column), and sheet row (1-based) → student.
     */
    record Journal(byte[] xlsx, Map<Integer, UUID> columnTruth, Map<Integer, UUID> rowTruth, List<Integer> cancelled) {
    }

    /** {@code students} students, lessons Mon pair 2 and Thu pairs 1 and 3 (Thu pair 3 a lab), КП1 and КП2. */
    static Semester semester(int seed, int students) {
        List<Target> lessons = new ArrayList<>();
        int position = 0;
        for (LocalDate day = START; !day.isAfter(END); day = day.plusDays(1)) {
            if (day.getDayOfWeek() == DayOfWeek.MONDAY) {
                lessons.add(lesson(day, 2, LessonKind.LECTURE, position++));
            } else if (day.getDayOfWeek() == DayOfWeek.THURSDAY) {
                lessons.add(lesson(day, 1, LessonKind.PRACTICE, position++));
                lessons.add(lesson(day, 3, LessonKind.LAB, position++));
            }
        }
        List<Target> own = List.of(
                new Target(id("kp1"), ColumnKind.CONTROL_PERIOD, 0, LocalDate.of(2026, 10, 20), null, null, "КП1", 100,
                        true),
                new Target(id("kp2"), ColumnKind.CONTROL_PERIOD, 0, LocalDate.of(2026, 12, 20), null, null, "КП2", 101,
                        true),
                new Target(id("m1"), ColumnKind.MODULE, 0, LocalDate.of(2026, 11, 1), null, null, "М.1", 102, true));
        return new Semester(lessons, own, people(seed, students));
    }

    static List<StudentRef> people(int seed, int count) {
        List<StudentRef> people = new ArrayList<>();
        for (int i = 0; i < count; i++) {
            int n = seed * 37 + i * 7;
            boolean female = (i + seed) % 2 == 1;
            String stem = STEMS[(n + i) % STEMS.length];
            String ending = ENDINGS[(n / 3 + i) % ENDINGS.length];
            String last = stem + ending + (female && ending.equals("вич") ? "" : "");
            String first = female ? FEMALE[(n + 1) % FEMALE.length] : MALE[(n + 1) % MALE.length];
            String middle = (female ? MALE[(n + 3) % MALE.length] + "івна" : MALE[(n + 3) % MALE.length] + "ович");
            people.add(new StudentRef(id("s" + seed + ":" + i), last, first, middle));
        }
        return people;
    }

    /** The teacher's sheet for the semester with the given mess; {@code seed} drives every random choice. */
    static Journal journal(Semester semester, Mess mess, long seed) {
        Random random = new Random(seed);
        List<Target> lessons = new ArrayList<>(semester.lessons());
        List<Target> written = new ArrayList<>(lessons);
        // пари, яких учитель не записав
        for (int i = 0; i < mess.missing() && written.size() > 4; i++) {
            written.remove(1 + random.nextInt(written.size() - 2));
        }
        // заголовок кожного стовпця: дата, яку пише вчитель
        Map<Target, LocalDate> headerDate = new LinkedHashMap<>();
        written.forEach(lesson -> headerDate.put(lesson, lesson.date()));
        List<Target> candidates = new ArrayList<>(written.stream().filter(t -> t.pair() == 2).toList());
        for (int i = 0; i < mess.swaps() && !candidates.isEmpty(); i++) {
            Target moved = candidates.remove(random.nextInt(candidates.size()));
            // пару з понеділка провели у вівторок: у таблиці вівторок, у розкладі понеділок
            headerDate.put(moved, moved.date().plusDays(1));
        }
        // скасовані пари: стовпець є, пари в розкладі немає (субота)
        List<LocalDate> cancelledDates = new ArrayList<>();
        for (int i = 0; i < mess.cancelled(); i++) {
            LocalDate saturday = START.plusWeeks(2L + i * 3L).with(DayOfWeek.SATURDAY);
            cancelledDates.add(saturday);
        }

        record Col(String header, UUID truth, boolean cancelled, LocalDate date, Integer pairHint, LessonKind kind) {
        }
        List<Col> dated = new ArrayList<>();
        headerDate.forEach((lesson, date) -> dated.add(new Col(null, lesson.id(), false, date,
                null, lesson.lessonKind())));
        cancelledDates.forEach(date -> dated.add(new Col(null, null, true, date, null, null)));
        dated.sort((a, b) -> a.date().compareTo(b.date()));

        Map<LocalDate, Integer> perDay = new HashMap<>();
        List<Col> headers = new ArrayList<>();
        int style = 0;
        for (Col col : dated) {
            int nth = perDay.merge(col.date(), 1, Integer::sum);
            String header = header(col.date(), style++ % 7, mess.usDates());
            if (nth > 1) {
                header = header + " (" + nth + ")";
            }
            if (col.kind() == LessonKind.LAB && style % 3 == 0) {
                header = header + " лаб";
            }
            headers.add(new Col(header, col.truth(), col.cancelled(), col.date(), null, col.kind()));
        }

        try (Workbook workbook = new XSSFWorkbook(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            Sheet sheet = workbook.createSheet("СТП 4КІ1");
            sheet.createRow(0).createCell(0).setCellValue("Журнал обліку: Сучасні технології проєктування");
            int headerRow = mess.monthBand() ? 2 : 1;
            Row header = sheet.createRow(headerRow);
            Row band = mess.monthBand() ? sheet.createRow(1) : null;
            header.createCell(0).setCellValue("№");
            header.createCell(1).setCellValue("ПІБ");
            Map<Integer, UUID> truth = new LinkedHashMap<>();
            List<Integer> cancelledColumns = new ArrayList<>();
            int column = 2;
            int bandStart = -1;
            int bandMonth = -1;
            for (Col col : headers) {
                if (mess.monthBand()) {
                    int month = col.date().getMonthValue();
                    if (month != bandMonth) {
                        if (bandStart >= 0 && column - 1 > bandStart) {
                            sheet.addMergedRegion(new CellRangeAddress(1, 1, bandStart, column - 1));
                        }
                        band.createCell(column).setCellValue(fullMonth(month));
                        bandStart = column;
                        bandMonth = month;
                    }
                    header.createCell(column).setCellValue(col.date().getDayOfMonth());
                } else {
                    header.createCell(column).setCellValue(col.header());
                }
                truth.put(column, col.truth());
                if (col.cancelled()) {
                    cancelledColumns.add(column);
                }
                column++;
            }
            if (mess.monthBand() && bandStart >= 0 && column - 1 > bandStart) {
                sheet.addMergedRegion(new CellRangeAddress(1, 1, bandStart, column - 1));
            }
            int kp = column;
            header.createCell(kp).setCellValue("КП1");
            header.createCell(kp + 1).setCellValue("Сем.");
            header.createCell(kp + 2).setCellValue("Сер.");

            Map<Integer, UUID> rows = new LinkedHashMap<>();
            int r = headerRow + 1;
            List<StudentRef> roster = semester.roster();
            for (int i = 0; i < roster.size(); i++) {
                StudentRef student = roster.get(i);
                Row row = sheet.createRow(r);
                row.createCell(0).setCellValue(i + 1);
                String name = student.lastName() + " " + student.firstName();
                if (mess.typos() && i == 1) {
                    name = name.substring(0, 2) + name.substring(3); // пропущена літера
                } else if (mess.typos() && i == 2) {
                    name = student.lastName() + " " + student.firstName().charAt(0) + "."
                            + student.middleName().charAt(0) + ".";
                } else if (mess.typos() && i == 3) {
                    name = name.replace('і', 'i');
                }
                row.createCell(1).setCellValue(name);
                for (int c = 2; c < kp; c++) {
                    int roll = random.nextInt(10);
                    if (roll < 2) {
                        row.createCell(c).setCellValue("н");
                    } else if (roll < 6) {
                        row.createCell(c).setCellValue(String.valueOf(2 + random.nextInt(4)));
                    }
                }
                row.createCell(kp).setCellValue(String.valueOf(3 + random.nextInt(3)));
                row.createCell(kp + 1).setCellValue(String.valueOf(3 + random.nextInt(3)));
                row.createCell(kp + 2).setCellValue("4,2");
                rows.put(r + 1, student.id());
                r++;
            }
            if (mess.duplicateRow() && !roster.isEmpty()) {
                StudentRef again = roster.getFirst();
                Row row = sheet.createRow(r);
                row.createCell(1).setCellValue(again.lastName() + " " + again.firstName());
                row.createCell(2).setCellValue("5");
                r++;
            }
            Row footer = sheet.createRow(r + 1);
            footer.createCell(1).setCellValue("Середній бал групи");
            workbook.write(out);
            return new Journal(out.toByteArray(), truth, rows, cancelledColumns);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    /** Seven spellings teachers use; {@code us}: «MM.DD» when the day is above 12. */
    static String header(LocalDate date, int style, boolean us) {
        int d = date.getDayOfMonth();
        int m = date.getMonthValue();
        if (us && d > 12) {
            return "%02d.%02d".formatted(m, d);
        }
        return switch (style) {
            case 0 -> "%02d.%02d".formatted(d, m);
            case 1 -> "%d.%s.".formatted(d, MONTHS[m - 1]);
            case 2 -> "%02d.%s".formatted(d, capitalise(MONTHS[m - 1]));
            case 3 -> "%d/%d".formatted(d, m);
            case 4 -> "%02d.%02d.%d".formatted(d, m, date.getYear());
            case 5 -> "%d %s".formatted(d, MONTHS[m - 1]);
            default -> "%d.%02d".formatted(d, m);
        };
    }

    private static String fullMonth(int month) {
        return new String[] {"Січень", "Лютий", "Березень", "Квітень", "Травень", "Червень", "Липень", "Серпень",
                "Вересень", "Жовтень", "Листопад", "Грудень"}[month - 1];
    }

    private static String capitalise(String text) {
        return Character.toUpperCase(text.charAt(0)) + text.substring(1);
    }

    private static Target lesson(LocalDate date, int pair, LessonKind kind, int position) {
        return new Target(id(date + "#" + pair), ColumnKind.LESSON, 0, date, pair, kind, null, position, true);
    }

    static UUID id(String key) {
        return UUID.nameUUIDFromBytes(key.getBytes(java.nio.charset.StandardCharsets.UTF_8));
    }
}
