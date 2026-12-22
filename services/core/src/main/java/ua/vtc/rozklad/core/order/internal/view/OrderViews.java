package ua.vtc.rozklad.core.order.internal.view;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import ua.vtc.rozklad.contracts.events.OrderPayload;
import ua.vtc.rozklad.core.order.OrderDocument;
import ua.vtc.rozklad.core.order.OrderItem;
import ua.vtc.rozklad.core.order.OrderItemContent;
import ua.vtc.rozklad.core.order.OrderSection;
import ua.vtc.rozklad.core.order.internal.draft.OrderTexts;

/** Maps an order (with its rows loaded) to the REST DTO and to the event payload. */
public final class OrderViews {

    private OrderViews() {
    }

    public static OrderDto toDto(OrderDocument order) {
        return new OrderDto(order.getId(), order.getNumber(), order.getDate(), order.getKind(), order.getParentId(),
                order.getStatus(), order.getTitle(), order.getWeekdayLabel(), order.getParityLabel(),
                items(order, OrderSection.CHANGES), items(order, OrderSection.ROOM_CHANGES), order.getNotes(),
                order.getSignatoryPosition(), order.getSignatoryName(), OrderTexts.SUBTITLE,
                OrderTexts.dateLine(order.getDate()), order.getPublishedAt(), order.getPublishedBy(),
                order.getVersion(), order.isImported(), order.getRevision(), order.getCorrectedAt(),
                order.getCorrectedBy());
    }

    /**
     * {@code OrderPayload} of {@code order.published}. {@code lessonTeachers}: teachers of the room-change rows by
     * change id ({@code OrderRowComposer.Rows}); a row without an entry goes out without {@code lessonTeacher}.
     */
    public static OrderPayload toPayload(OrderDocument order, String semesterName,
                                         List<OrderPayload.AffectedGroup> groups,
                                         List<OrderPayload.AffectedTeacher> teachers,
                                         Map<UUID, String> lessonTeachers) {
        return new OrderPayload(order.getId(), order.getNumber(), order.getDate(), order.getKind(),
                order.getParentId(), order.getStatus(), order.getTitle(), order.getWeekdayLabel(),
                order.getParityLabel(), payloadItems(order, OrderSection.CHANGES, lessonTeachers),
                payloadItems(order, OrderSection.ROOM_CHANGES, lessonTeachers), order.getNotes(),
                order.getSignatoryPosition(),
                order.getSignatoryName(), semesterName, groups, teachers, order.getRevision(), null);
    }

    /**
     * {@code OrderPayload} of a corrected order (revision 2 or later): the whole order as printed now plus the rows
     * that differ from the previous version. Added rows carry the ids of the order's rows, removed rows the text
     * they were printed with (they no longer exist) and the teachers of the previous version
     * ({@code lessonTeachersBefore}).
     */
    public static OrderPayload toCorrectedPayload(OrderDocument order, String semesterName,
                                                  List<OrderPayload.AffectedGroup> groups,
                                                  List<OrderPayload.AffectedTeacher> teachers,
                                                  OrderCorrections.Difference difference,
                                                  Map<UUID, String> lessonTeachers,
                                                  Map<UUID, String> lessonTeachersBefore) {
        OrderPayload whole = toPayload(order, semesterName, groups, teachers, lessonTeachers);
        List<OrderCorrections.Row> unmatched = new ArrayList<>(difference.added());
        List<OrderPayload.Item> added = new ArrayList<>();
        for (OrderItem item : order.getItems()) {
            OrderCorrections.Row row = new OrderCorrections.Row(item.getSection(), item.content());
            if (unmatched.remove(row)) {
                added.add(payloadItem(item.getId(), item.content(), lessonTeachers));
            }
        }
        List<OrderPayload.Item> removed = difference.removed().stream()
                .map(row -> payloadItem(null, row.content(), lessonTeachersBefore))
                .toList();
        return new OrderPayload(whole.id(), whole.number(), whole.date(), whole.kind(), whole.parentId(),
                whole.status(), whole.title(), whole.weekdayLabel(), whole.parityLabel(), whole.items(),
                whole.roomChanges(), whole.notes(), whole.signatoryPosition(), whole.signatoryName(),
                whole.semesterName(), whole.affectedGroups(), whole.affectedTeachers(), order.getRevision(),
                new OrderPayload.Correction(added, removed));
    }

    private static OrderPayload.Item payloadItem(UUID id, OrderItemContent content,
                                                 Map<UUID, String> lessonTeachers) {
        String lessonTeacher = content.changeId() == null ? null : lessonTeachers.get(content.changeId());
        return new OrderPayload.Item(id, content.groupCode(), content.pairLabel(), content.rowType(),
                content.fromDiscipline(), content.fromTeacher(), content.reasonText(), content.toDiscipline(),
                content.toTeacher(), content.roomText(), content.changeId(), lessonTeacher);
    }

    private static List<OrderDto.Item> items(OrderDocument order, OrderSection section) {
        return order.getItems(section).stream().map(OrderViews::item).toList();
    }

    private static OrderDto.Item item(OrderItem item) {
        return new OrderDto.Item(item.getId(), item.getGroupCode(), item.getPairLabel(), item.getRowType(),
                item.getFromDiscipline(), item.getFromTeacher(), item.getReasonText(), item.getToDiscipline(),
                item.getToTeacher(), item.getRoomText(), item.getChangeId());
    }

    private static List<OrderPayload.Item> payloadItems(OrderDocument order, OrderSection section,
                                                        Map<UUID, String> lessonTeachers) {
        return order.getItems(section).stream()
                .map(item -> payloadItem(item.getId(), item.content(), lessonTeachers))
                .toList();
    }
}
