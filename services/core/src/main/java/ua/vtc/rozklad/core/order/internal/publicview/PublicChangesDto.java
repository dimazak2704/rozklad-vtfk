package ua.vtc.rozklad.core.order.internal.publicview;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import ua.vtc.rozklad.contracts.OrderRowType;
import ua.vtc.rozklad.contracts.Parity;

/**
 * {@code GET /api/public/changes?date=}: the published changes of a date grouped by group. Only
 * published orders (main + amendments) are public; {@code parity} is {@code null} outside every
 * semester. {@code from}/{@code to} are the printed text of the order row. Additive:
 * {@code amendments} (published amendments of the date by number, each with its own documents),
 * {@code ChangeView.orderNumber} (the order or amendment the row is printed in) and {@code studyDay}
 * ({@code false} on weekends, holidays of the whole college and outside every semester — the regular
 * timetable does not run that day, so «no order yet» does not mean «classes as usual»).
 * {@code publishedFrom}/{@code publishedUntil} (additive): the earliest and the latest date that has a
 * published order (any semester), {@code null} when nothing is published; the site's calendar offers
 * no day outside them, since no changes can be shown there. A pair that a correction or an amendment changed again
 * is one item: its last state against the timetable; the order document prints every step.
 */
public record PublicChangesDto(
        LocalDate date,
        Parity parity,
        boolean studyDay,
        String weekdayLabel,
        PublishedOrder order,
        List<PublishedOrder> amendments,
        List<GroupChanges> groups,
        LocalDate publishedFrom,
        LocalDate publishedUntil) {

    /**
     * {@code imported} (additive): a paper order imported as text; it has no DOCX/PDF/PNG and
     * {@code publishedAt} is when it was imported, not when the college issued it. {@code correctedAt} (additive):
     * when the order was last corrected under its number, {@code null} when never; the rows are the corrected ones.
     */
    public record PublishedOrder(UUID id, Integer number, Instant publishedAt, boolean imported, Instant correctedAt) {

        public PublishedOrder(UUID id, Integer number, Instant publishedAt, boolean imported) {
            this(id, number, publishedAt, imported, null);
        }
    }

    public record GroupChanges(ChangeGroup group, List<ChangeView> items) {
    }

    /**
     * {@code GroupRef} shape; {@code id} is {@code null} when a row of an imported paper order names
     * a group that is not in the catalog (the printed code is kept).
     */
    public record ChangeGroup(UUID id, String code, int course) {
    }

    /**
     * {@code ChangeView} of CONTRACTS.md §1. For a {@code ROOM_CHANGE} row of one change (additive)
     * {@code from} names the scheduled lesson, which the order does not print, and
     * {@code previousRoom} is the room it had; both stay {@code null} on imported paper rows.
     */
    public record ChangeView(String pairLabel, OrderRowType rowType, Side from, String reasonText, Side to,
                             String room, String subgroupNote, Integer orderNumber, String previousRoom) {

        /** The same row for other pairs. */
        ChangeView inPairs(String label) {
            return new ChangeView(label, rowType, from, reasonText, to, room, subgroupNote, orderNumber, previousRoom);
        }
    }

    public record Side(String discipline, String teacher) {
    }
}
