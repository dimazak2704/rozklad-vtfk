package ua.vtc.rozklad.core.journal.internal;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Function;
import java.util.function.Predicate;
import java.util.stream.Collectors;
import ua.vtc.rozklad.core.journal.ControlPeriodStatus;
import ua.vtc.rozklad.core.journal.GradeAverages;
import ua.vtc.rozklad.core.journal.StudentColumnExplanation.ControlPeriodBreakdown;
import ua.vtc.rozklad.core.journal.StudentColumnExplanation.Rounding;
import ua.vtc.rozklad.core.journal.StudentColumnExplanation.Source;
import ua.vtc.rozklad.core.journal.StudentColumnExplanation.SourceMode;
import ua.vtc.rozklad.core.journal.StudentColumnExplanation.SourceNote;
import ua.vtc.rozklad.core.journal.StudentControlPeriod;
import ua.vtc.rozklad.core.journal.internal.StudentColumnRow.KpConfig;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodCalculator;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodCalculator.Exclusion;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodCalculator.Override;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodCalculator.Result;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodCalculator.Sources;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodSettings;

/**
 * One student's control period (КП) values and breakdowns, computed from the student's own rows with the rules of
 * the grid ({@link ControlPeriodCalculator}, as {@code ControlPeriodGrid} does for the whole gradebook): the sources
 * of a КП are chosen among the gradebook's columns, the student's cells in them are averaged, a hand-set value wins.
 * Columns without a cell of the student add nothing, so the rows may hold only the student's cells and the КП
 * columns. Pure.
 */
final class StudentControlPeriodView {

    private final List<StudentColumnRow> rows;
    private final List<ControlPeriodCalculator.Column> columns;
    private final Map<UUID, ControlPeriodCalculator.Cell> cells;

    /** @param rows the columns of one gradebook in grid order (date, position, subgroup) */
    StudentControlPeriodView(Collection<StudentColumnRow> rows) {
        this.rows = List.copyOf(rows);
        this.columns = this.rows.stream().map(StudentColumnRow::asSource).toList();
        Map<UUID, ControlPeriodCalculator.Cell> byColumn = new HashMap<>();
        for (StudentColumnRow row : this.rows) {
            ControlPeriodCalculator.Cell cell = row.asKpCell();
            if (cell != null) {
                byColumn.put(row.id(), cell);
            }
        }
        this.cells = byColumn;
    }

    /** The student's value of the КП column {@code row}. */
    StudentControlPeriod value(StudentColumnRow row) {
        KpConfig config = row.config();
        if (config == null) {
            // КП без налаштувань (не мало б траплятися): лише ручне значення, якщо воно є
            boolean hand = row.hasCell() && row.grade() != null;
            return new StudentControlPeriod(row.id(), 0, row.day(), row.day(),
                    hand ? BigDecimal.valueOf(row.grade()) : null,
                    hand ? ControlPeriodStatus.OVERRIDDEN : ControlPeriodStatus.NO_GRADES, false);
        }
        Result result = compute(row, sources(config.settings()));
        return new StudentControlPeriod(row.id(), config.number(), config.settings().startsOn(),
                config.settings().endsOn(), result.value(), result.status(), config.detached());
    }

    /**
     * The breakdown of the КП column {@code row}; {@code null} for a КП without a configuration.
     *
     * @param visible the columns the student sees (only those are listed as left out of the КП)
     */
    ControlPeriodBreakdown breakdown(StudentColumnRow row, Predicate<StudentColumnRow> visible) {
        KpConfig config = row.config();
        if (config == null) {
            return null;
        }
        ControlPeriodSettings settings = config.settings();
        Sources sources = sources(settings);
        Result result = compute(row, sources);
        Map<UUID, StudentColumnRow> byId = rows.stream()
                .collect(Collectors.toMap(StudentColumnRow::id, Function.identity(), (a, b) -> a,
                        LinkedHashMap::new));
        List<Source> used = result.used().stream()
                .map(cell -> source(byId.get(cell.columnId()), cell.value(), null)).toList();
        List<Source> skipped = result.skipped().stream()
                .map(skip -> source(byId.get(skip.columnId()), null, switch (skip.reason()) {
                    case MARK_IGNORED -> SourceNote.MARK_IGNORED;
                    case NO_VALUE -> SourceNote.NO_VALUE;
                })).toList();
        List<Source> excluded = new ArrayList<>();
        sources.excluded().forEach((columnId, why) -> {
            StudentColumnRow candidate = byId.get(columnId);
            SourceNote note = note(why);
            if (note == null || candidate == null || !visible.test(candidate) || !insidePeriod(candidate, settings)) {
                return;
            }
            GradeAverages.Cell cell = candidate.asAverageCell();
            if (cell != null && GradeAverages.averageValue(cell).isPresent()) {
                excluded.add(source(candidate, null, note));
            }
        });
        return new ControlPeriodBreakdown(config.number(), settings.startsOn(), settings.endsOn(), config.detached(),
                SourceMode.valueOf(settings.mode().name()), settings.includeKinds(),
                Rounding.valueOf(settings.rounding().name()), settings.decimals(), settings.minGrades(),
                result.status(), result.value(), result.computed(), result.average(), result.overrideReason(), used,
                skipped, excluded);
    }

    /**
     * The value of the latest КП that has one: {@code ordered} is sorted by {@link #ORDER} and, among КП ending the
     * same day with the same number, in grid order, so the last one with a value wins (as {@link GradeAverages}
     * takes the КП cell with the latest date, then position). {@code null} without one.
     */
    static BigDecimal latestValue(List<StudentControlPeriod> ordered) {
        for (int i = ordered.size() - 1; i >= 0; i--) {
            if (ordered.get(i).value() != null) {
                return ordered.get(i).value();
            }
        }
        return null;
    }

    /** КП order: by the period's end, then the number. */
    static final Comparator<StudentControlPeriod> ORDER = Comparator.comparing(StudentControlPeriod::endsOn)
            .thenComparingInt(StudentControlPeriod::number);

    private Sources sources(ControlPeriodSettings settings) {
        return ControlPeriodCalculator.sources(settings, columns);
    }

    private Result compute(StudentColumnRow row, Sources sources) {
        Override override = row.hasCell() && row.grade() != null
                ? new Override(row.grade(), row.overrideReason()) : null;
        return ControlPeriodCalculator.compute(row.config().settings(), sources, cells, override);
    }

    private static boolean insidePeriod(StudentColumnRow row, ControlPeriodSettings settings) {
        LocalDate day = row.day();
        return !day.isBefore(settings.startsOn()) && !day.isAfter(settings.endsOn());
    }

    /** Why a column is not a source, as the student is told; {@code null}: not worth telling. */
    private static SourceNote note(Exclusion why) {
        return switch (why) {
            case CONTROL_PERIOD, FINAL, HIDDEN, OUTSIDE_PERIOD -> null;
            case KIND_EXCLUDED -> SourceNote.KIND_EXCLUDED;
            case NOT_COUNTED -> SourceNote.NOT_COUNTED;
            case UNTICKED -> SourceNote.UNTICKED;
            case NOT_TICKED -> SourceNote.NOT_TICKED;
        };
    }

    private static Source source(StudentColumnRow row, BigDecimal value, SourceNote note) {
        StudentColumnRow.Meta meta = row.meta();
        return new Source(row.id(), row.kind(), row.day(), meta.pair(), meta.lessonKind(), meta.title(),
                meta.shortTitle(), row.hasCell() ? row.grade() : null, row.hasCell() ? row.markId() : null, value,
                note);
    }
}
