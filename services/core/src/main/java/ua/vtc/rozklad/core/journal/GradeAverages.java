package ua.vtc.rozklad.core.journal;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.util.Collection;
import java.util.Comparator;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;

/**
 * How the journal summarises a student's cells in one gradebook (the server side of the row average; the web's
 * client-side summary follows the same rules, fixed by {@code testdata/journal-averages.json}):
 * <ul>
 *   <li>only columns with {@code counts_in_average} that are not HIDDEN and not a system column (a control period
 *       (КП), the semester final, the exam) count; an
 *       orphaned pair still counts (the teacher sees and keeps its cells);</li>
 *   <li>a grade counts as itself, whatever mark stands next to it («5 в» is 5);</li>
 *   <li>a mark without a grade counts by its {@link MarkAverageMode}: IGNORE not at all, ZERO as 0 («на»), VALUE as
 *       its numeric value;</li>
 *   <li>the average is the mean of what counts, two decimals HALF_UP, none when nothing counts;</li>
 *   <li>{@code twos}: unsatisfactory grades in counting columns, at most {@link GradeScale#unsatisfactoryMax()} of
 *       the gradebook's scale ({@link #UNSATISFACTORY_MAX} on the college's 5-point scale);
 *       {@code notCertified}: cells with the builtin «на» in counting columns;</li>
 *   <li>the last control period is the grade of the КП cell with the latest date (then position).</li>
 * </ul>
 */
public final class GradeAverages {

    /** The builtin «на» (not certified) mark of {@code V2_200}. */
    public static final UUID NOT_CERTIFIED_MARK = UUID.fromString("b1000000-0000-4000-8000-000000000003");

    /** Grades at or below this are unsatisfactory («двійки») on the college's 5-point scale. */
    public static final int UNSATISFACTORY_MAX = 2;

    /** Decimals of the average. */
    public static final int SCALE = 2;

    private GradeAverages() {
    }

    /**
     * Summarises the cells of one student in one gradebook.
     *
     * @return the average ({@code null} without counted values), the counted cells, the last КП value, twos and
     *         «на» cells
     */
    public static Summary summarize(Collection<Cell> cells) {
        return summarize(cells, GradeScale.FIVE);
    }

    /** {@link #summarize(Collection)} in the gradebook's scale: what counts as unsatisfactory follows it. */
    public static Summary summarize(Collection<Cell> cells, GradeScale scale) {
        Objects.requireNonNull(scale, "scale");
        BigDecimal sum = BigDecimal.ZERO;
        int counted = 0;
        int twos = 0;
        int notCertified = 0;
        for (Cell cell : cells) {
            if (!counts(cell)) {
                continue;
            }
            Optional<BigDecimal> value = averageValue(cell);
            if (value.isPresent()) {
                sum = sum.add(value.get());
                counted++;
            }
            if (cell.grade() != null && cell.grade() <= scale.unsatisfactoryMax()) {
                twos++;
            }
            if (NOT_CERTIFIED_MARK.equals(cell.markId())) {
                notCertified++;
            }
        }
        BigDecimal average = counted == 0 ? null
                : sum.divide(BigDecimal.valueOf(counted), SCALE, RoundingMode.HALF_UP);
        return new Summary(average, counted, lastControlPeriod(cells), twos, notCertified);
    }

    /** The column takes part in the average: counts, not hidden, not a control period, a final or an exam. */
    public static boolean counts(Cell cell) {
        return cell.countsInAverage() && cell.state() != ColumnState.HIDDEN && !cell.kind().system();
    }

    /** What the cell adds to the average, column rules aside: the grade, or the mark's value; empty: nothing. */
    public static Optional<BigDecimal> averageValue(Cell cell) {
        if (cell.grade() != null) {
            return Optional.of(BigDecimal.valueOf(cell.grade()));
        }
        if (cell.markId() == null || cell.markMode() == null) {
            return Optional.empty();
        }
        return switch (cell.markMode()) {
            case IGNORE -> Optional.empty();
            case ZERO -> Optional.of(BigDecimal.ZERO);
            case VALUE -> Optional.ofNullable(cell.markValue());
        };
    }

    private static BigDecimal lastControlPeriod(Collection<Cell> cells) {
        return cells.stream()
                .filter(cell -> cell.kind() == ColumnKind.CONTROL_PERIOD && cell.state() != ColumnState.HIDDEN
                        && cell.grade() != null && cell.date() != null)
                .max(Comparator.comparing(Cell::date).thenComparingInt(Cell::position))
                .map(cell -> BigDecimal.valueOf(cell.grade()))
                .orElse(null);
    }

    /**
     * One cell with what its column and mark say about averaging.
     *
     * @param date      the column's date (the pair's, or an own column's anchor)
     * @param markMode  the mark's average mode; {@code null} without a mark
     * @param markValue the mark's numeric value (VALUE only)
     */
    public record Cell(ColumnKind kind, ColumnState state, boolean countsInAverage, LocalDate date, int position,
                       Integer grade, UUID markId, MarkAverageMode markMode, BigDecimal markValue) {

        public Cell {
            Objects.requireNonNull(kind, "kind");
            Objects.requireNonNull(state, "state");
        }
    }

    /** The summary of {@link #summarize}. */
    public record Summary(BigDecimal average, int gradedCount, BigDecimal lastControlPeriod, int twos,
                          int notCertified) {
    }
}
