package ua.vtc.rozklad.core.journal.internal;

import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.core.journal.ColumnKind;
import ua.vtc.rozklad.core.journal.Gradebook;
import ua.vtc.rozklad.core.journal.JournalColumn;
import ua.vtc.rozklad.core.journal.JournalColumnRepository;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodStore;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodStore.CalendarControlPeriod;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodStore.SyncState;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodStore.SyncedConfig;

/**
 * Keeps the control period (КП) columns of one group's gradebooks in step with the calendar (PHASE-1-JOURNAL
 * §11.7, lane 1-1a). Every period of the builtin kind «Контрольний період» that applies to the group gives each
 * gradebook one whole-group CONTROL_PERIOD column at the period's last day, titled by its order in the semester
 * («КП1», «КП2», …). A moved period re-anchors its columns (overrides and settings stay); a renumbered one is
 * renamed; a period that is deleted or no longer applies to the group leaves its columns <em>detached</em>:
 * read-only with the last bounds, never deleted by the sync (the owner may delete one). A period that applies again
 * re-attaches its column. Idempotent. Runs inside {@link ColumnSync#sync}, which holds the group's locks; one
 * statement when nothing changes.
 */
@Component
class ControlPeriodSync {

    /** КП columns stand after the pairs and own columns of their day. */
    static final int POSITION_BASE = 900;
    static final String TITLE = "КП%d";

    private final ControlPeriodStore store;
    private final JournalColumnRepository columns;
    private final Clock clock;

    ControlPeriodSync(ControlPeriodStore store, JournalColumnRepository columns, Clock clock) {
        this.store = store;
        this.columns = columns;
        this.clock = clock;
    }

    /**
     * @param state the group's КП periods and the gradebooks' configurations ({@link ControlPeriodStore#syncState},
     *              read once by the column sync for this and the finals' columns)
     * @return the gradebooks whose КП columns changed
     */
    Set<UUID> sync(List<Gradebook> books, SyncState state) {
        List<UUID> bookIds = books.stream().map(Gradebook::getId).toList();
        List<CalendarControlPeriod> periods = state.periods().stream()
                .sorted(Comparator.comparing(CalendarControlPeriod::startsOn)
                        .thenComparing(CalendarControlPeriod::endsOn)
                        .thenComparing(CalendarControlPeriod::id))
                .toList();
        Map<UUID, Map<UUID, SyncedConfig>> stored = new HashMap<>();
        state.configs().forEach(config -> stored.computeIfAbsent(config.gradebookId(), id -> new HashMap<>())
                .put(config.period().id(), config));

        Instant now = clock.instant();
        Set<UUID> changed = new HashSet<>();
        List<Created> created = new ArrayList<>();
        List<Placed> placed = new ArrayList<>();
        for (UUID bookId : bookIds) {
            Map<UUID, SyncedConfig> ofBook = new HashMap<>(stored.getOrDefault(bookId, Map.of()));
            for (int i = 0; i < periods.size(); i++) {
                CalendarControlPeriod period = periods.get(i);
                int number = i + 1;
                SyncedConfig config = ofBook.remove(period.id());
                if (config == null) {
                    created.add(new Created(column(bookId, number, period), period, number));
                    changed.add(bookId);
                } else if (config.number() != number || config.detached() || !config.period().equals(period)) {
                    store.calendarChanged(config.columnId(), number, period, false, now);
                    if (config.number() != number || !config.period().endsOn().equals(period.endsOn())) {
                        placed.add(new Placed(config.columnId(), number, period));
                    }
                    changed.add(bookId);
                }
            }
            // періоду вже немає або він більше не стосується групи: стовпець лишається лише для читання
            for (SyncedConfig gone : ofBook.values()) {
                if (!gone.detached()) {
                    store.calendarChanged(gone.columnId(), gone.number(), gone.period(), true, now);
                    changed.add(bookId);
                }
            }
        }
        if (!created.isEmpty()) {
            columns.saveAll(created.stream().map(Created::column).toList());
            columns.flush();
            created.forEach(item -> store.insert(item.column().getId(), item.column().getGradebookId(), item.period(),
                    item.number(), now));
        }
        if (!placed.isEmpty()) {
            Map<UUID, JournalColumn> byId = columns.findAllById(placed.stream().map(Placed::columnId).toList())
                    .stream().collect(Collectors.toMap(JournalColumn::getId, Function.identity()));
            for (Placed item : placed) {
                JournalColumn column = Objects.requireNonNull(byId.get(item.columnId()), "КП column");
                describe(column, item.number(), item.period());
            }
        }
        return changed;
    }

    private static JournalColumn column(UUID gradebookId, int number, CalendarControlPeriod period) {
        JournalColumn column = JournalColumn.custom(gradebookId, ColumnKind.CONTROL_PERIOD, 0, period.endsOn(),
                POSITION_BASE + number);
        describe(column, number, period);
        return column;
    }

    /** Title «КП<n>», at the period's last day, whole group, outside the row average, no label. */
    private static void describe(JournalColumn column, int number, CalendarControlPeriod period) {
        String title = TITLE.formatted(number);
        column.describe(title, title, period.endsOn(), POSITION_BASE + number, 0, null, false);
    }

    private record Created(JournalColumn column, CalendarControlPeriod period, int number) {
    }

    private record Placed(UUID columnId, int number, CalendarControlPeriod period) {
    }
}
