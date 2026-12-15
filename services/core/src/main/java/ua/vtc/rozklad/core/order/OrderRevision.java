package ua.vtc.rozklad.core.order;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import java.util.stream.Collectors;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;
import ua.vtc.rozklad.core.shared.domain.IdentifiableEntity;

/**
 * An earlier version of a corrected order as it was printed (table {@code order_revision}): written when a
 * correction replaces it, never changed afterwards. {@code publishedAt}/{@code publishedBy} tell when that version
 * went out (the first publication or an earlier correction), {@code replacedAt}/{@code replacedBy} who corrected it.
 */
@Entity
@Table(name = "order_revision")
public class OrderRevision extends IdentifiableEntity {

    @Column(name = "order_id", nullable = false, updatable = false)
    private UUID orderId;

    @Column(name = "revision", nullable = false, updatable = false)
    private int revision;

    @Column(name = "title", nullable = false, length = 300, updatable = false)
    private String title;

    @Column(name = "signatory_position", length = 200, updatable = false)
    private String signatoryPosition;

    @Column(name = "signatory_name", length = 200, updatable = false)
    private String signatoryName;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "notes", nullable = false, columnDefinition = "jsonb", updatable = false)
    private List<String> notes = new ArrayList<>();

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "items", nullable = false, columnDefinition = "jsonb", updatable = false)
    private List<OrderItemContent> items = new ArrayList<>();

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "room_changes", nullable = false, columnDefinition = "jsonb", updatable = false)
    private List<OrderItemContent> roomChanges = new ArrayList<>();

    @Column(name = "published_at", nullable = false, updatable = false)
    private Instant publishedAt;

    @Column(name = "published_by", length = 100, updatable = false)
    private String publishedBy;

    @Column(name = "replaced_at", nullable = false, updatable = false)
    private Instant replacedAt;

    @Column(name = "replaced_by", length = 100, updatable = false)
    private String replacedBy;

    protected OrderRevision() {
    }

    /** The version of {@code order} that is about to be corrected; call before {@link OrderDocument#applyCorrection}. */
    public static OrderRevision of(OrderDocument order, Instant replacedAt, String replacedBy) {
        if (order.isDraft()) {
            throw new IllegalArgumentException("A draft has no published version");
        }
        OrderRevision revision = new OrderRevision();
        revision.orderId = order.getId();
        revision.revision = order.getRevision();
        revision.title = order.getTitle();
        revision.signatoryPosition = order.getSignatoryPosition();
        revision.signatoryName = order.getSignatoryName();
        revision.notes = new ArrayList<>(order.getNotes());
        revision.items = order.getItems(OrderSection.CHANGES).stream().map(OrderItem::content)
                .collect(Collectors.toCollection(ArrayList::new));
        revision.roomChanges = order.getItems(OrderSection.ROOM_CHANGES).stream().map(OrderItem::content)
                .collect(Collectors.toCollection(ArrayList::new));
        revision.publishedAt = order.getCorrectedAt() != null ? order.getCorrectedAt() : order.getPublishedAt();
        revision.publishedBy = order.getCorrectedAt() != null ? order.getCorrectedBy() : order.getPublishedBy();
        revision.replacedAt = Objects.requireNonNull(replacedAt, "replacedAt");
        revision.replacedBy = replacedBy;
        return revision;
    }

    public UUID getOrderId() {
        return orderId;
    }

    public int getRevision() {
        return revision;
    }

    public String getTitle() {
        return title;
    }

    public String getSignatoryPosition() {
        return signatoryPosition;
    }

    public String getSignatoryName() {
        return signatoryName;
    }

    public List<String> getNotes() {
        return List.copyOf(notes);
    }

    public List<OrderItemContent> getItems() {
        return List.copyOf(items);
    }

    public List<OrderItemContent> getRoomChanges() {
        return List.copyOf(roomChanges);
    }

    public Instant getPublishedAt() {
        return publishedAt;
    }

    public String getPublishedBy() {
        return publishedBy;
    }

    public Instant getReplacedAt() {
        return replacedAt;
    }

    public String getReplacedBy() {
        return replacedBy;
    }
}
