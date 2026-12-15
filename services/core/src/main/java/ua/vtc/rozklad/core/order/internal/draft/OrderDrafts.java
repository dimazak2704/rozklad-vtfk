package ua.vtc.rozklad.core.order.internal.draft;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.EnumSet;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.contracts.ChangeStatus;
import ua.vtc.rozklad.contracts.OrderKind;
import ua.vtc.rozklad.contracts.OrderStatus;
import ua.vtc.rozklad.core.calendar.SemesterInfo;
import ua.vtc.rozklad.core.order.OrderDocument;
import ua.vtc.rozklad.core.order.OrderDocumentRepository;
import ua.vtc.rozklad.core.order.OrderItem;
import ua.vtc.rozklad.core.order.OrderItemContent;
import ua.vtc.rozklad.core.order.OrderSection;
import ua.vtc.rozklad.core.order.internal.support.OrderCalendar;
import ua.vtc.rozklad.core.order.internal.view.OrderDto;
import ua.vtc.rozklad.core.order.internal.view.OrderViews;
import ua.vtc.rozklad.core.settings.SettingsService;
import ua.vtc.rozklad.core.settings.SystemSettings;
import ua.vtc.rozklad.core.shared.error.BusinessRuleException;
import ua.vtc.rozklad.core.shared.error.NotFoundException;
import ua.vtc.rozklad.core.shared.persistence.EntityGuards;
import ua.vtc.rozklad.core.substitution.Change;
import ua.vtc.rozklad.core.substitution.ChangeRepository;

/**
 * Drafts of orders (DOMAIN §8). The draft of a date holds the rows of all CONFIRMED (not yet
 * applied) changes of the date, the notes of the calendar periods active on it (until the
 * dispatcher edits them) and the signature from the settings. Once the main order of the date
 * is published, newly confirmed changes go into a correction of the same order («Виправлення»,
 * the college re-issues the order under its number): its draft holds every row of the order, the
 * rows of the changes it applied and the new ones, and starts with the order's printed notes. A
 * paper order imported as text has no changes behind its rows and is never re-issued by the
 * system, so after it new changes still go into an amendment («ДОПОВНЕННЯ до розпорядження №N»)
 * with only the new rows. Building a draft of one date is serialized by an advisory lock.
 */
@Service
@Transactional
public class OrderDrafts {

    static final Set<ChangeStatus> CONFIRMED = EnumSet.of(ChangeStatus.CONFIRMED);

    private final OrderDocumentRepository orders;
    private final ChangeRepository changes;
    private final ChangeRows rows;
    private final OrderCalendar calendar;
    private final SettingsService settings;

    public OrderDrafts(OrderDocumentRepository orders, ChangeRepository changes, ChangeRows rows,
                       OrderCalendar calendar, SettingsService settings) {
        this.orders = orders;
        this.changes = changes;
        this.rows = rows;
        this.calendar = calendar;
        this.settings = settings;
    }

    /**
     * {@code GET /api/admin/orders/draft?date=}: the draft of the date, created or refreshed. When
     * the date's order is published and nothing new is confirmed, the latest published document of
     * the date is returned as it is: no empty correction or amendment is kept, unless the dispatcher
     * already edited the notes of the correction (that edit is the correction).
     */
    public OrderDto draftFor(LocalDate date) {
        SemesterInfo semester = calendar.requireOrderDate(date);
        orders.lockDate(semester.id(), date);
        List<Change> confirmed = changes.findAllByDateAndStatusIn(date, CONFIRMED);
        Optional<OrderDocument> existing = orders.findBySemesterIdAndDateAndKind(semester.id(), date,
                OrderKind.ORDER);
        if (existing.isEmpty() || existing.get().isDraft()) {
            OrderDocument main = existing.orElseGet(() -> OrderDocument.mainOrder(semester.id(), date,
                    OrderTexts.mainTitle(null)));
            return save(refresh(main, semester, confirmed));
        }
        OrderDocument main = existing.get();
        return main.isCorrectable() ? correctionFor(main, semester, confirmed)
                : amendmentFor(main, semester, confirmed);
    }

    /**
     * The correction of a published order: every change the order applied plus the confirmed ones. A draft of
     * an amendment left from before corrections is only a view of the same confirmed changes and is dropped.
     */
    private OrderDto correctionFor(OrderDocument main, SemesterInfo semester, List<Change> confirmed) {
        orders.findFirstBySemesterIdAndDateAndKindAndStatus(semester.id(), main.getDate(), OrderKind.AMENDMENT,
                OrderStatus.DRAFT).ifPresent(this::drop);
        Optional<OrderDocument> draft = orders.findFirstBySemesterIdAndDateAndKindAndStatus(semester.id(),
                main.getDate(), OrderKind.CORRECTION, OrderStatus.DRAFT);
        if (confirmed.isEmpty() && draft.map(correction -> !correction.isNotesEdited()).orElse(true)) {
            // нового нічого: виправлення без змін не публікується, а чернетка — лише вигляд підтверджених змін
            draft.ifPresent(this::drop);
            return OrderViews.toDto(latestPublished(semester, main.getDate()).orElse(main));
        }
        OrderDocument correction = draft.orElseGet(() -> OrderDocument.correction(main));
        return save(refresh(correction, semester, correctionChanges(main, confirmed)));
    }

    /** Changes behind the rows of a correction of {@code main}: the ones it applied, then the confirmed ones. */
    public List<Change> correctionChanges(OrderDocument main, List<Change> confirmed) {
        List<Change> all = new ArrayList<>(changes.findAllByOrderId(main.getId()));
        all.addAll(confirmed);
        return all;
    }

    /** After a paper order imported as text: an amendment with only the new rows, as before corrections. */
    private OrderDto amendmentFor(OrderDocument main, SemesterInfo semester, List<Change> confirmed) {
        Optional<OrderDocument> amendmentDraft = orders.findFirstBySemesterIdAndDateAndKindAndStatus(
                semester.id(), main.getDate(), OrderKind.AMENDMENT, OrderStatus.DRAFT);
        if (confirmed.isEmpty()) {
            // нового нічого: порожнє доповнення не публікується (AMENDMENT_EMPTY), а чернетка — лише вигляд
            // підтверджених змін, тож її прибираємо і показуємо останній опублікований документ
            amendmentDraft.ifPresent(this::drop);
            return OrderViews.toDto(latestPublished(semester, main.getDate()).orElse(main));
        }
        OrderDocument amendment = amendmentDraft.orElseGet(() -> OrderDocument.amendment(semester.id(),
                main.getDate(), main.getId(), OrderTexts.amendmentTitle(main.getNumber())));
        return save(refresh(amendment, semester, confirmed));
    }

    private void drop(OrderDocument draft) {
        orders.delete(draft);
        orders.flush();
    }

    /**
     * {@code PUT /api/admin/orders/{id}/notes}: the dispatcher's notes replace the calendar notes.
     * The notes are printed in bold on the official order, so an edit made from an older view of
     * the draft (another dispatcher saved, or the draft was refreshed) is refused with 409.
     */
    public OrderDto editNotes(UUID orderId, List<String> notes, long version) {
        OrderDocument order = orders.findWithItemsById(orderId)
                .orElseThrow(() -> NotFoundException.of("Розпорядження", orderId));
        if (!order.isDraft()) {
            throw new BusinessRuleException("ORDER_ALREADY_PUBLISHED", "Опубліковане розпорядження змінювати не можна.");
        }
        EntityGuards.checkVersion(order, version);
        order.editNotes(notes.stream().map(String::strip).toList());
        orders.flush();
        return OrderViews.toDto(order);
    }

    /**
     * {@code DELETE /api/admin/orders/{id}}: discards a draft. A draft is only a view of the
     * confirmed changes and calendar notes of its date, so nothing is lost: the changes stay
     * confirmed and the next {@link #draftFor} builds the draft again. Published orders stay.
     */
    public void discard(UUID orderId) {
        OrderDocument order = orders.findById(orderId)
                .orElseThrow(() -> NotFoundException.of("Розпорядження", orderId));
        if (!order.isDraft()) {
            throw new BusinessRuleException("ORDER_ALREADY_PUBLISHED", "Опубліковане розпорядження видаляти не можна.");
        }
        orders.lockDate(order.getSemesterId(), order.getDate());
        orders.delete(order);
        orders.flush();
    }

    /**
     * Rows rebuilt from the changes (kept as they are when nothing changed): the confirmed ones, for a correction
     * also the ones the order already applied.
     */
    OrderDocument refresh(OrderDocument order, SemesterInfo semester, List<Change> confirmed) {
        OrderRowComposer.Rows composed = OrderRowComposer.compose(rows.of(confirmed));
        if (!sameRows(order, composed)) {
            order.clearItems();
            composed.changes().forEach(content -> order.addItem(OrderSection.CHANGES, content));
            composed.roomChanges().forEach(content -> order.addItem(OrderSection.ROOM_CHANGES, content));
        }
        order.setDayLabels(OrderTexts.weekdayLabel(order.getDate()),
                OrderTexts.parityLabel(calendar.parity(order.getDate())));
        SystemSettings current = settings.current();
        order.setSignatory(current.signatoryPosition(), current.signatoryName());
        if (order.getKind() == OrderKind.ORDER && !order.isNotesEdited()) {
            order.setNotes(calendar.orderNotes(order.getDate()));
        }
        return order;
    }

    /** {@code true} when the order already has exactly these rows (used to detect a stale draft). */
    public static boolean sameRows(OrderDocument order, OrderRowComposer.Rows composed) {
        return contents(order, OrderSection.CHANGES).equals(composed.changes())
                && contents(order, OrderSection.ROOM_CHANGES).equals(composed.roomChanges());
    }

    private static List<OrderItemContent> contents(OrderDocument order, OrderSection section) {
        return order.getItems(section).stream().map(OrderItem::content).toList();
    }

    private OrderDto save(OrderDocument order) {
        orders.save(order);
        orders.flush();
        return OrderViews.toDto(order);
    }

    private Optional<OrderDocument> latestPublished(SemesterInfo semester, LocalDate date) {
        return orders.findAllByDateAndStatusOrderByCreatedAt(date, OrderStatus.PUBLISHED).stream()
                .filter(order -> order.getSemesterId().equals(semester.id()))
                .max(Comparator.comparing(OrderDocument::getNumber));
    }
}
