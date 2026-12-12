package ua.vtc.rozklad.core.journal.internal;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.Objects;
import java.util.UUID;
import ua.vtc.rozklad.contracts.LessonKind;
import ua.vtc.rozklad.core.journal.ColumnKind;
import ua.vtc.rozklad.core.journal.ColumnState;
import ua.vtc.rozklad.core.journal.GradeAverages;
import ua.vtc.rozklad.core.journal.MarkAverageMode;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodCalculator;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodSettings;

/**
 * A column of a student's gradebook with the student's own stored cell in it (if any) and, for a control period
 * (КП), its configuration: what {@link StudentControlPeriodView} computes from. The cell is the stored one, before
 * the visibility rules (a hidden comment does not matter here: only values count).
 *
 * @param hasCell        the student has a stored cell in the column
 * @param overrideReason the reason of a hand-set КП value (КП cells only)
 * @param config         the КП's configuration; {@code null} for other columns (and a КП without one)
 * @param meta           what a breakdown names the column by ({@link Meta#NONE} when not read)
 */
record StudentColumnRow(UUID id, UUID gradebookId, ColumnKind kind, ColumnState state, LocalDate day, int position,
                        int subgroup, boolean counts, boolean hasCell, Integer grade, UUID markId,
                        MarkAverageMode markMode, BigDecimal markValue, String overrideReason, KpConfig config,
                        Meta meta) {

    StudentColumnRow {
        Objects.requireNonNull(id, "id");
        Objects.requireNonNull(gradebookId, "gradebookId");
        Objects.requireNonNull(kind, "kind");
        Objects.requireNonNull(state, "state");
        Objects.requireNonNull(day, "day");
        meta = meta == null ? Meta.NONE : meta;
    }

    boolean controlPeriod() {
        return kind == ColumnKind.CONTROL_PERIOD;
    }

    /** The column as a КП source sees it. */
    ControlPeriodCalculator.Column asSource() {
        return new ControlPeriodCalculator.Column(id, kind, state, day, counts);
    }

    /** The student's cell as the КП calculator reads it; {@code null} without a stored cell. */
    ControlPeriodCalculator.Cell asKpCell() {
        return hasCell ? new ControlPeriodCalculator.Cell(grade, markMode, markValue) : null;
    }

    /** The student's cell for the row summary; {@code null} without a stored cell. */
    GradeAverages.Cell asAverageCell() {
        return hasCell ? new GradeAverages.Cell(kind, state, counts, day, position, grade, markId, markMode,
                markValue) : null;
    }

    /** The pair number and kind of a LESSON column, the teacher's titles of an own column. */
    record Meta(Integer pair, LessonKind lessonKind, String title, String shortTitle) {

        static final Meta NONE = new Meta(null, null, null, null);
    }

    /**
     * A КП column's stored configuration.
     *
     * @param number   the КП's order in the semester
     * @param detached the calendar period is gone (read-only, last bounds kept)
     */
    record KpConfig(int number, boolean detached, ControlPeriodSettings settings) {

        KpConfig {
            Objects.requireNonNull(settings, "settings");
        }
    }
}
