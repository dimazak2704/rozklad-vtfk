package ua.vtc.rozklad.core.journal.internal.finals;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import ua.vtc.rozklad.core.journal.ColumnKind;
import ua.vtc.rozklad.core.journal.ColumnState;
import ua.vtc.rozklad.core.journal.ControlPeriodStatus;
import ua.vtc.rozklad.core.journal.GradeAverages;
import ua.vtc.rozklad.core.journal.MarkAverageMode;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodCalculator;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodGrid;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodGrid.Computed;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodGrid.StoredConfigView;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodStore.StoredConfig;
import ua.vtc.rozklad.core.journal.internal.finals.FinalCalculator.Book;
import ua.vtc.rozklad.core.journal.internal.finals.FinalCalculator.Cell;
import ua.vtc.rozklad.core.journal.internal.finals.FinalCalculator.Kp;
import ua.vtc.rozklad.core.journal.internal.finals.FinalCalculator.KpValue;
import ua.vtc.rozklad.core.journal.internal.finals.FinalCalculator.Result;
import ua.vtc.rozklad.core.journal.internal.finals.FinalCalculator.Retake;
import ua.vtc.rozklad.core.journal.internal.finals.FinalCalculator.Student;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsStore.BookRow;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsStore.DebtRow;

/**
 * The finals of one gradebook from what its readers already hold (J-03): its columns and cells as the КП sources see
 * them, its КП configurations, its finals' state ({@link BookRow}) and the students to compute. The gradebook read,
 * the finals endpoint, the close and {@code JournalFinals} all go through here, so they agree. Pure.
 */
public final class FinalsAssembler {

    private FinalsAssembler() {
    }

    /**
     * The finals of a gradebook.
     *
     * @param finalColumnId the SEMESTER_FINAL column ({@code null}: not made yet)
     * @param examColumnId  the EXAM column ({@code null}: none)
     * @param results       by student id, in the order of the students given
     */
    public record Sheet(BookRow book, Book rules, UUID finalColumnId, UUID examColumnId,
                        Map<UUID, Result> results) {

        public Sheet {
            results = java.util.Collections.unmodifiableMap(new LinkedHashMap<>(results));
        }
    }

    /**
     * Computes the finals of the students.
     *
     * @param columns  every column of the gradebook (the КП sources, the КП, the exam and the final)
     * @param entries  every stored cell of the gradebook with its mark's average mode
     * @param configs  the configurations of its КП columns
     * @param students the students to compute, in the order of the result
     */
    public static Sheet compute(BookRow book, List<ControlPeriodCalculator.Column> columns,
                                Collection<ControlPeriodGrid.Entry> entries, Collection<StoredConfig> configs,
                                List<UUID> students) {
        Objects.requireNonNull(book, "book");
        Map<UUID, ControlPeriodCalculator.Column> columnById = new HashMap<>();
        columns.forEach(column -> columnById.put(column.id(), column));
        UUID finalColumn = first(columns, ColumnKind.SEMESTER_FINAL);
        UUID examColumn = first(columns, ColumnKind.EXAM);

        List<StoredConfig> visible = configs.stream()
                .filter(config -> {
                    ControlPeriodCalculator.Column column = columnById.get(config.columnId());
                    return column != null && column.state() != ColumnState.HIDDEN;
                })
                .sorted(Comparator.comparingInt(StoredConfig::number)
                        .thenComparing(config -> config.settings().endsOn()))
                .toList();
        List<Kp> kps = visible.stream().map(config -> new Kp(config.number(), config.columnId())).toList();
        Book rules = new Book(book.control(), book.formula(), book.scale(), kps, examColumn);

        Set<UUID> wanted = Set.copyOf(students);
        Map<UUID, Computed> grid = ControlPeriodGrid.compute(visible.stream().map(StoredConfigView::of).toList(),
                columns, entries, wanted);
        Map<UUID, Map<UUID, KpValue>> kpValues = new HashMap<>();
        grid.forEach((columnId, computed) -> computed.results().forEach((studentId, result) ->
                kpValues.computeIfAbsent(studentId, id -> new HashMap<>()).put(columnId,
                        new KpValue(result.value(), result.status() == ControlPeriodStatus.TOO_FEW_GRADES,
                                false))));
        Set<UUID> kpColumns = kps.stream().map(Kp::columnId).collect(Collectors.toSet());

        Map<UUID, Cell> exams = new HashMap<>();
        Map<UUID, Cell> finals = new HashMap<>();
        Map<UUID, BigDecimal[]> sums = new HashMap<>();
        for (ControlPeriodGrid.Entry entry : entries) {
            if (!wanted.contains(entry.studentId())) {
                continue;
            }
            Cell cell = new Cell(entry.grade(), entry.markMode(), entry.markValue(), entry.overrideReason());
            if (entry.columnId().equals(examColumn)) {
                exams.put(entry.studentId(), cell);
            } else if (entry.columnId().equals(finalColumn)) {
                finals.put(entry.studentId(), cell);
            } else if (kpColumns.contains(entry.columnId()) && entry.grade() == null
                    && entry.markMode() == MarkAverageMode.ZERO) {
                // «на» у клітинці КП: КП = 0, його вага лишається
                kpValues.computeIfAbsent(entry.studentId(), id -> new HashMap<>())
                        .put(entry.columnId(), new KpValue(null, false, true));
            }
            ControlPeriodCalculator.Column column = columnById.get(entry.columnId());
            BigDecimal value = column == null || !counts(column) ? null : averageValue(entry);
            if (value != null) {
                BigDecimal[] sum = sums.computeIfAbsent(entry.studentId(),
                        id -> new BigDecimal[] {BigDecimal.ZERO, BigDecimal.ZERO});
                sum[0] = sum[0].add(value);
                sum[1] = sum[1].add(BigDecimal.ONE);
            }
        }

        Map<UUID, DebtRow> debts = book.debtsByStudent();
        Map<UUID, Result> results = new LinkedHashMap<>();
        for (UUID studentId : students) {
            BigDecimal[] sum = sums.get(studentId);
            BigDecimal average = sum == null ? null
                    : sum[0].divide(sum[1], GradeAverages.SCALE, RoundingMode.HALF_UP);
            DebtRow debt = debts.get(studentId);
            Retake retake = debt != null && debt.liquidated()
                    ? new Retake(debt.liquidatedGrade(), debt.liquidatedOn(), debt.gradeAtClose()) : null;
            results.put(studentId, FinalCalculator.compute(rules, new Student(
                    kpValues.getOrDefault(studentId, Map.of()), exams.get(studentId), average,
                    finals.get(studentId), retake)));
        }
        return new Sheet(book, rules, finalColumn, examColumn, results);
    }

    /** The column takes part in the row average ({@link GradeAverages#counts}). */
    private static boolean counts(ControlPeriodCalculator.Column column) {
        return GradeAverages.counts(new GradeAverages.Cell(column.kind(), column.state(), column.countsInAverage(),
                column.date(), 0, null, null, null, null));
    }

    /** What the cell adds to the row average: the grade, else the mark's value by its mode. */
    private static BigDecimal averageValue(ControlPeriodGrid.Entry entry) {
        if (entry.grade() != null) {
            return BigDecimal.valueOf(entry.grade());
        }
        if (entry.markMode() == null) {
            return null;
        }
        return switch (entry.markMode()) {
            case IGNORE -> null;
            case ZERO -> BigDecimal.ZERO;
            case VALUE -> entry.markValue();
        };
    }

    private static UUID first(List<ControlPeriodCalculator.Column> columns, ColumnKind kind) {
        return columns.stream().filter(column -> column.kind() == kind).map(ControlPeriodCalculator.Column::id)
                .findFirst().orElse(null);
    }
}
