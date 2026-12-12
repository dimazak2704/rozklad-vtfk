package ua.vtc.rozklad.core.journal.internal.export;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import ua.vtc.rozklad.contracts.LessonKind;
import ua.vtc.rozklad.core.catalog.TeacherRef;
import ua.vtc.rozklad.core.contingent.StudentStatus;
import ua.vtc.rozklad.core.journal.ColumnKind;
import ua.vtc.rozklad.core.journal.ColumnState;
import ua.vtc.rozklad.core.journal.ControlPeriodStatus;
import ua.vtc.rozklad.core.journal.GradeAverages;
import ua.vtc.rozklad.core.journal.GradeScale;
import ua.vtc.rozklad.core.journal.JournalFinals;
import ua.vtc.rozklad.core.journal.internal.DictionaryDtos.LabelDto;
import ua.vtc.rozklad.core.journal.internal.DictionaryDtos.MarkDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.ControlPeriodRefDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.DerivedValueDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.GradebookColumnDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.GradebookDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.GradebookEntryDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.GradebookStudentDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.LessonLogDto;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsDtos.FinalValueDto;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsDtos.FinalsStateDto;

/**
 * A gradebook laid out as one table for the exports (J-07), the same for XLSX and the archival DOCX: the facts of
 * the header, a column per visible column of the read (HIDDEN ones are left out) plus the row summaries «Середній
 * бал» and «Пропуски, год», a row per student in roster order, the topics of the pairs and the legend of what the
 * gradebook uses.
 * <ul>
 *   <li>A cell with a grade only is the number; a mark only is its code («н»); both are text («5 в»).</li>
 *   <li>A КП cell is the computed value as a number with the period's decimals; a value set by hand gets the
 *       yellow fill and the reason as a note; too few grades is «н/а» with a note.</li>
 *   <li>Fills: a hand-set КП, else the cell's label, else the column's colour. Notes: the teacher's comment and
 *       the label's name. A pair's topic is the note of its header.</li>
 *   <li>The summaries follow the journal's rules: {@link GradeAverages} in the gradebook's scale, and absence hours
 *       of ACTIVE pairs (the mark's own hours, otherwise the gradebook's hours per pair), once per date and pair.</li>
 * </ul>
 * Every value comes from the caller's read, so the export shows exactly what the caller may see.
 */
public record GradebookSheet(String name, String title, List<Fact> facts, List<SheetColumn> columns,
                             List<SheetRow> rows, List<TopicLine> topics, List<LegendLine> legend,
                             List<String> teachers) {

    /** Yellow of a КП set by hand, as in the grid. */
    static final String MANUAL_FILL = "FFF2CC";
    static final String NOT_ENOUGH = "н/а";
    static final String AVERAGE = "Середній бал";
    static final String ABSENCE_HOURS = "Пропуски, год";
    static final DateTimeFormatter DAY = DateTimeFormatter.ofPattern("dd.MM");
    static final DateTimeFormatter DATE = DateTimeFormatter.ofPattern("dd.MM.yyyy");
    static final DateTimeFormatter DATE_TIME = DateTimeFormatter.ofPattern("dd.MM.yyyy HH:mm");

    /** Light print tints of the eight column colours of the grid ({@code column-colours.css}). */
    static final Map<String, String> COLUMN_FILLS = Map.of(
            "red", "FBE1DF", "orange", "FCE8D5", "yellow", "FFF3C4", "green", "E2F1DE",
            "teal", "DCF0EF", "blue", "DEEAF8", "violet", "EBE4F7", "pink", "FAE1EC");

    /** Print tints of the dictionary colour tokens of marks and labels ({@code V2_200}). */
    static final Map<String, String> TOKEN_FILLS = Map.of(
            "neutral", "EDEDED", "accent", "DDEBF7", "change", "FFF2CC", "cancel", "FADBD8",
            "add", "E2EFDA", "room", "E8E1F5", "danger", "F8CBAD");

    public GradebookSheet {
        Objects.requireNonNull(name, "name");
        facts = List.copyOf(facts);
        columns = List.copyOf(columns);
        rows = List.copyOf(rows);
        topics = List.copyOf(topics);
        legend = List.copyOf(legend);
        teachers = List.copyOf(teachers);
    }

    /** What a column of the sheet is. */
    public enum Kind {
        LESSON, CUSTOM, CONTROL_PERIOD, AVERAGE, ABSENCE_HOURS,
        /** The semester final (lane 3-1a): the statement's value with the formula in the cell's note. */
        FINAL;

        boolean summary() {
            return this == AVERAGE || this == ABSENCE_HOURS;
        }
    }

    /** A label and its value in the header («Група: 4КІ1»). */
    public record Fact(String label, String value) {
    }

    /**
     * A column: {@code date} (null for КП and the summaries) and {@code label} («п.1 пг.2», «КР1», «КП1»,
     * «Середній бал»); {@code period} the КП's dates («01.09–15.10»), {@code note} the header's note (the topic,
     * a vanished pair), {@code fill} the column's tint (RGB hex or null).
     */
    public record SheetColumn(Kind kind, LocalDate date, String label, String period, String note, String fill) {

        /** One line for a header without a date row: «19.10 п.1», «КП1», «Середній бал». */
        public String caption() {
            return date == null ? label : DAY.format(date) + " " + label;
        }
    }

    /** A cell: an {@link Integer}, a {@link BigDecimal} (shown with {@code decimals}), a text or null. */
    public record SheetCell(Object value, Integer decimals, String fill, String note) {

        static final SheetCell EMPTY = new SheetCell(null, null, null, null);

        public boolean isEmpty() {
            return value == null && fill == null && note == null;
        }
    }

    /** A student row; {@code inactive}: not studying now (shown grey, with the status after the name). */
    public record SheetRow(int number, String name, boolean inactive, List<SheetCell> cells) {

        public SheetRow {
            cells = List.copyOf(cells);
        }
    }

    /** A pair of the gradebook in the topics list of the archival document. */
    public record TopicLine(LocalDate date, String pair, String kind, String topic, String teacher) {
    }

    /** A legend line: a symbol («н») or a fill (RGB hex), and what it means. */
    public record LegendLine(String symbol, String meaning, String fill) {
    }

    /**
     * The sheet of one gradebook read.
     *
     * @param semester    the semester's title for the header («1 семестр 2026/2027»), or null
     * @param generatedAt when the file is made (Kyiv time), printed in the header
     */
    public static GradebookSheet of(GradebookDto gradebook, String semester, LocalDateTime generatedAt) {
        return new Builder(gradebook).build(semester, generatedAt);
    }

    /** The sheet name of the gradebook: the discipline's short name (the writer makes it unique and ≤ 31). */
    static String sheetName(GradebookDto gradebook) {
        String shortName = gradebook.gradebook().discipline().shortName();
        return shortName == null || shortName.isBlank() ? gradebook.gradebook().discipline().name() : shortName;
    }

    /** «1–12 балів»-like description of a scale. */
    static String scaleText(GradeScale scale) {
        return "%d–%d".formatted(scale.min(), scale.max());
    }

    private static final class Builder {

        private final GradebookDto gradebook;
        private final GradeScale scale;
        private final Map<UUID, MarkDto> marks = new HashMap<>();
        private final Map<UUID, LabelDto> labels = new HashMap<>();
        private final Map<String, GradebookEntryDto> cells = new HashMap<>();
        private final Map<String, DerivedValueDto> derived = new HashMap<>();
        private final Map<UUID, String> topics = new HashMap<>();
        private final Map<UUID, ControlPeriodRefDto> periods = new HashMap<>();
        private final Map<UUID, FinalValueDto> finals = new HashMap<>();
        private final Set<UUID> usedMarks = new LinkedHashSet<>();
        private final Set<UUID> usedLabels = new LinkedHashSet<>();
        private boolean manual;
        private boolean notEnough;
        private boolean comments;

        Builder(GradebookDto gradebook) {
            this.gradebook = gradebook;
            this.scale = gradebook.gradebook().gradeScale() == null ? GradeScale.FIVE
                    : gradebook.gradebook().gradeScale();
            gradebook.marks().forEach(mark -> marks.put(mark.id(), mark));
            gradebook.labels().forEach(label -> labels.put(label.id(), label));
            gradebook.entries().forEach(entry -> cells.put(key(entry.columnId(), entry.studentId()), entry));
            gradebook.derived().forEach(value -> derived.put(key(value.columnId(), value.studentId()), value));
            gradebook.log().stream().filter(log -> log.topic() != null && !log.topic().isBlank())
                    .forEach(log -> topics.put(log.columnId(), log.topic().strip()));
            gradebook.controlPeriods().forEach(period -> periods.put(period.columnId(), period));
            gradebook.finals().forEach(value -> finals.put(value.studentId(), value));
        }

        GradebookSheet build(String semester, LocalDateTime generatedAt) {
            List<GradebookColumnDto> shown = gradebook.columns().stream()
                    .filter(column -> column.state() != ColumnState.HIDDEN).toList();
            List<SheetColumn> columns = new ArrayList<>();
            shown.forEach(column -> columns.add(column(column)));
            columns.add(new SheetColumn(Kind.AVERAGE, null, AVERAGE, null, null, null));
            columns.add(new SheetColumn(Kind.ABSENCE_HOURS, null, ABSENCE_HOURS, null, null, null));

            List<SheetRow> rows = new ArrayList<>();
            for (GradebookStudentDto student : gradebook.students()) {
                List<SheetCell> row = new ArrayList<>(columns.size());
                for (GradebookColumnDto column : shown) {
                    row.add(cell(column, student.student().id()));
                }
                row.add(average(student.student().id()));
                row.add(absenceHours(student.student().id()));
                boolean inactive = student.status() != null && student.status() != StudentStatus.STUDYING;
                String name = inactive ? student.student().fullName() + " (" + statusText(student.status()) + ")"
                        : student.student().fullName();
                rows.add(new SheetRow(student.position(), name, inactive, row));
            }

            List<String> teachers = gradebook.gradebook().teachers().stream().map(TeacherRef::shortName).toList();
            String discipline = gradebook.gradebook().discipline().name();
            String group = gradebook.gradebook().group().code();
            List<Fact> facts = new ArrayList<>();
            facts.add(new Fact("Група", group));
            facts.add(new Fact("Дисципліна", discipline));
            if (semester != null && !semester.isBlank()) {
                facts.add(new Fact("Семестр", semester));
            }
            facts.add(new Fact(teachers.size() == 1 ? "Викладач" : "Викладачі",
                    teachers.isEmpty() ? "—" : String.join(", ", teachers)));
            facts.add(new Fact("Шкала оцінювання", scaleText(scale) + " балів"));
            facts.add(new Fact("Сформовано", DATE_TIME.format(generatedAt)));
            String title = String.join(" · ", group, discipline);

            return new GradebookSheet(sheetName(gradebook), title, facts, columns, rows, topicLines(shown),
                    legend(shown), teachers);
        }

        private SheetColumn column(GradebookColumnDto column) {
            String fill = column.colour() == null ? null : COLUMN_FILLS.get(column.colour());
            String subgroup = column.subgroupNumber() > 0 ? " пг." + column.subgroupNumber() : "";
            return switch (column.kind()) {
                case LESSON -> {
                    List<String> notes = new ArrayList<>(2);
                    if (topics.containsKey(column.id())) {
                        notes.add("Тема: " + topics.get(column.id()));
                    }
                    if (column.state() == ColumnState.ORPHANED) {
                        notes.add("Пари вже немає в розкладі; записи збережено.");
                    }
                    yield new SheetColumn(Kind.LESSON, column.date(), "п." + column.pair() + subgroup, null,
                            notes.isEmpty() ? null : String.join("\n", notes), fill);
                }
                case CONTROL_PERIOD -> {
                    ControlPeriodRefDto period = periods.get(column.id());
                    String label = period != null ? period.title() : text(column);
                    String dates = period == null || period.startsOn() == null ? null
                            : DAY.format(period.startsOn()) + "–" + DAY.format(period.endsOn());
                    String note = period != null && period.periodTitle() != null ? period.periodTitle() : null;
                    yield new SheetColumn(Kind.CONTROL_PERIOD, null, label + subgroup, dates, note, fill);
                }
                case SEMESTER_FINAL -> new SheetColumn(Kind.FINAL, null, text(column), null, finalNote(), fill);
                default -> new SheetColumn(Kind.CUSTOM, column.date(), text(column) + subgroup, null,
                        column.shortTitle() != null && column.title() != null
                                && !column.title().equals(column.shortTitle()) ? column.title() : null,
                        fill);
            };
        }

        private static String text(GradebookColumnDto column) {
            if (column.shortTitle() != null && !column.shortTitle().isBlank()) {
                return column.shortTitle();
            }
            return column.title() == null || column.title().isBlank() ? "—" : column.title();
        }

        private SheetCell cell(GradebookColumnDto column, UUID studentId) {
            String key = key(column.id(), studentId);
            String columnFill = column.colour() == null ? null : COLUMN_FILLS.get(column.colour());
            if (column.kind() == ColumnKind.CONTROL_PERIOD) {
                return controlPeriod(derived.get(key), cells.get(key), columnFill);
            }
            if (column.kind() == ColumnKind.SEMESTER_FINAL) {
                return semesterFinal(finals.get(studentId), cells.get(key), columnFill);
            }
            GradebookEntryDto entry = cells.get(key);
            if (entry == null) {
                return columnFill == null ? SheetCell.EMPTY : new SheetCell(null, null, columnFill, null);
            }
            MarkDto mark = entry.markId() == null ? null : marks.get(entry.markId());
            if (mark != null) {
                usedMarks.add(mark.id());
            }
            Object value;
            if (entry.grade() != null && mark != null) {
                value = entry.grade() + " " + mark.code();
            } else if (entry.grade() != null) {
                value = entry.grade();
            } else {
                value = mark == null ? null : mark.code();
            }
            List<String> notes = new ArrayList<>(2);
            String fill = columnFill;
            LabelDto label = entry.labelId() == null ? null : labels.get(entry.labelId());
            if (label != null) {
                usedLabels.add(label.id());
                notes.add("Мітка: " + label.name());
                String labelFill = label.colorToken() == null ? null : TOKEN_FILLS.get(label.colorToken());
                fill = labelFill != null ? labelFill : fill;
            }
            if (entry.comment() != null && !entry.comment().isBlank()) {
                comments = true;
                notes.add("Коментар: " + entry.comment().strip());
            }
            return new SheetCell(value, null, fill, notes.isEmpty() ? null : String.join("\n", notes));
        }

        /** The header's note of the final: the control form and the closing of the statement. */
        private String finalNote() {
            FinalsStateDto state = gradebook.finalsState();
            if (state == null) {
                return null;
            }
            String control = switch (state.control()) {
                case EXAM -> "Форма контролю: іспит.";
                case CREDIT -> "Форма контролю: залік.";
                case NONE -> "Без семестрового контролю.";
            };
            return state.closed() ? control + "\nВідомість закрито." : control;
        }

        /**
         * The final as the statement shows it (the grade, «зар»/«нз», «на»; empty while incomplete) with the formula in
         * the note; a hand-set or retaken one is tinted like a hand-set КП.
         */
        private SheetCell semesterFinal(FinalValueDto value, GradebookEntryDto entry, String columnFill) {
            String comment = entry != null && entry.comment() != null && !entry.comment().isBlank()
                    ? "Коментар: " + entry.comment().strip() : null;
            if (comment != null) {
                comments = true;
            }
            if (value == null || value.display() == null) {
                String missing = value == null ? null : value.explanation();
                return missing == null && comment == null && columnFill == null ? SheetCell.EMPTY
                        : new SheetCell(null, null, columnFill, join(missing, comment));
            }
            Object shown = value.value() != null && value.display().equals(value.value().toPlainString())
                    ? (Object) value.value().intValue() : value.display();
            String formula = value.explanation();
            if (value.status() == JournalFinals.Status.OVERRIDDEN || value.status() == JournalFinals.Status.RETAKEN) {
                manual = true;
                String reason = value.status() == JournalFinals.Status.RETAKEN ? value.reason()
                        : "Виставлено вручну: " + value.reason();
                return new SheetCell(shown, null, MANUAL_FILL, join(join(reason, "За формулою: " + formula),
                        comment));
            }
            return new SheetCell(shown, null, columnFill, join(formula, comment));
        }

        private SheetCell controlPeriod(DerivedValueDto value, GradebookEntryDto entry, String columnFill) {
            String comment = entry != null && entry.comment() != null && !entry.comment().isBlank()
                    ? "Коментар: " + entry.comment().strip() : null;
            if (comment != null) {
                comments = true;
            }
            if (value == null) {
                return comment == null && columnFill == null ? SheetCell.EMPTY
                        : new SheetCell(null, null, columnFill, comment);
            }
            if (value.value() == null) {
                if (value.status() != ControlPeriodStatus.TOO_FEW_GRADES) {
                    return new SheetCell(null, null, columnFill, comment);
                }
                notEnough = true;
                return new SheetCell(NOT_ENOUGH, null, columnFill, join("Замало оцінок для КП.", comment));
            }
            BigDecimal number = value.value();
            int decimals = Math.max(0, number.scale());
            if (value.overridden()) {
                manual = true;
                String reason = value.reason() == null || value.reason().isBlank()
                        ? "Виставлено вручну." : "Виставлено вручну: " + value.reason().strip();
                return new SheetCell(number, decimals, MANUAL_FILL, join(reason, comment));
            }
            return new SheetCell(number, decimals, columnFill, comment);
        }

        /** The row average of {@link GradeAverages} over every column of the read, two decimals. */
        private SheetCell average(UUID studentId) {
            List<GradeAverages.Cell> counted = new ArrayList<>();
            for (GradebookColumnDto column : gradebook.columns()) {
                GradebookEntryDto entry = cells.get(key(column.id(), studentId));
                if (entry == null) {
                    continue;
                }
                MarkDto mark = entry.markId() == null ? null : marks.get(entry.markId());
                counted.add(new GradeAverages.Cell(column.kind(), column.state(), column.countsInAverage(),
                        column.date(), column.position(), entry.grade(), entry.markId(),
                        mark == null ? null : mark.averageMode(), mark == null ? null : mark.numericValue()));
            }
            BigDecimal average = GradeAverages.summarize(counted, scale).average();
            return average == null ? SheetCell.EMPTY
                    : new SheetCell(average.setScale(GradeAverages.SCALE, RoundingMode.HALF_UP),
                    GradeAverages.SCALE, null, null);
        }

        /** Hours of absence marks in ACTIVE pairs, once per date and pair (JournalQueries' rule). */
        private SheetCell absenceHours(UUID studentId) {
            int hours = 0;
            Set<String> slots = new HashSet<>();
            for (GradebookColumnDto column : gradebook.columns()) {
                if (column.kind() != ColumnKind.LESSON || column.state() != ColumnState.ACTIVE) {
                    continue;
                }
                GradebookEntryDto entry = cells.get(key(column.id(), studentId));
                MarkDto mark = entry == null || entry.markId() == null ? null : marks.get(entry.markId());
                if (mark == null || !mark.absence() || !slots.add(column.date() + "/" + column.pair())) {
                    continue;
                }
                hours += mark.absenceHours() != null ? mark.absenceHours() : gradebook.hoursPerPair();
            }
            return hours == 0 ? SheetCell.EMPTY : new SheetCell(hours, null, null, null);
        }

        private List<TopicLine> topicLines(List<GradebookColumnDto> shown) {
            List<TopicLine> lines = new ArrayList<>();
            for (GradebookColumnDto column : shown) {
                if (column.kind() != ColumnKind.LESSON) {
                    continue;
                }
                String subgroup = column.subgroupNumber() > 0 ? ", пг." + column.subgroupNumber() : "";
                String teacher = column.lesson() == null || column.lesson().teacher() == null ? ""
                        : column.lesson().teacher().shortName();
                String kind = column.lesson() == null ? "" : kindText(column.lesson().lessonKind());
                lines.add(new TopicLine(column.date(), column.pair() + subgroup, kind,
                        topics.getOrDefault(column.id(), ""), teacher));
            }
            return lines;
        }

        private List<LegendLine> legend(List<GradebookColumnDto> shown) {
            List<LegendLine> lines = new ArrayList<>();
            lines.add(new LegendLine(scaleText(scale), "шкала оцінювання журналу, балів", null));
            for (UUID id : usedMarks) {
                MarkDto mark = marks.get(id);
                String hours = mark.absence()
                        ? ", пропуск %d год".formatted(mark.absenceHours() != null ? mark.absenceHours()
                        : gradebook.hoursPerPair()) : "";
                String excused = mark.excused() ? ", поважна причина" : "";
                lines.add(new LegendLine(mark.code(), meaning(mark.meaning(), mark.code()) + hours + excused,
                        null));
            }
            for (UUID id : usedLabels) {
                LabelDto label = labels.get(id);
                String fill = label.colorToken() == null ? null : TOKEN_FILLS.get(label.colorToken());
                lines.add(new LegendLine(label.name(), "мітка: " + meaning(label.meaning(), label.name()), fill));
            }
            Map<String, String> colours = new LinkedHashMap<>();
            shown.stream().filter(column -> column.colour() != null && COLUMN_FILLS.containsKey(column.colour()))
                    .forEach(column -> colours.merge(column.colour(),
                            column.colourMeaning() == null || column.colourMeaning().isBlank()
                                    ? "" : column.colourMeaning().strip(),
                            (left, right) -> left.isEmpty() ? right : left));
            colours.forEach((colour, meaning) -> lines.add(new LegendLine("", meaning.isEmpty()
                    ? "колір стовпця (без пояснення)" : "колір стовпця: " + meaning, COLUMN_FILLS.get(colour))));
            if (manual) {
                lines.add(new LegendLine("", "КП виставлено вручну; причина — у примітці клітинки", MANUAL_FILL));
            }
            if (notEnough) {
                lines.add(new LegendLine(NOT_ENOUGH, "замало оцінок, щоб обчислити КП", null));
            }
            if (comments) {
                lines.add(new LegendLine("✎", "коментарі викладача та мітки — у примітках клітинок (XLSX)",
                        null));
            }
            lines.add(new LegendLine(AVERAGE.toLowerCase(java.util.Locale.ROOT),
                    "середнє оцінок стовпців, що враховуються, без КП; два знаки після коми", null));
            lines.add(new LegendLine("год", "пропуски в годинах за проведеними парами", null));
            return lines;
        }

        private static String meaning(String meaning, String fallback) {
            return meaning == null || meaning.isBlank() ? fallback : meaning.strip();
        }

        private static String join(String first, String second) {
            if (first == null) {
                return second;
            }
            return second == null ? first : first + "\n" + second;
        }

        private static String key(UUID column, UUID student) {
            return column + ":" + student;
        }
    }

    static String statusText(StudentStatus status) {
        return switch (status) {
            case STUDYING -> "навчається";
            case ACADEMIC_LEAVE -> "академвідпустка";
            case EXPELLED -> "відраховано";
            case GRADUATED -> "випущено";
            case NOT_ENROLLED -> "не зараховано";
        };
    }

    static String kindText(LessonKind kind) {
        if (kind == null) {
            return "";
        }
        return switch (kind) {
            case LECTURE -> "лекція";
            case PRACTICE -> "практичне";
            case LAB -> "лабораторне";
            case SEMINAR -> "семінар";
            case MIXED -> "комбіноване";
        };
    }
}
