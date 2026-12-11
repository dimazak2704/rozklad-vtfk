package ua.vtc.rozklad.core.journal.internal.controlperiod;

import java.math.BigDecimal;
import java.util.Collection;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.TreeMap;
import java.util.UUID;
import ua.vtc.rozklad.core.journal.ControlPeriodStatus;
import ua.vtc.rozklad.core.journal.MarkAverageMode;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodCalculator.Cell;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodCalculator.Column;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodCalculator.Override;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodCalculator.Result;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodCalculator.Sources;

/**
 * The control period (КП) values of a whole gradebook at once: every КП column for every student with something to
 * show (J-01). The gradebook read, the computation dialog and {@code ControlPeriods} all go through here, so the
 * grid, the breakdown and later readers agree. Pure: the callers read the rows.
 */
public final class ControlPeriodGrid {

    private ControlPeriodGrid() {
    }

    /**
     * A stored cell of the gradebook with what its mark means for averages.
     *
     * @param markMode  the mark's mode, {@code null} without a mark
     * @param markValue the mark's value (VALUE only)
     */
    public record Entry(UUID columnId, UUID studentId, Integer grade, MarkAverageMode markMode, BigDecimal markValue,
                        String overrideReason) {

        public Entry {
            Objects.requireNonNull(columnId, "columnId");
            Objects.requireNonNull(studentId, "studentId");
        }
    }

    /** One КП column's computation: its sources and the students' results, by student id. */
    public record Computed(StoredConfigView config, Sources sources, Map<UUID, Result> results) {
    }

    /** What the grid needs of a stored configuration (the column it belongs to and how it computes). */
    public record StoredConfigView(UUID columnId, ControlPeriodSettings settings) {

        public static StoredConfigView of(ControlPeriodStore.StoredConfig config) {
            return new StoredConfigView(config.columnId(), config.settings());
        }
    }

    /**
     * The КП columns' values.
     *
     * @param configs  the configurations of the КП columns to compute
     * @param columns  every column of the gradebook the caller may count, in display order (КП columns included;
     *                 the calculator leaves them out)
     * @param entries  the stored cells of those columns
     * @param students only these students get a result (every student with a cell when {@code null})
     * @return by КП column id (in the order of {@code configs}): the sources and, by student id, every result but
     *         {@code NO_GRADES} without an override
     */
    public static Map<UUID, Computed> compute(Collection<StoredConfigView> configs, List<Column> columns,
                                              Collection<Entry> entries, Collection<UUID> students) {
        Map<UUID, Map<UUID, Cell>> cellsByStudent = new HashMap<>();
        Map<UUID, Map<UUID, Entry>> byColumn = new HashMap<>();
        for (Entry entry : entries) {
            if (students != null && !students.contains(entry.studentId())) {
                continue;
            }
            cellsByStudent.computeIfAbsent(entry.studentId(), id -> new HashMap<>())
                    .put(entry.columnId(), new Cell(entry.grade(), entry.markMode(), entry.markValue()));
            byColumn.computeIfAbsent(entry.columnId(), id -> new HashMap<>()).put(entry.studentId(), entry);
        }
        Map<UUID, Computed> computed = new LinkedHashMap<>();
        for (StoredConfigView config : configs) {
            Sources sources = ControlPeriodCalculator.sources(config.settings(), columns);
            Map<UUID, Entry> own = byColumn.getOrDefault(config.columnId(), Map.of());
            // студенти в порядку id: відповідь детермінована
            Map<UUID, Result> results = new TreeMap<>();
            cellsByStudent.forEach((studentId, cells) -> {
                Entry stored = own.get(studentId);
                Override override = stored == null || stored.grade() == null ? null
                        : new Override(stored.grade(), stored.overrideReason());
                Result result = ControlPeriodCalculator.compute(config.settings(), sources, cells, override);
                if (result.status() != ControlPeriodStatus.NO_GRADES) {
                    results.put(studentId, result);
                }
            });
            computed.put(config.columnId(), new Computed(config, sources, results));
        }
        return computed;
    }
}
