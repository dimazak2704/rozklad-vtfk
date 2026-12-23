package ua.vtc.rozklad.contracts.events;

import java.time.LocalDate;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import ua.vtc.rozklad.contracts.OrderKind;
import ua.vtc.rozklad.contracts.OrderRowType;
import ua.vtc.rozklad.contracts.OrderStatus;

/**
 * Full snapshot of an order (розпорядження): all fields of core's {@code OrderDto} plus the data
 * notification needs for distribution. Also the request body of
 * {@code POST /api/documents/orders/render}. Nullable: number (drafts), parentId (main orders).
 *
 * <p>Additive (corrections): {@code revision} is 1 for the first publication and grows each time the order is
 * corrected under the same number ({@code null} from an older producer means 1); {@code correction} is set only on
 * a corrected order and names the rows that differ from the previous version, so receivers tell only those.
 */
public record OrderPayload(
        UUID id,
        Integer number,
        LocalDate date,
        OrderKind kind,
        UUID parentId,
        OrderStatus status,
        String title,
        String weekdayLabel,
        String parityLabel,
        List<Item> items,
        List<Item> roomChanges,
        List<String> notes,
        String signatoryPosition,
        String signatoryName,
        String semesterName,
        List<AffectedGroup> affectedGroups,
        List<AffectedTeacher> affectedTeachers,
        Integer revision,
        Correction correction) {

    /** The payload of a first publication (revision 1, no correction): the shape before corrections existed. */
    public OrderPayload(UUID id, Integer number, LocalDate date, OrderKind kind, UUID parentId, OrderStatus status,
                        String title, String weekdayLabel, String parityLabel, List<Item> items,
                        List<Item> roomChanges, List<String> notes, String signatoryPosition, String signatoryName,
                        String semesterName, List<AffectedGroup> affectedGroups,
                        List<AffectedTeacher> affectedTeachers) {
        this(id, number, date, kind, parentId, status, title, weekdayLabel, parityLabel, items, roomChanges, notes,
                signatoryPosition, signatoryName, semesterName, affectedGroups, affectedTeachers, null, null);
    }

    public OrderPayload {
        Objects.requireNonNull(id, "id");
        Objects.requireNonNull(date, "date");
        Objects.requireNonNull(kind, "kind");
        Objects.requireNonNull(status, "status");
        items = EventLists.copy(items);
        roomChanges = EventLists.copy(roomChanges);
        notes = EventLists.copy(notes);
        affectedGroups = EventLists.copy(affectedGroups);
        affectedTeachers = EventLists.copy(affectedTeachers);
    }

    /**
     * Denormalized order row; text fields are printed as is. {@code changeId} may be {@code null}.
     *
     * <p>Additive (22.12.2026): {@code lessonTeacher} names who teaches the lesson of a ROOM_CHANGE row (in the
     * format of {@code toTeacher}, several names through «/»). The order does not print a teacher in that section, so
     * the field is <b>never printed</b>: receivers use it only to find the teacher the row concerns. {@code null}
     * for other rows and older producers.
     */
    public record Item(
            UUID id,
            String groupCode,
            String pairLabel,
            OrderRowType rowType,
            String fromDiscipline,
            String fromTeacher,
            String reasonText,
            String toDiscipline,
            String toTeacher,
            String roomText,
            UUID changeId,
            String lessonTeacher) {

        public Item {
            Objects.requireNonNull(rowType, "rowType");
        }

        /** A row without {@code lessonTeacher}: the shape before it existed. */
        public Item(UUID id, String groupCode, String pairLabel, OrderRowType rowType, String fromDiscipline,
                    String fromTeacher, String reasonText, String toDiscipline, String toTeacher, String roomText,
                    UUID changeId) {
            this(id, groupCode, pairLabel, rowType, fromDiscipline, fromTeacher, reasonText, toDiscipline, toTeacher,
                    roomText, changeId, null);
        }
    }

    /** {@code true} when this is a re-publication of a corrected order (revision 2 or later). */
    public boolean corrected() {
        return correction != null;
    }

    /**
     * What a correction changed against the previous version: {@code added} are rows of this version that were not
     * in the previous one (new or changed rows, as printed now), {@code removed} are rows of the previous version
     * that are gone or were changed (as printed before). A changed row is in both lists.
     */
    public record Correction(List<Item> added, List<Item> removed) {

        public Correction {
            added = EventLists.copy(added);
            removed = EventLists.copy(removed);
        }
    }

    public record AffectedGroup(UUID groupId, String code) {
    }

    public record AffectedTeacher(UUID teacherId, String name) {
    }
}
