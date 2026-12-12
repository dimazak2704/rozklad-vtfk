package ua.vtc.rozklad.core.journal.internal.finals;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.core.journal.ColumnKind;
import ua.vtc.rozklad.core.journal.JournalColumn;
import ua.vtc.rozklad.core.journal.JournalColumnRepository;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodStore.FinalColumn;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodStore.SyncState;

/**
 * Keeps the finals' columns of open gradebooks in place (J-03, lane 3-1a): every gradebook has one whole-group
 * SEMESTER_FINAL column at the semester's last day; one whose control form is an exam has an EXAM column before it.
 * A column that stands on another day (the semester's end moved) is moved there. An EXAM column of a gradebook that
 * no longer has an exam is removed while it holds no cells, and kept (the finals ignore it) once it does. Runs
 * inside the column sync, which holds the group's locks and read the state ({@link SyncState}); no statement when
 * nothing changes.
 */
@Component
public class FinalsSync {

    /** The exam and the final stand after the КП columns (900 + n) of the semester's last day. */
    public static final int EXAM_POSITION = 950;
    public static final int FINAL_POSITION = 990;
    public static final String FINAL_TITLE = "Підсумкова";
    public static final String FINAL_SHORT = "Підс.";
    public static final String EXAM_TITLE = "Іспит";

    private final JournalColumnRepository columns;

    FinalsSync(JournalColumnRepository columns) {
        this.columns = columns;
    }

    /** @return the gradebooks whose finals' columns changed */
    public Set<UUID> sync(List<UUID> gradebookIds, SyncState state) {
        LocalDate end = state.semesterEnd();
        if (end == null || gradebookIds.isEmpty()) {
            return Set.of();
        }
        Map<UUID, Map<ColumnKind, FinalColumn>> stored = new HashMap<>();
        state.finals().forEach(column -> stored.computeIfAbsent(column.gradebookId(), id -> new HashMap<>())
                .put(column.kind(), column));
        Set<UUID> changed = new HashSet<>();
        List<JournalColumn> created = new ArrayList<>();
        List<UUID> moved = new ArrayList<>();
        List<UUID> removed = new ArrayList<>();
        for (UUID gradebookId : gradebookIds) {
            Map<ColumnKind, FinalColumn> own = stored.getOrDefault(gradebookId, Map.of());
            FinalColumn semesterFinal = own.get(ColumnKind.SEMESTER_FINAL);
            if (semesterFinal == null) {
                created.add(column(gradebookId, ColumnKind.SEMESTER_FINAL, end));
                changed.add(gradebookId);
            } else if (!end.equals(semesterFinal.anchorDate())) {
                moved.add(semesterFinal.columnId());
                changed.add(gradebookId);
            }
            FinalColumn exam = own.get(ColumnKind.EXAM);
            boolean hasExam = state.examGradebooks().contains(gradebookId);
            if (hasExam && exam == null) {
                created.add(column(gradebookId, ColumnKind.EXAM, end));
                changed.add(gradebookId);
            } else if (!hasExam && exam != null && !exam.hasEntries()) {
                removed.add(exam.columnId());
                changed.add(gradebookId);
            } else if (exam != null && !end.equals(exam.anchorDate())) {
                moved.add(exam.columnId());
                changed.add(gradebookId);
            }
        }
        if (!created.isEmpty()) {
            columns.saveAll(created);
        }
        if (!moved.isEmpty()) {
            columns.findAllById(moved).forEach(column -> describe(column, column.getKind(), end));
        }
        if (!removed.isEmpty()) {
            columns.deleteAllById(removed);
        }
        return changed;
    }

    private static JournalColumn column(UUID gradebookId, ColumnKind kind, LocalDate end) {
        JournalColumn column = JournalColumn.custom(gradebookId, kind, 0, end, position(kind));
        describe(column, kind, end);
        return column;
    }

    /** «Підсумкова» / «Іспит» at the semester's last day, whole group, outside the row average, no label. */
    private static void describe(JournalColumn column, ColumnKind kind, LocalDate end) {
        if (kind == ColumnKind.SEMESTER_FINAL) {
            column.describe(FINAL_TITLE, FINAL_SHORT, end, FINAL_POSITION, 0, null, false);
        } else {
            column.describe(EXAM_TITLE, EXAM_TITLE, end, EXAM_POSITION, 0, null, false);
        }
    }

    private static int position(ColumnKind kind) {
        return kind == ColumnKind.SEMESTER_FINAL ? FINAL_POSITION : EXAM_POSITION;
    }
}
