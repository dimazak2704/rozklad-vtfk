package ua.vtc.rozklad.core.journal.internal;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.core.journal.Gradebook;
import ua.vtc.rozklad.core.journal.GradebookRepository;
import ua.vtc.rozklad.core.journal.JournalColumn;
import ua.vtc.rozklad.core.journal.JournalColumnRepository;
import ua.vtc.rozklad.core.journal.JournalStructureChanged;
import ua.vtc.rozklad.core.journal.internal.ColumnDiff.Existing;
import ua.vtc.rozklad.core.journal.internal.ColumnDiff.Insert;
import ua.vtc.rozklad.core.journal.internal.ColumnDiff.Move;
import ua.vtc.rozklad.core.journal.internal.ColumnDiff.Plan;
import ua.vtc.rozklad.core.journal.internal.ColumnDiff.Relink;
import ua.vtc.rozklad.core.journal.internal.ColumnEntries.ColumnMove;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodStore;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodStore.SyncState;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsSync;
import ua.vtc.rozklad.core.shared.domain.Ids;

/**
 * Keeps the LESSON columns of one group's gradebooks in a semester in step with its SCHEDULED dated lessons
 * (design §4, §11.3). Idempotent: a repeated sync changes nothing. One sync of a group at a time: a transaction
 * advisory lock of the group's journal, then the gradebook rows {@code FOR UPDATE} in id order. A discipline with
 * lessons in the range (or asked for by the caller) and no gradebook gets one, so no lesson is ever left without a
 * column. Statements: the locks, the lessons, the columns (and the entries of columns that may lose their pair),
 * the control periods of the group with their stored configurations and the finals' columns (one statement), then
 * the writes. A gradebook whose statement is closed (lane 3-1a) is left as it is: its pairs neither gain, move nor
 * lose columns until an admin reopens it, and the next sync catches up.
 */
@Service
public class ColumnSync {

    private final GradebookRepository gradebooks;
    private final JournalColumnRepository columns;
    private final JournalLessons lessons;
    private final ColumnEntries entries;
    private final Clock clock;
    private final JournalEvents events;
    private final ControlPeriodSync controlPeriods;
    private final ControlPeriodStore controlPeriodStore;
    private final FinalsSync finals;

    @SuppressWarnings("java:S107") // синхронізація веде всі системні стовпці журналу
    ColumnSync(GradebookRepository gradebooks, JournalColumnRepository columns, JournalLessons lessons,
               ColumnEntries entries, Clock clock, JournalEvents events, ControlPeriodSync controlPeriods,
               ControlPeriodStore controlPeriodStore, FinalsSync finals) {
        this.gradebooks = gradebooks;
        this.columns = columns;
        this.lessons = lessons;
        this.entries = entries;
        this.clock = clock;
        this.events = events;
        this.controlPeriods = controlPeriods;
        this.controlPeriodStore = controlPeriodStore;
        this.finals = finals;
    }

    /**
     * Syncs the group's LESSON columns with a slot in {@code [from, to]} (columns outside the range are not touched)
     * and its control period (КП) columns over the whole semester ({@link ControlPeriodSync}).
     *
     * @param extraDisciplines disciplines that get a gradebook even without lessons in the range (from the load)
     */
    @Transactional
    public SyncSummary sync(UUID semesterId, UUID groupId, LocalDate from, LocalDate to,
                            Collection<UUID> extraDisciplines) {
        gradebooks.lockGroupJournal(semesterId, groupId);
        List<Gradebook> books = gradebooks.lockAllBySemesterIdAndGroupId(semesterId, groupId);
        List<SyncLesson> found = lessons.scheduled(semesterId, groupId, from, to);

        Set<UUID> known = books.stream().map(Gradebook::getDisciplineId).collect(Collectors.toSet());
        TreeSet<UUID> missing = new TreeSet<>(extraDisciplines);
        found.forEach(lesson -> missing.add(lesson.disciplineId()));
        missing.removeAll(known);
        int created = 0;
        if (!missing.isEmpty()) {
            Instant now = clock.instant();
            for (UUID disciplineId : missing) {
                created += gradebooks.insertIfAbsent(Ids.newId(), semesterId, groupId, disciplineId, now);
            }
            books = gradebooks.lockAllBySemesterIdAndGroupId(semesterId, groupId);
        }
        if (books.isEmpty()) {
            return new SyncSummary(1, created, 0, 0, 0, 0, 0);
        }

        // закрита відомість не змінюється: її пари не дають, не переносять і не забирають стовпців (3-1a)
        List<Gradebook> open = books.stream().filter(book -> !book.isClosed()).toList();
        if (open.isEmpty()) {
            return new SyncSummary(1, created, 0, 0, 0, 0, 0);
        }
        Map<UUID, UUID> gradebookByDiscipline = open.stream()
                .collect(Collectors.toMap(Gradebook::getDisciplineId, Gradebook::getId));
        List<JournalColumn> current = columns.findLessonColumns(gradebookByDiscipline.values(), from, to);
        Map<UUID, JournalColumn> columnById = current.stream()
                .collect(Collectors.toMap(JournalColumn::getId, Function.identity()));
        List<Existing> existing = current.stream().map(Existing::of).toList();
        Set<UUID> vanishing = ColumnDiff.vanishing(found, gradebookByDiscipline, existing);
        Set<UUID> withEntries = vanishing.isEmpty() ? Set.of() : entries.withEntries(vanishing);

        Plan plan = ColumnDiff.diff(found, gradebookByDiscipline, existing, withEntries);
        apply(plan, columnById);
        Set<UUID> changed = new TreeSet<>(plan.changedGradebooks());
        // КП ідуть за календарем, а не за датами правки: одним запитом на весь семестр групи, разом зі станом
        // стовпців підсумкової та іспиту
        List<UUID> openIds = open.stream().map(Gradebook::getId).toList();
        SyncState state = controlPeriodStore.syncState(semesterId, groupId, openIds);
        changed.addAll(controlPeriods.sync(open, state));
        changed.addAll(finals.sync(openIds, state));
        if (!changed.isEmpty()) {
            Instant now = clock.instant();
            books.stream().filter(book -> changed.contains(book.getId())).forEach(book -> book.columnsSynced(now));
            events.structureChanged(changed, JournalStructureChanged.Reason.COLUMN_SYNC);
        }
        return new SyncSummary(1, created, plan.inserts().size(), plan.relinks().size(), plan.moves().size(),
                plan.orphans().size(), plan.deletes().size());
    }

    private void apply(Plan plan, Map<UUID, JournalColumn> columnById) {
        List<JournalColumn> inserted = new ArrayList<>();
        for (Insert insert : plan.inserts()) {
            inserted.add(JournalColumn.lesson(insert.slot().gradebookId(), insert.slot().date(), insert.slot().pair(),
                    insert.slot().subgroup(), insert.link()));
        }
        columns.saveAll(inserted);
        for (Relink relink : plan.relinks()) {
            JournalColumn column = columnById.get(relink.column().id());
            column.link(relink.link());
            column.reactivate();
        }
        for (Move move : plan.moves()) {
            JournalColumn column = columnById.get(move.column().id());
            ColumnDiff.Slot from = move.column().slot();
            column.moveTo(move.to().date(), move.to().pair(), move.to().subgroup());
            column.link(move.lesson().link());
            column.reactivate();
            entries.moved(new ColumnMove(from.gradebookId(), column.getId(), from.date(), from.pair(),
                    from.subgroup(), move.to().date(), move.to().pair(), move.to().subgroup(),
                    move.lesson().lessonId(), move.lesson().changeId()));
        }
        plan.orphans().forEach(orphan -> columnById.get(orphan.id()).orphan());
        columns.deleteAll(plan.deletes().stream().map(gone -> columnById.get(gone.id())).toList());
    }
}
