package ua.vtc.rozklad.core.journal.internal.sheets;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.OptionalInt;
import java.util.Set;
import java.util.UUID;
import java.util.function.BiPredicate;
import java.util.stream.Collectors;
import ua.vtc.rozklad.core.contingent.StudentRef;
import ua.vtc.rozklad.core.journal.ColumnKind;
import ua.vtc.rozklad.core.journal.GradeScale;
import ua.vtc.rozklad.core.journal.SheetsColumnAdvisor;
import ua.vtc.rozklad.core.journal.internal.sheets.ColumnAligner.Placement;
import ua.vtc.rozklad.core.journal.internal.sheets.ColumnAligner.Stats;
import ua.vtc.rozklad.core.journal.internal.sheets.ColumnAligner.Status;
import ua.vtc.rozklad.core.journal.internal.sheets.MigrationModel.Slot;
import ua.vtc.rozklad.core.journal.internal.sheets.MigrationModel.Target;
import ua.vtc.rozklad.core.journal.internal.sheets.StudentMatcher.Level;
import ua.vtc.rozklad.core.journal.internal.sheets.StudentMatcher.Match;

/**
 * The pure part of the Sheets journal migration (A-01): finds the journal in the workbook, places its columns
 * ({@link ColumnAligner}), matches its students ({@link StudentMatcher}) and turns the cells into writes for the
 * gradebook, with the reason every skipped cell is skipped. No database, no Spring: the service hands in a
 * {@link Context} read from the gradebook and runs the writes through the journal's batch.
 */
final class MigrationPlanner {

    /** Distinct values per column shown to the AI. */
    static final int SAMPLE_VALUES = 6;

    /**
     * What the planner needs to know about the gradebook.
     *
     * @param targets    every column of the gradebook
     * @param roster     the students of the group over the semester
     * @param member     whether the student is in the group on the date
     * @param subgroupOf the student's subgroup of the discipline on the date (empty: none)
     * @param marks      the caller's active mark codes ({@code strip().toLowerCase()})
     * @param existing   the gradebook's cells by {@link #key}
     */
    record Context(UUID groupId, LocalDate semesterStart, LocalDate semesterEnd, LocalDate today, GradeScale scale,
                   List<Target> targets, List<StudentRef> roster, BiPredicate<UUID, LocalDate> member,
                   SubgroupResolver subgroupOf, Set<String> marks, Map<String, Existing> existing) {

        Context {
            targets = List.copyOf(targets);
            roster = List.copyOf(roster);
            marks = Set.copyOf(marks);
            existing = Map.copyOf(existing);
        }

        List<Slot> slots() {
            Map<String, List<Target>> byKey = new HashMap<>();
            targets.stream().filter(t -> t.kind() == ColumnKind.LESSON && t.date() != null && t.pair() != null)
                    .filter(Target::writable)
                    .forEach(t -> byKey.computeIfAbsent(t.date() + "#" + t.pair(), k -> new ArrayList<>()).add(t));
            return byKey.values().stream()
                    .map(columns -> {
                        columns.sort(Target.ORDER);
                        Target first = columns.getFirst();
                        return new Slot(first.date(), first.pair(), first.lessonKind(), columns);
                    })
                    .sorted(Comparator.comparing(Slot::date).thenComparingInt(Slot::pair))
                    .toList();
        }

        List<Target> ownColumns() {
            return targets.stream().filter(t -> t.kind() != ColumnKind.LESSON && t.writable()).toList();
        }

        Optional<Target> target(UUID id) {
            return targets.stream().filter(t -> t.id().equals(id)).findFirst();
        }
    }

    /** A student's subgroup of the gradebook's discipline on a date. */
    @FunctionalInterface
    interface SubgroupResolver {
        OptionalInt resolve(UUID studentId, LocalDate date);
    }

    /** A stored cell: its values and version (the undo checks the version). */
    record Existing(Integer grade, String markCode, boolean hasOtherValues, long version) {

        boolean sameAs(CellValues.Value value) {
            return !hasOtherValues && Objects.equals(grade, value.grade()) && Objects.equals(markCode,
                    value.markCode());
        }
    }

    /** The journal found in the sheet with its first placements, student matches and column statistics. */
    record Analysis(SheetsWorkbook.Sheet sheet, SheetLayout layout, List<Placement> placements, List<Match> matches,
                    Map<Integer, Stats> stats) {

        Analysis {
            placements = List.copyOf(placements);
            matches = List.copyOf(matches);
            stats = Map.copyOf(stats);
        }

        Analysis withPlacements(List<Placement> next) {
            return new Analysis(sheet, layout, next, matches, stats);
        }

        List<Placement> unresolved() {
            return placements.stream().filter(p -> p.status() == Status.UNRESOLVED).toList();
        }
    }

    /** One write: from the sheet cell (1-based row, 0-based column) into a gradebook cell. */
    record Cell(int row, int index, UUID columnId, UUID studentId, Integer grade, String markCode,
                boolean overwrite) {
    }

    /** Why a filled sheet cell is not written (counts per reason, shown in the preview and stored as metrics). */
    enum Skip {
        /** Neither a grade on the scale nor a known mark. */
        INVALID,
        /** The gradebook already holds the same value. */
        UNCHANGED,
        /** The gradebook holds another value and the teacher did not ask to overwrite. */
        KEPT_EXISTING,
        /** The student was not in the group on the lesson's date. */
        NOT_MEMBER,
        /** The lesson belongs to another subgroup. */
        OTHER_SUBGROUP,
        /** The lesson has not happened yet. */
        NOT_STARTED,
        /** A merged duplicate row disagreed with the first row. */
        DUPLICATE_CONFLICT
    }

    /** The cells to write and the skipped ones with their reason. */
    record CellPlan(List<Cell> writes, Map<Skip, Integer> skipped, Map<String, CellState> states, int grades,
                    int marks) {

        CellPlan {
            writes = List.copyOf(writes);
            skipped = Map.copyOf(skipped);
            states = Map.copyOf(states);
        }

        int overwrites() {
            return (int) writes.stream().filter(Cell::overwrite).count();
        }
    }

    /** How a sheet cell shows in the tinted preview. */
    enum CellState {
        NEW, OVERWRITE, SAME, KEPT, INVALID, SKIPPED
    }

    private MigrationPlanner() {
    }

    /**
     * Finds the journal: the named sheet, or the sheet whose header has the most dates of the semester.
     *
     * @throws SheetsImportException 422 {@code SHEETS_LAYOUT_NOT_FOUND}
     */
    static Analysis analyse(SheetsWorkbook workbook, String sheetName, Context context, ColumnAligner.Mode mode) {
        SheetsWorkbook.Sheet chosen = null;
        SheetLayout layout = null;
        for (SheetsWorkbook.Sheet sheet : workbook.sheets()) {
            if (sheetName != null && !sheetName.equals(sheet.name())) {
                continue;
            }
            Optional<SheetLayout> found = SheetLayout.detect(sheet, context.semesterStart(), context.semesterEnd());
            if (found.isPresent() && (layout == null || score(found.get()) > score(layout))) {
                chosen = sheet;
                layout = found.get();
            }
        }
        if (layout == null) {
            throw SheetsImportException.layoutNotFound(sheetName != null && workbook.sheets().stream()
                    .noneMatch(s -> s.name().equals(sheetName))
                    ? "У файлі немає аркуша «%s».".formatted(sheetName)
                    : "Не знайдено аркуша зі стовпцем студентів і датами занять цього семестру. Перевірте, що це "
                    + "журнал потрібної дисципліни, а дати в заголовку стоять у рядку над студентами.");
        }
        Map<Integer, Stats> stats = stats(chosen, layout, context);
        List<Placement> placements = ColumnAligner.align(layout.columns(), context.slots(), context.ownColumns(),
                stats, mode);
        List<Match> matches = StudentMatcher.match(layout.rows(), context.roster());
        return new Analysis(chosen, layout, placements, matches, stats);
    }

    private static long score(SheetLayout layout) {
        return layout.datedColumns() * 1000 + layout.rows().size();
    }

    private static Map<Integer, Stats> stats(SheetsWorkbook.Sheet sheet, SheetLayout layout, Context context) {
        Map<Integer, Stats> stats = new HashMap<>();
        for (SheetLayout.Column column : layout.columns()) {
            int filled = 0;
            int gradeLike = 0;
            for (SheetLayout.StudentRow row : layout.rows()) {
                String value = sheet.cell(row.row(), column.index());
                if (!value.isEmpty()) {
                    filled++;
                    if (CellValues.read(value, context.scale(), context.marks()).kind() != CellValues.Kind.INVALID
                            || CellValues.sample(value)) {
                        gradeLike++;
                    }
                }
            }
            stats.put(column.index(), new Stats(filled, gradeLike));
        }
        return stats;
    }

    /** The AI request for the unresolved columns: headers, counts and sample values only; empty when none. */
    static Optional<SheetsColumnAdvisor.Request> adviceRequest(Analysis analysis, Context context) {
        List<Placement> unresolved = analysis.unresolved();
        if (unresolved.isEmpty()) {
            return Optional.empty();
        }
        List<SheetsColumnAdvisor.ColumnSample> samples = new ArrayList<>();
        for (Placement placement : unresolved) {
            List<String> values = analysis.layout().rows().stream()
                    .map(row -> analysis.sheet().cell(row.row(), placement.index()))
                    .filter(CellValues::sample)
                    .map(String::strip)
                    .distinct()
                    .limit(SAMPLE_VALUES)
                    .toList();
            samples.add(new SheetsColumnAdvisor.ColumnSample(placement.index(), placement.header(),
                    analysis.stats().getOrDefault(placement.index(), new Stats(0, 0)).filled(), values));
        }
        List<SheetsColumnAdvisor.Lesson> lessons = context.slots().stream()
                .map(slot -> new SheetsColumnAdvisor.Lesson(slot.date(), slot.pair())).toList();
        return Optional.of(new SheetsColumnAdvisor.Request(samples, lessons, context.groupId(),
                context.semesterStart(), context.semesterEnd()));
    }

    /** Sheet row (1-based) → student: the sure matches; fuzzy and unmatched rows only when confirmed. */
    static Map<Integer, UUID> defaultStudents(List<Match> matches) {
        Map<Integer, UUID> students = new HashMap<>();
        for (Match match : matches) {
            if (match.studentId() != null && match.mergedInto() == null
                    && (match.level() == Level.EXACT || match.level() == Level.NORMALISED)) {
                students.put(match.row() + 1, match.studentId());
            }
        }
        return students;
    }

    /**
     * The writes for the placed columns and the assigned students. Merged duplicate rows add their values where the
     * first row is empty. A lesson with subgroup columns writes each student into the column of their subgroup.
     *
     * @param students sheet row (1-based) → student
     */
    static CellPlan cells(Analysis analysis, List<Placement> placements, Map<Integer, UUID> students,
                          boolean overwrite, Context context) {
        Map<UUID, Integer> rowOfStudent = new HashMap<>();
        students.forEach((row, student) -> rowOfStudent.merge(student, row, Math::min));
        Map<Integer, List<Integer>> mergedRows = new HashMap<>();
        for (Match match : analysis.matches()) {
            if (match.mergedInto() != null && match.studentId() != null
                    && Objects.equals(students.get(match.mergedInto() + 1), match.studentId())
                    && !students.containsKey(match.row() + 1)) {
                mergedRows.computeIfAbsent(match.mergedInto() + 1, k -> new ArrayList<>()).add(match.row() + 1);
            }
        }
        Map<String, Slot> slotByColumn = new HashMap<>();
        for (Slot slot : context.slots()) {
            slot.columns().forEach(column -> slotByColumn.put(column.id().toString(), slot));
        }
        Map<Skip, Integer> skipped = new java.util.EnumMap<>(Skip.class);
        Map<String, CellState> states = new HashMap<>();
        List<Cell> writes = new ArrayList<>();
        int grades = 0;
        int marks = 0;
        SheetsWorkbook.Sheet sheet = analysis.sheet();
        for (Placement placement : placements) {
            if (!placement.placed()) {
                continue;
            }
            Target target = context.target(placement.targetColumnId()).orElse(null);
            if (target == null) {
                continue;
            }
            Slot slot = slotByColumn.get(target.id().toString());
            for (Map.Entry<UUID, Integer> entry : rowOfStudent.entrySet()) {
                UUID studentId = entry.getKey();
                int row = entry.getValue();
                String raw = sheet.cell(row - 1, placement.index());
                int sourceRow = row;
                if (raw.isEmpty()) {
                    for (int other : mergedRows.getOrDefault(row, List.of())) {
                        String value = sheet.cell(other - 1, placement.index());
                        if (!value.isEmpty()) {
                            raw = value;
                            sourceRow = other;
                            break;
                        }
                    }
                } else {
                    for (int other : mergedRows.getOrDefault(row, List.of())) {
                        String value = sheet.cell(other - 1, placement.index());
                        if (!value.isEmpty() && !value.strip().equalsIgnoreCase(raw.strip())) {
                            skipped.merge(Skip.DUPLICATE_CONFLICT, 1, Integer::sum);
                            states.put(stateKey(other, placement.index()), CellState.SKIPPED);
                        }
                    }
                }
                if (raw.isEmpty()) {
                    continue;
                }
                String stateKey = stateKey(sourceRow, placement.index());
                CellValues.Value value = CellValues.read(raw, context.scale(), context.marks());
                if (value.kind() == CellValues.Kind.INVALID) {
                    skip(skipped, states, stateKey, Skip.INVALID, CellState.INVALID);
                    continue;
                }
                LocalDate date = target.date();
                Target column = target;
                if (slot != null) {
                    if (slot.date().isAfter(context.today())) {
                        skip(skipped, states, stateKey, Skip.NOT_STARTED, CellState.SKIPPED);
                        continue;
                    }
                    if (!context.member().test(studentId, slot.date())) {
                        skip(skipped, states, stateKey, Skip.NOT_MEMBER, CellState.SKIPPED);
                        continue;
                    }
                    column = columnFor(slot, studentId, context);
                    if (column == null) {
                        skip(skipped, states, stateKey, Skip.OTHER_SUBGROUP, CellState.SKIPPED);
                        continue;
                    }
                } else if (date != null && !context.member().test(studentId, date)) {
                    skip(skipped, states, stateKey, Skip.NOT_MEMBER, CellState.SKIPPED);
                    continue;
                } else if (target.subgroup() > 0 && !Objects.equals(context.subgroupOf()
                        .resolve(studentId, date == null ? context.today() : date), OptionalInt.of(target.subgroup()))) {
                    skip(skipped, states, stateKey, Skip.OTHER_SUBGROUP, CellState.SKIPPED);
                    continue;
                }
                Existing existing = context.existing().get(key(column.id(), studentId));
                if (existing != null && existing.sameAs(value)) {
                    skip(skipped, states, stateKey, Skip.UNCHANGED, CellState.SAME);
                    continue;
                }
                if (existing != null && !overwrite) {
                    skip(skipped, states, stateKey, Skip.KEPT_EXISTING, CellState.KEPT);
                    continue;
                }
                writes.add(new Cell(sourceRow, placement.index(), column.id(), studentId, value.grade(),
                        value.markCode(), existing != null));
                states.put(stateKey, existing != null ? CellState.OVERWRITE : CellState.NEW);
                if (value.kind() == CellValues.Kind.GRADE) {
                    grades++;
                } else {
                    marks++;
                }
            }
        }
        return new CellPlan(writes, skipped, states, grades, marks);
    }

    /** The slot's column for the student: the whole group's, otherwise the student's subgroup's. */
    private static Target columnFor(Slot slot, UUID studentId, Context context) {
        for (Target column : slot.columns()) {
            if (column.subgroup() == 0) {
                return column;
            }
        }
        OptionalInt subgroup = context.subgroupOf().resolve(studentId, slot.date());
        if (subgroup.isEmpty()) {
            return null;
        }
        return slot.columns().stream().filter(c -> c.subgroup() == subgroup.getAsInt()).findFirst().orElse(null);
    }

    private static void skip(Map<Skip, Integer> skipped, Map<String, CellState> states, String key, Skip reason,
                             CellState state) {
        skipped.merge(reason, 1, Integer::sum);
        states.put(key, state);
    }

    static String stateKey(int row, int index) {
        return row + ":" + index;
    }

    static String key(UUID columnId, UUID studentId) {
        return columnId + ":" + studentId;
    }

    /** Counts for the log line and the stored metrics (no names, no values). */
    static Map<String, Object> metrics(Analysis analysis, CellPlan plan, String aiMode, int aiAsked, int aiPlaced) {
        Map<String, Long> byStatus = analysis.placements().stream()
                .collect(Collectors.groupingBy(p -> p.status().name(), Collectors.counting()));
        Map<String, Long> byLevel = analysis.matches().stream()
                .collect(Collectors.groupingBy(m -> m.level().name(), Collectors.counting()));
        Map<String, Object> metrics = new java.util.LinkedHashMap<>();
        metrics.put("columns", analysis.placements().size());
        metrics.put("columnsByStatus", byStatus);
        metrics.put("rows", analysis.matches().size());
        metrics.put("rowsByMatch", byLevel);
        metrics.put("mergedRows", analysis.matches().stream().filter(m -> m.mergedInto() != null).count());
        metrics.put("cells", plan.writes().size());
        metrics.put("grades", plan.grades());
        metrics.put("marks", plan.marks());
        metrics.put("skipped", plan.skipped());
        metrics.put("aiMode", aiMode);
        metrics.put("aiAsked", aiAsked);
        metrics.put("aiPlaced", aiPlaced);
        return metrics;
    }
}
