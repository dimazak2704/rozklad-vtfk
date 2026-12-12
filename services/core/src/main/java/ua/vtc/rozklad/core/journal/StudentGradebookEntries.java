package ua.vtc.rozklad.core.journal;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import ua.vtc.rozklad.contracts.LessonKind;

/**
 * One gradebook as its student sees it ({@link StudentJournalQueries#studentEntries}): the columns the student sees
 * in grid order (date, position, subgroup), the student's own cells in them, and the legend of the marks and labels
 * those cells, columns and student labels use. Hidden comments and labels are already removed.
 *
 * @param summary        the student's row summary over the cells listed here ({@link GradeAverages}), the same
 *                       numbers as {@link StudentJournalQueries#studentGradebooks}; its {@code lastControlPeriod}
 *                       is the computed value of the latest КП listed
 * @param controlPeriods the student's value of every КП column listed, by date and number
 */
public record StudentGradebookEntries(GradebookRef gradebook, List<Column> columns, List<Cell> cells,
                                      List<Mark> marks, List<Label> labels, List<StudentLabel> studentLabels,
                                      GradeAverages.Summary summary, List<StudentControlPeriod> controlPeriods) {

    public StudentGradebookEntries {
        Objects.requireNonNull(gradebook, "gradebook");
        Objects.requireNonNull(summary, "summary");
        controlPeriods = List.copyOf(controlPeriods);
        columns = List.copyOf(columns);
        cells = List.copyOf(cells);
        marks = List.copyOf(marks);
        labels = List.copyOf(labels);
        studentLabels = List.copyOf(studentLabels);
    }

    /**
     * A column the student sees.
     *
     * @param date       the pair's date for LESSON, the anchor date of an own or control period column
     * @param pair       the pair number of a LESSON column, otherwise {@code null}
     * @param lessonKind the kind of the pair (LESSON only)
     * @param title      the teacher's title of an own column ({@code null} for a pair)
     * @param labelId    the column's label, only when the student may see it
     * @param topic      the topic of the pair from the lesson log ({@code null}: none)
     */
    public record Column(UUID id, ColumnKind kind, LocalDate date, Integer pair, int subgroupNumber,
                         LessonKind lessonKind, String title, String shortTitle, int position,
                         boolean countsInAverage, UUID labelId, String topic) {

        public Column {
            Objects.requireNonNull(id, "id");
            Objects.requireNonNull(kind, "kind");
            Objects.requireNonNull(date, "date");
        }
    }

    /**
     * The student's cell: {@code comment} only when the teacher made it public, {@code labelId} only when the label
     * is visible to students. At least one value is set.
     */
    public record Cell(UUID columnId, Integer grade, UUID markId, String comment, UUID labelId, Instant updatedAt) {

        public Cell {
            Objects.requireNonNull(columnId, "columnId");
        }
    }

    /** A mark used in the student's cells: its code, legend and how it counts. */
    public record Mark(UUID id, String code, String meaning, boolean absence, boolean excused,
                       MarkAverageMode averageMode, BigDecimal numericValue, String colorToken) {

        public Mark {
            Objects.requireNonNull(id, "id");
        }
    }

    /** A label visible to students, used by a cell, a column or a student label of the gradebook. */
    public record Label(UUID id, LabelTarget target, String name, String meaning, String colorToken) {

        public Label {
            Objects.requireNonNull(id, "id");
        }
    }

    /** A visible label put on the student, for the gradebook or the whole group; {@code validTo} null: open. */
    public record StudentLabel(UUID labelId, LocalDate validFrom, LocalDate validTo) {

        public StudentLabel {
            Objects.requireNonNull(labelId, "labelId");
            Objects.requireNonNull(validFrom, "validFrom");
        }
    }
}
