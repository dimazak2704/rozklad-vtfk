package ua.vtc.rozklad.core.journal.internal.controlperiod;

import java.math.BigDecimal;
import java.math.MathContext;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import ua.vtc.rozklad.core.journal.ColumnKind;
import ua.vtc.rozklad.core.journal.ColumnState;
import ua.vtc.rozklad.core.journal.ControlPeriodStatus;
import ua.vtc.rozklad.core.journal.MarkAverageMode;

/**
 * Pure rules of a control period (КП) value (PHASE-1-JOURNAL §11.7, lane 1-1a). Two steps:
 * <ol>
 *   <li>{@link #sources}: which columns of the gradebook the КП averages. PERIOD_AUTO takes every column dated
 *       inside the period whose kind is included and that counts in averages; the teacher may untick any of them
 *       and tick other columns. EXPLICIT takes only the ticked ones. Control period columns and hidden columns never
 *       count; an orphaned pair still does (its grades stay, as in the row average).</li>
 *   <li>{@link #compute}: one student's value. A grade counts as itself; a mark alone counts by its mode (IGNORE
 *       not at all, so «н» is skipped; ZERO as 0, «на»; VALUE as its value), as in {@code GradeAverages}. Fewer
 *       counted values than {@code minGrades} give «н/а — замало оцінок»; none give no value. The mean is rounded
 *       once, from the exact fraction, to {@code decimals} with the configured rounding. An override wins.</li>
 * </ol>
 */
public final class ControlPeriodCalculator {

    /** Decimals of the shown average («4,25»); the value itself is rounded from the exact mean. */
    public static final int AVERAGE_DECIMALS = 2;
    private static final MathContext EXACT = new MathContext(20, RoundingMode.HALF_EVEN);

    private ControlPeriodCalculator() {
    }

    /** Why a column is not a source of the КП. */
    public enum Exclusion {
        /** Another control period. */
        CONTROL_PERIOD,
        /** The semester final or the exam (lane 3-1a): they are computed from the КП, never a source of one. */
        FINAL,
        HIDDEN,
        /** PERIOD_AUTO: dated outside the period. */
        OUTSIDE_PERIOD,
        /** PERIOD_AUTO: its kind is not included. */
        KIND_EXCLUDED,
        /** PERIOD_AUTO: the column does not count in averages. */
        NOT_COUNTED,
        /** The teacher unticked it. */
        UNTICKED,
        /** EXPLICIT: not ticked. */
        NOT_TICKED
    }

    /** Why a student's cell in a source column adds nothing. */
    public enum Skip {
        /** A mark that does not count (IGNORE), such as «н». */
        MARK_IGNORED,
        /** A comment or a label only. */
        NO_VALUE
    }

    /** A column of the gradebook as the КП sees it. */
    public record Column(UUID id, ColumnKind kind, ColumnState state, LocalDate date, boolean countsInAverage) {

        public Column {
            Objects.requireNonNull(id, "id");
            Objects.requireNonNull(kind, "kind");
            Objects.requireNonNull(state, "state");
            Objects.requireNonNull(date, "date");
        }
    }

    /**
     * A student's cell.
     *
     * @param markMode  the mark's mode, {@code null} without a mark
     * @param markValue the mark's value (VALUE)
     */
    public record Cell(Integer grade, MarkAverageMode markMode, BigDecimal markValue) {
    }

    /** The source columns in the order given, and the columns left out with why. */
    public record Sources(List<Column> included, Map<UUID, Exclusion> excluded) {

        public Sources {
            included = List.copyOf(included);
            excluded = java.util.Collections.unmodifiableMap(new LinkedHashMap<>(excluded));
        }

        public boolean includes(UUID columnId) {
            return included.stream().anyMatch(column -> column.id().equals(columnId));
        }
    }

    /** A counted cell: the column and what it added. */
    public record Used(UUID columnId, BigDecimal value) {
    }

    /** A cell of a source column that added nothing. */
    public record Skipped(UUID columnId, Skip reason) {
    }

    /** A hand-set value: the grade and why ({@code reason} {@code null} only for data written before 1-1a). */
    public record Override(int grade, String reason) {
    }

    /**
     * One student's КП.
     *
     * @param value    what the КП shows: the override, else the computed value ({@code null}: none or «н/а»)
     * @param computed the rounded mean ({@code null} with too few or no values), also under an override
     * @param average  the mean to {@link #AVERAGE_DECIMALS} half up, for the breakdown («(5+4+3+4)/4 = 4,00»);
     *                 {@code null} without values
     */
    public record Result(ControlPeriodStatus status, BigDecimal value, BigDecimal computed, BigDecimal average,
                         List<Used> used, List<Skipped> skipped, String overrideReason) {

        public Result {
            Objects.requireNonNull(status, "status");
            used = List.copyOf(used);
            skipped = List.copyOf(skipped);
        }

        public boolean overridden() {
            return status == ControlPeriodStatus.OVERRIDDEN;
        }
    }

    /** The source columns of the КП among {@code columns} (in their order). */
    public static Sources sources(ControlPeriodSettings settings, List<Column> columns) {
        List<Column> included = new ArrayList<>();
        Map<UUID, Exclusion> excluded = new LinkedHashMap<>();
        for (Column column : columns) {
            Exclusion why = exclusion(settings, column);
            if (why == null) {
                included.add(column);
            } else {
                excluded.put(column.id(), why);
            }
        }
        return new Sources(included, excluded);
    }

    private static Exclusion exclusion(ControlPeriodSettings settings, Column column) {
        if (column.kind() == ColumnKind.CONTROL_PERIOD) {
            return Exclusion.CONTROL_PERIOD;
        }
        if (column.kind() == ColumnKind.SEMESTER_FINAL || column.kind() == ColumnKind.EXAM) {
            return Exclusion.FINAL;
        }
        if (column.state() == ColumnState.HIDDEN) {
            return Exclusion.HIDDEN;
        }
        Boolean ticked = settings.marked().get(column.id());
        if (settings.mode() == SourceMode.EXPLICIT) {
            return Boolean.TRUE.equals(ticked) ? null : Exclusion.NOT_TICKED;
        }
        if (ticked != null) {
            return ticked ? null : Exclusion.UNTICKED;
        }
        if (column.date().isBefore(settings.startsOn()) || column.date().isAfter(settings.endsOn())) {
            return Exclusion.OUTSIDE_PERIOD;
        }
        if (!settings.includeKinds().contains(column.kind())) {
            return Exclusion.KIND_EXCLUDED;
        }
        return column.countsInAverage() ? null : Exclusion.NOT_COUNTED;
    }

    /**
     * One student's value over the sources.
     *
     * @param cells    the student's cells by column id (cells of other columns are ignored)
     * @param override the hand-set value, {@code null} without one
     */
    public static Result compute(ControlPeriodSettings settings, Sources sources, Map<UUID, Cell> cells,
                                 Override override) {
        List<Used> used = new ArrayList<>();
        List<Skipped> skipped = new ArrayList<>();
        BigDecimal sum = BigDecimal.ZERO;
        for (Column column : sources.included()) {
            Cell cell = cells.get(column.id());
            if (cell == null) {
                continue;
            }
            BigDecimal value = valueOf(cell);
            if (value == null) {
                skipped.add(new Skipped(column.id(), cell.markMode() == MarkAverageMode.IGNORE
                        ? Skip.MARK_IGNORED : Skip.NO_VALUE));
                continue;
            }
            used.add(new Used(column.id(), value));
            sum = sum.add(value);
        }
        BigDecimal average = null;
        BigDecimal computed = null;
        ControlPeriodStatus status;
        if (used.isEmpty()) {
            status = ControlPeriodStatus.NO_GRADES;
        } else {
            BigDecimal mean = sum.divide(BigDecimal.valueOf(used.size()), EXACT);
            average = mean.setScale(AVERAGE_DECIMALS, RoundingMode.HALF_UP);
            if (used.size() < settings.minGrades()) {
                status = ControlPeriodStatus.TOO_FEW_GRADES;
            } else {
                status = ControlPeriodStatus.COMPUTED;
                computed = mean.setScale(settings.decimals(), settings.rounding().mode());
            }
        }
        if (override != null) {
            return new Result(ControlPeriodStatus.OVERRIDDEN, BigDecimal.valueOf(override.grade()), computed,
                    average, used, skipped, override.reason());
        }
        return new Result(status, computed, computed, average, used, skipped, null);
    }

    /** What a cell adds: the grade, or the mark's value by its mode; {@code null}: nothing. */
    static BigDecimal valueOf(Cell cell) {
        if (cell.grade() != null) {
            return BigDecimal.valueOf(cell.grade());
        }
        if (cell.markMode() == null) {
            return null;
        }
        return switch (cell.markMode()) {
            case IGNORE -> null;
            case ZERO -> BigDecimal.ZERO;
            case VALUE -> cell.markValue();
        };
    }
}
