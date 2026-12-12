package ua.vtc.rozklad.core.journal.internal.sheets;

import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import ua.vtc.rozklad.contracts.LessonKind;
import ua.vtc.rozklad.core.journal.ColumnKind;
import ua.vtc.rozklad.core.journal.SheetsColumnAdvisor;
import ua.vtc.rozklad.core.journal.internal.sheets.HeaderNormaliser.Type;
import ua.vtc.rozklad.core.journal.internal.sheets.MigrationModel.Slot;
import ua.vtc.rozklad.core.journal.internal.sheets.MigrationModel.Target;

/**
 * Places the columns of a Sheets journal on the gradebook's columns (A-01).
 * <ol>
 *     <li>Rules: a dated header on a day with lessons goes to that day's lessons in order (the first column of the
 *     day to the earliest pair, unless the header names the pair); a control period, module or lab work goes to the
 *     gradebook's own column of that kind with the same ordinal; the semester mark, the exam, averages and row
 *     numbers are not carried over.</li>
 *     <li>Timetable: the dated columns left are assigned to the free lessons by a minimum-cost assignment
 *     ({@link Hungarian}) over the date distance (at most {@value #MAX_SHIFT_DAYS} days, or exactly a week on the
 *     same weekday), the lesson kind and the pair the header names. This finds a pair moved to another day; a
 *     column of a cancelled pair stays unresolved instead of stealing a neighbour's lesson.</li>
 *     <li>AI ({@link #withAdvice}): only columns still unresolved; the answer may use only free lessons.</li>
 * </ol>
 */
final class ColumnAligner {

    static final int MAX_SHIFT_DAYS = 3;
    static final double NO_MATCH = 1_000_000;
    /** The price of leaving a dated column without a lesson: more than a 2-day shift, less than a 3-day one. */
    static final double UNASSIGNED = 60;
    private static final DateTimeFormatter DAY = DateTimeFormatter.ofPattern("dd.MM");

    /** How a column was placed. */
    enum Status {
        /** The header alone placed it (the date of a lesson, the ordinal of an own column). */
        RULES,
        /** Assigned to the nearest free lesson of the timetable. */
        TIMETABLE,
        /** Placed by the AI. */
        AI,
        /** Holds values but has no place: the teacher chooses one or the column is left out. */
        UNRESOLVED,
        /** Not carried over (row numbers, averages, the semester mark, the exam, empty or text columns). */
        SKIPPED
    }

    /** What the column is. */
    enum Kind {
        LESSON, CONTROL_PERIOD, MODULE, LAB, SEMESTER, EXAM, AVERAGE, NUMBER, UNKNOWN
    }

    /** Which steps run (the research harness compares them). */
    enum Mode {
        RULES_ONLY, WITH_TIMETABLE
    }

    /** Values of a column under the student rows: how many cells are filled and how many look like grades or marks. */
    record Stats(int filled, int gradeLike) {
    }

    /**
     * Where a sheet column goes.
     *
     * @param targetColumnId the gradebook column (a lesson's representative column, see {@link Slot#representative()})
     *                       or {@code null}; a skipped control period carries the suggested КП column here, which
     *                       is used only when the teacher picks it
     * @param sheetDate      the date written in the header, if any
     * @param date           the date of the lesson the column went to, if any
     * @param pair           the pair of that lesson
     * @param note           a Ukrainian explanation for the teacher, may be {@code null}
     */
    record Placement(int index, String header, Kind kind, Status status, UUID targetColumnId, LocalDate sheetDate,
                     LocalDate date, Integer pair, double confidence, String note) {

        boolean placed() {
            return targetColumnId != null && (status == Status.RULES || status == Status.TIMETABLE
                    || status == Status.AI);
        }
    }

    private ColumnAligner() {
    }

    static List<Placement> align(List<SheetLayout.Column> columns, List<Slot> slots, List<Target> ownColumns,
                                 Map<Integer, Stats> stats, Mode mode) {
        Map<Integer, Placement> placed = new HashMap<>();
        Set<String> taken = new HashSet<>();
        Map<LocalDate, List<Slot>> slotsByDay = new HashMap<>();
        for (Slot slot : slots) {
            slotsByDay.computeIfAbsent(slot.date(), d -> new ArrayList<>()).add(slot);
        }
        slotsByDay.values().forEach(day -> day.sort(Comparator.comparingInt(Slot::pair)));

        // 1. правила: дата заголовка — день із парами
        Map<LocalDate, List<SheetLayout.Column>> columnsByDay = new HashMap<>();
        for (SheetLayout.Column column : columns) {
            if (column.date() != null) {
                columnsByDay.computeIfAbsent(column.date(), d -> new ArrayList<>()).add(column);
            }
        }
        for (Map.Entry<LocalDate, List<SheetLayout.Column>> day : columnsByDay.entrySet()) {
            List<Slot> daySlots = slotsByDay.getOrDefault(day.getKey(), List.of());
            List<SheetLayout.Column> dayColumns = day.getValue();
            // спершу ті, де пара названа, потім решта по порядку
            for (SheetLayout.Column column : dayColumns) {
                Integer hint = column.token().pair();
                if (hint == null) {
                    continue;
                }
                daySlots.stream().filter(s -> s.pair() == hint && !taken.contains(s.key())).findFirst()
                        .ifPresent(slot -> {
                            taken.add(slot.key());
                            placed.put(column.index(), lesson(column, slot, Status.RULES, 1.0, null));
                        });
            }
            List<SheetLayout.Column> unnamed = dayColumns.stream().filter(column -> !placed.containsKey(column.index())
                    && (column.token().pair() == null || daySlots.stream()
                    .noneMatch(s -> s.pair() == column.token().pair()))).toList();
            long freeThatDay = daySlots.stream().filter(s -> !taken.contains(s.key())).count();
            // менше стовпців, ніж пар цього дня: яку пару пропущено, з таблиці не видно
            boolean ambiguous = unnamed.size() < freeThatDay;
            for (SheetLayout.Column column : unnamed) {
                LessonKind kind = column.token().kind();
                Slot slot = daySlots.stream().filter(s -> !taken.contains(s.key()))
                        .filter(s -> kind == null || s.kind() == kind).findFirst()
                        .orElseGet(() -> daySlots.stream().filter(s -> !taken.contains(s.key())).findFirst()
                                .orElse(null));
                if (slot == null) {
                    continue;
                }
                taken.add(slot.key());
                boolean guessed = ambiguous && (kind == null || slot.kind() != kind);
                double confidence = guessed ? 0.5 : dayColumns.size() > 1 || daySlots.size() > 1 ? 0.9 : 1.0;
                String note = guessed ? "%s у розкладі %d пари, у таблиці менше стовпців: перевірте пару."
                        .formatted(DAY.format(day.getKey()), daySlots.size()) : null;
                placed.put(column.index(), lesson(column, slot, Status.RULES, confidence, note));
            }
        }

        // 2. розклад: решту датованих стовпців — на вільні пари поруч
        if (mode == Mode.WITH_TIMETABLE) {
            List<SheetLayout.Column> left = columns.stream()
                    .filter(c -> c.date() != null && !placed.containsKey(c.index())).toList();
            List<Slot> free = slots.stream().filter(s -> !taken.contains(s.key())).toList();
            if (!left.isEmpty() && !free.isEmpty()) {
                // кожен стовпець може й лишитися без пари (ціна UNASSIGNED): так скасована пара не забирає
                // вільний урок у стовпця, якому він ближчий
                double[][] cost = new double[left.size()][free.size() + left.size()];
                for (int i = 0; i < left.size(); i++) {
                    for (int j = 0; j < free.size(); j++) {
                        cost[i][j] = cost(left.get(i), free.get(j));
                    }
                    for (int j = free.size(); j < free.size() + left.size(); j++) {
                        cost[i][j] = UNASSIGNED;
                    }
                }
                int[] assignment = Hungarian.assign(cost);
                for (int i = 0; i < left.size(); i++) {
                    int j = assignment[i];
                    if (j < 0 || j >= free.size() || cost[i][j] >= NO_MATCH) {
                        continue;
                    }
                    Slot slot = free.get(j);
                    taken.add(slot.key());
                    long days = Math.abs(ChronoUnit.DAYS.between(left.get(i).date(), slot.date()));
                    String note = days == 0 ? null : "У таблиці %s, у розкладі пара %s (%d пара)."
                            .formatted(DAY.format(left.get(i).date()), DAY.format(slot.date()), slot.pair());
                    double confidence = days == 0 ? 0.85 : days == 1 ? 0.8 : days == 7 ? 0.5 : 0.6;
                    placed.put(left.get(i).index(), lesson(left.get(i), slot, Status.TIMETABLE, confidence, note));
                }
            }
        }

        // 3. решта: власні стовпці, підсумкові, порожні, нерозпізнані
        Map<ColumnKind, List<Target>> ownByKind = new HashMap<>();
        ownColumns.stream().sorted(Target.ORDER)
                .forEach(t -> ownByKind.computeIfAbsent(t.kind(), k -> new ArrayList<>()).add(t));
        Map<ColumnKind, Integer> seen = new HashMap<>();
        List<Placement> result = new ArrayList<>(columns.size());
        for (SheetLayout.Column column : columns) {
            Placement done = placed.get(column.index());
            result.add(done != null ? done : other(column, stats.getOrDefault(column.index(), new Stats(0, 0)),
                    ownByKind, seen));
        }
        return result;
    }

    /** The price of putting a dated sheet column on a free lesson; {@link #NO_MATCH} when it may not go there. */
    static double cost(SheetLayout.Column column, Slot slot) {
        long days = Math.abs(ChronoUnit.DAYS.between(column.date(), slot.date()));
        double cost;
        if (days <= MAX_SHIFT_DAYS) {
            // квадрат відстані: два стовпці по дню краще, ніж один за два дні
            cost = days * days * 10.0;
        } else if (days == 7) {
            // той самий день тижня, сусідній тиждень: описка в числі
            cost = 45;
        } else {
            return NO_MATCH;
        }
        if (column.token().kind() != null && slot.kind() != null && column.token().kind() != slot.kind()) {
            cost += 8;
        }
        if (column.token().pair() != null && column.token().pair() != slot.pair()) {
            cost += 6;
        }
        return cost + slot.pair() * 0.01;
    }

    private static Placement lesson(SheetLayout.Column column, Slot slot, Status status, double confidence,
                                    String note) {
        return new Placement(column.index(), column.header(), Kind.LESSON, status, slot.representative().id(),
                column.date(), slot.date(), slot.pair(), confidence, note);
    }

    private static Placement other(SheetLayout.Column column, Stats stats, Map<ColumnKind, List<Target>> ownByKind,
                                   Map<ColumnKind, Integer> seen) {
        Type type = column.token().type();
        return switch (type) {
            case DATE -> new Placement(column.index(), column.header(), Kind.LESSON,
                    stats.filled() == 0 ? Status.SKIPPED : Status.UNRESOLVED, null,
                    column.date(), null, null, 0, column.date() == null
                    ? "Дата поза семестром журналу."
                    : "У розкладі немає пари поруч із %s: можливо, пару скасовано.".formatted(DAY.format(column.date())));
            case CONTROL_PERIOD -> own(column, Kind.CONTROL_PERIOD, ColumnKind.CONTROL_PERIOD, ownByKind, seen,
                    stats);
            case MODULE -> own(column, Kind.MODULE, ColumnKind.MODULE, ownByKind, seen, stats);
            case LAB -> own(column, Kind.LAB, ColumnKind.LAB, ownByKind, seen, stats);
            case SEMESTER -> skipped(column, Kind.SEMESTER, "Семестрову оцінку журнал виводить сам.");
            case EXAM -> skipped(column, Kind.EXAM, "Оцінку за екзамен чи залік вносять у відомість.");
            case AVERAGE -> skipped(column, Kind.AVERAGE, "Середній бал журнал рахує сам.");
            case NUMBER, NAME -> skipped(column, Kind.NUMBER, null);
            case EMPTY, UNKNOWN -> stats.gradeLike() > 0
                    ? new Placement(column.index(), column.header(), Kind.UNKNOWN, Status.UNRESOLVED, null, null,
                    null, null, 0, "Не вдалося зрозуміти заголовок: оберіть пару вручну.")
                    : skipped(column, Kind.UNKNOWN, stats.filled() == 0 ? null : "Стовпець без оцінок.");
        };
    }

    private static Placement own(SheetLayout.Column column, Kind kind, ColumnKind columnKind,
                                 Map<ColumnKind, List<Target>> ownByKind, Map<ColumnKind, Integer> seen,
                                 Stats stats) {
        int ordinal = seen.merge(columnKind, 1, Integer::sum);
        Integer written = column.token().number();
        int wanted = written != null ? written : ordinal;
        List<Target> candidates = ownByKind.getOrDefault(columnKind, List.of());
        Target target = wanted >= 1 && wanted <= candidates.size() ? candidates.get(wanted - 1) : null;
        if (stats.filled() == 0) {
            return new Placement(column.index(), column.header(), kind, Status.SKIPPED, null, null, null, null, 0,
                    null);
        }
        if (columnKind == ColumnKind.CONTROL_PERIOD) {
            // КП журнал обчислює з оцінок: значення з таблиці лише як ручне, коли вчитель сам обере стовпець
            return new Placement(column.index(), column.header(), kind, Status.SKIPPED,
                    target == null ? null : target.id(), null, target == null ? null : target.date(), null, 0,
                    target == null
                    ? "КП журнал обчислює сам з оцінок."
                    : "КП журнал обчислює сам. Оберіть «%s», щоб перенести значення як ручні."
                    .formatted(target.title()));
        }
        if (target == null) {
            return new Placement(column.index(), column.header(), kind, Status.UNRESOLVED, null, null, null, null, 0,
                    "У журналі немає такого стовпця: створіть його або оберіть інший.");
        }
        return new Placement(column.index(), column.header(), kind, Status.RULES, target.id(), null, target.date(),
                null, written != null ? 1.0 : 0.8, null);
    }

    private static Placement skipped(SheetLayout.Column column, Kind kind, String note) {
        return new Placement(column.index(), column.header(), kind, Status.SKIPPED, null, column.date(), null, null,
                0, note);
    }

    /**
     * Applies the AI's answer to the unresolved columns: a LESSON answer on a free lesson of the gradebook becomes
     * {@link Status#AI}; an answer that names a lesson already taken, a lesson the gradebook does not have or a
     * column that was not asked is ignored; NAME and IGNORE answers leave the column unresolved with a note.
     */
    static List<Placement> withAdvice(List<Placement> placements, SheetsColumnAdvisor.Advice advice,
                                      List<Slot> slots) {
        Map<String, Slot> slotByKey = new HashMap<>();
        slots.forEach(slot -> slotByKey.put(slot.key(), slot));
        Set<UUID> taken = new HashSet<>();
        placements.stream().filter(Placement::placed).forEach(p -> taken.add(p.targetColumnId()));
        Map<Integer, SheetsColumnAdvisor.ColumnAdvice> byIndex = new HashMap<>();
        advice.columns().forEach(a -> byIndex.putIfAbsent(a.index(), a));
        List<Placement> result = new ArrayList<>(placements.size());
        for (Placement placement : placements) {
            SheetsColumnAdvisor.ColumnAdvice answer = byIndex.get(placement.index());
            if (placement.status() != Status.UNRESOLVED || answer == null) {
                result.add(placement);
                continue;
            }
            if (answer.kind() == SheetsColumnAdvisor.Kind.LESSON && answer.date() != null && answer.pair() != null) {
                Slot slot = slotByKey.get(answer.date() + "#" + answer.pair());
                if (slot != null && !taken.contains(slot.representative().id())) {
                    taken.add(slot.representative().id());
                    double confidence = Math.max(0, Math.min(0.9, answer.confidence()));
                    result.add(new Placement(placement.index(), placement.header(), Kind.LESSON, Status.AI,
                            slot.representative().id(), placement.sheetDate(), slot.date(), slot.pair(), confidence,
                            advice.demo() ? "Демо-ШІ: перевірте пару." : "ШІ припускає цю пару: перевірте."));
                    continue;
                }
            }
            String note = switch (answer.kind()) {
                case SEMESTER, EXAM, AVERAGE, NAME, IGNORE -> "ШІ вважає, що цей стовпець переносити не треба.";
                case CONTROL_PERIOD -> "ШІ вважає це стовпцем КП: КП журнал обчислює сам.";
                case LESSON -> placement.note();
            };
            result.add(new Placement(placement.index(), placement.header(), placement.kind(), placement.status(),
                    null, placement.sheetDate(), null, null, placement.confidence(), note));
        }
        return result;
    }
}
