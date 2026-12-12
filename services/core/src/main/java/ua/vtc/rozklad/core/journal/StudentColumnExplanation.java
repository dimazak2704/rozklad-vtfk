package ua.vtc.rozklad.core.journal;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import ua.vtc.rozklad.contracts.LessonKind;
import ua.vtc.rozklad.core.journal.StudentGradebookEntries.Cell;
import ua.vtc.rozklad.core.journal.StudentGradebookEntries.Column;
import ua.vtc.rozklad.core.journal.StudentGradebookEntries.Mark;

/**
 * «Як вийшла оцінка» for one column the student sees ({@link StudentJournalQueries#explain}, S-05): the student's own
 * cell after the visibility rules, how it enters the semester average and, for a control period (КП), the whole
 * computation — sources, rounding, the minimum of grades and a hand-set value with its reason — the same numbers as
 * the teacher's computation dialog. Only the student's own cells are named; no other student and no person's name.
 *
 * @param cell          the student's cell ({@code null}: empty, or nothing in it the student may see)
 * @param mark          the cell's mark with its legend ({@code null} without one)
 * @param counting      how the cell enters the semester average
 * @param countedValue  what it adds to the average ({@code COUNTED} only)
 * @param controlPeriod the КП computation ({@code null} for other columns)
 */
public record StudentColumnExplanation(GradebookRef gradebook, Column column, Cell cell, Mark mark,
                                       Counting counting, BigDecimal countedValue,
                                       ControlPeriodBreakdown controlPeriod) {

    public StudentColumnExplanation {
        Objects.requireNonNull(gradebook, "gradebook");
        Objects.requireNonNull(column, "column");
        Objects.requireNonNull(counting, "counting");
    }

    /** How a cell enters the semester average ({@link GradeAverages}). */
    public enum Counting {
        /** The grade, or the mark's value (ZERO: 0, VALUE: its value), counts. */
        COUNTED,
        /** A mark that does not count, such as «н». */
        MARK_IGNORED,
        /** A public comment or a visible label only. */
        NO_VALUE,
        /** The cell is empty. */
        EMPTY,
        /** The teacher set the column not to count in averages. */
        COLUMN_NOT_COUNTED,
        /** A control period column stays out of the semester average. */
        CONTROL_PERIOD
    }

    /** Which columns a КП averages: every counted column of the included kinds in the period, or the ticked ones. */
    public enum SourceMode {
        PERIOD_AUTO,
        EXPLICIT
    }

    /** How the КП's mean is rounded to its decimals. */
    public enum Rounding {
        HALF_UP,
        FLOOR,
        CEIL
    }

    /** Why a column with the student's value adds nothing to the КП. */
    public enum SourceNote {
        /** A source column whose mark does not count (IGNORE), such as «н». */
        MARK_IGNORED,
        /** A source column with a comment or a label only. */
        NO_VALUE,
        /** Not a source: dated outside the period. */
        OUTSIDE_PERIOD,
        /** Not a source: its kind is not included. */
        KIND_EXCLUDED,
        /** Not a source: the column does not count in averages. */
        NOT_COUNTED,
        /** Not a source: the teacher unticked it. */
        UNTICKED,
        /** Not a source: the КП takes only the ticked columns. */
        NOT_TICKED
    }

    /**
     * One КП computation for the student.
     *
     * @param value          what the grid shows: the hand-set value, else the computed one ({@code null}: none)
     * @param computed       the rounded mean ({@code null} with too few or no values), also under a hand-set value
     * @param average        the mean to two decimals half up («(5+4+3+4)/4 = 4,00»); {@code null} without values
     * @param overrideReason the teacher's reason of a hand-set value
     * @param used           the student's cells the КП counted, in grid order, each with what it added
     * @param skipped        the student's cells in source columns that added nothing, with why
     * @param excluded       columns the student sees with a value of theirs that are not sources, with why
     */
    public record ControlPeriodBreakdown(int number, LocalDate startsOn, LocalDate endsOn, boolean detached,
                                         SourceMode mode, Set<ColumnKind> includeKinds, Rounding rounding,
                                         int decimals, int minGrades, ControlPeriodStatus status, BigDecimal value,
                                         BigDecimal computed, BigDecimal average, String overrideReason,
                                         List<Source> used, List<Source> skipped, List<Source> excluded) {

        public ControlPeriodBreakdown {
            Objects.requireNonNull(startsOn, "startsOn");
            Objects.requireNonNull(endsOn, "endsOn");
            Objects.requireNonNull(mode, "mode");
            Objects.requireNonNull(rounding, "rounding");
            Objects.requireNonNull(status, "status");
            includeKinds = Set.copyOf(includeKinds);
            used = List.copyOf(used);
            skipped = List.copyOf(skipped);
            excluded = List.copyOf(excluded);
        }

        /** The teacher set the value by hand. */
        public boolean overridden() {
            return status == ControlPeriodStatus.OVERRIDDEN;
        }
    }

    /**
     * A column of the gradebook in a КП breakdown with the student's own cell in it.
     *
     * @param value  what the cell added ({@code used} only)
     * @param markId the cell's mark, when it has one
     * @param note   why it added nothing ({@code skipped} and {@code excluded} only)
     */
    public record Source(UUID columnId, ColumnKind kind, LocalDate date, Integer pair, LessonKind lessonKind,
                         String title, String shortTitle, Integer grade, UUID markId, BigDecimal value,
                         SourceNote note) {

        public Source {
            Objects.requireNonNull(columnId, "columnId");
            Objects.requireNonNull(kind, "kind");
            Objects.requireNonNull(date, "date");
        }
    }
}
