package ua.vtc.rozklad.core.order.internal.web;

import jakarta.persistence.criteria.Root;
import jakarta.persistence.criteria.Subquery;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.data.jpa.domain.Specification;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.contracts.OrderStatus;
import ua.vtc.rozklad.core.catalog.GroupCodes;
import ua.vtc.rozklad.core.order.OrderDocument;
import ua.vtc.rozklad.core.order.OrderDocumentRepository;
import ua.vtc.rozklad.core.order.OrderItem;
import ua.vtc.rozklad.core.order.OrderItemContent;
import ua.vtc.rozklad.core.order.OrderItemCount;
import ua.vtc.rozklad.core.order.OrderRevisionRepository;
import ua.vtc.rozklad.core.order.internal.view.OrderDto;
import ua.vtc.rozklad.core.order.internal.view.OrderViews;
import ua.vtc.rozklad.core.shared.error.NotFoundException;
import ua.vtc.rozklad.core.shared.text.UkrainianText;
import ua.vtc.rozklad.core.shared.web.PageResponse;

/** Order archive: list with filters and search, one order with its rows. */
@Service
@Transactional(readOnly = true)
class OrderQueries {

    /** A digit or a Latin letter: only such a query may be a group code typed loosely («4ki1», «ІКІ2»). */
    private static final Pattern LOOKS_LIKE_GROUP = Pattern.compile("[0-9a-zA-Z]");

    private final OrderDocumentRepository orders;
    private final OrderRevisionRepository revisions;

    OrderQueries(OrderDocumentRepository orders, OrderRevisionRepository revisions) {
        this.orders = orders;
        this.revisions = revisions;
    }

    /**
     * Newest first. {@code q} is an order number («35») or a fragment of a group code, a teacher
     * name or a discipline in the rows («4КІ1», «кренц», «Матем.»). A group code may be typed the
     * way people type it («4ki1», «ІКІ1»): it is also matched in its canonical form.
     */
    PageResponse<OrderDto.Summary> list(LocalDate from, LocalDate to, String q, OrderStatus status, int page,
                                        int size) {
        List<Specification<OrderDocument>> filters = new ArrayList<>();
        if (from != null) {
            filters.add((root, query, cb) -> cb.greaterThanOrEqualTo(root.get("date"), from));
        }
        if (to != null) {
            filters.add((root, query, cb) -> cb.lessThanOrEqualTo(root.get("date"), to));
        }
        if (status != null) {
            filters.add((root, query, cb) -> cb.equal(root.get("status"), status));
        }
        if (q != null && !q.isBlank()) {
            filters.add(search(q.strip()));
        }
        Page<OrderDocument> found = orders.findAll(Specification.allOf(filters), PageRequest.of(page, size,
                Sort.by(Sort.Order.desc("date"), Sort.Order.desc("createdAt"))));
        Map<UUID, Long> counts = found.isEmpty() ? Map.of()
                : orders.countItems(found.map(OrderDocument::getId).toList()).stream()
                .collect(Collectors.toMap(OrderItemCount::orderId, OrderItemCount::items));
        return PageResponse.of(found, order -> new OrderDto.Summary(order.getId(), order.getNumber(),
                order.getDate(), order.getKind(), order.getStatus(), counts.getOrDefault(order.getId(), 0L),
                order.getPublishedAt(), order.isImported(), order.getCorrectedAt()));
    }

    OrderDto get(UUID id) {
        return OrderViews.toDto(orders.findWithItemsById(id)
                .orElseThrow(() -> NotFoundException.of("Розпорядження", id)));
    }

    /**
     * Earlier versions of an order, newest first; empty for an order never corrected (404 for an unknown order).
     */
    List<OrderDto.Revision> revisions(UUID id) {
        if (!orders.existsById(id)) {
            throw NotFoundException.of("Розпорядження", id);
        }
        return revisions.findAllByOrderIdOrderByRevisionDesc(id).stream()
                .map(revision -> new OrderDto.Revision(revision.getRevision(), revision.getTitle(),
                        items(revision.getItems()), items(revision.getRoomChanges()), revision.getNotes(),
                        revision.getSignatoryPosition(), revision.getSignatoryName(), revision.getPublishedAt(),
                        revision.getPublishedBy(), revision.getReplacedAt(), revision.getReplacedBy()))
                .toList();
    }

    private static List<OrderDto.Item> items(List<OrderItemContent> rows) {
        return rows.stream().map(row -> new OrderDto.Item(null, row.groupCode(), row.pairLabel(), row.rowType(),
                row.fromDiscipline(), row.fromTeacher(), row.reasonText(), row.toDiscipline(), row.toTeacher(),
                row.roomText(), row.changeId())).toList();
    }

    private static Specification<OrderDocument> search(String q) {
        if (q.matches("\\d{1,6}")) {
            int number = Integer.parseInt(q);
            return (root, query, cb) -> cb.equal(root.get("number"), number);
        }
        String pattern = containing(q);
        // «4ki1» is stored as «4КІ1»: match the canonical spelling of a group code as well, but only
        // for a query with a digit or a Latin letter, so «Ів» (Іваненко) is not read as «1В»
        String groupPattern = LOOKS_LIKE_GROUP.matcher(q).find()
                ? GroupCodes.canonical(q).map(OrderQueries::containing).orElse(pattern)
                : pattern;
        return (root, query, cb) -> {
            Subquery<UUID> rows = query.subquery(UUID.class);
            Root<OrderItem> item = rows.from(OrderItem.class);
            rows.select(item.get("id")).where(
                    cb.equal(item.get("order"), root),
                    cb.or(cb.like(cb.lower(item.get("groupCode")), pattern, '\\'),
                            cb.like(cb.lower(item.get("groupCode")), groupPattern, '\\'),
                            cb.like(cb.lower(item.get("fromTeacher")), pattern, '\\'),
                            cb.like(cb.lower(item.get("toTeacher")), pattern, '\\'),
                            cb.like(cb.lower(item.get("fromDiscipline")), pattern, '\\'),
                            cb.like(cb.lower(item.get("toDiscipline")), pattern, '\\')));
            return cb.exists(rows);
        };
    }

    /** LIKE pattern «%text%»: lower case, wildcards escaped. */
    private static String containing(String text) {
        return "%" + text.toLowerCase(UkrainianText.LOCALE)
                .replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%";
    }
}
