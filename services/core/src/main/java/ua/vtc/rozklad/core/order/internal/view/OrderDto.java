package ua.vtc.rozklad.core.order.internal.view;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import ua.vtc.rozklad.contracts.OrderKind;
import ua.vtc.rozklad.contracts.OrderRowType;
import ua.vtc.rozklad.contracts.OrderStatus;

/**
 * {@code OrderDto} of CONTRACTS.md §2. Additive (CHANGELOG-CONTRACTS): {@code subtitle}
 * («По коледжу про деякі зміни в розкладі занять»), {@code dateLabel} («На 19 жовтня 2026 р.»),
 * {@code publishedAt}, {@code publishedBy} and {@code version}, so every client prints the same
 * college header; {@code imported} marks a paper order imported as text (it has no documents).
 * Additive (corrections): {@code kind} CORRECTION is the draft of a correction of the published order
 * {@code parentId} (it never gets a number of its own); {@code revision} is 1 for the first publication and grows
 * with each published correction; {@code correctedAt}/{@code correctedBy} tell the latest one ({@code null} when
 * the order was never corrected).
 */
public record OrderDto(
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
        String subtitle,
        String dateLabel,
        Instant publishedAt,
        String publishedBy,
        long version,
        boolean imported,
        int revision,
        Instant correctedAt,
        String correctedBy) {

    /** {@code OrderItemDto}: printed text of one row. */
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
            UUID changeId) {
    }

    /**
     * An earlier version of a corrected order ({@code GET /api/admin/orders/{id}/revisions}): what was printed,
     * when it went out and who replaced it by a correction.
     */
    public record Revision(int revision, String title, List<Item> items, List<Item> roomChanges, List<String> notes,
                           String signatoryPosition, String signatoryName, Instant publishedAt, String publishedBy,
                           Instant replacedAt, String replacedBy) {
    }

    /**
     * Element of the order list ({@code GET /api/admin/orders}). {@code correctedAt} (additive): when the order was
     * last corrected under its number, {@code null} when never.
     */
    public record Summary(UUID id, Integer number, LocalDate date, OrderKind kind, OrderStatus status, long itemCount,
                          Instant publishedAt, boolean imported, Instant correctedAt) {
    }
}
