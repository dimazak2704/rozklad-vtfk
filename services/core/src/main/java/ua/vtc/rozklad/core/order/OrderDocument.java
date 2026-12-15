package ua.vtc.rozklad.core.order;

import jakarta.persistence.CascadeType;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.OneToMany;
import jakarta.persistence.OrderBy;
import jakarta.persistence.Table;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;
import ua.vtc.rozklad.contracts.OrderKind;
import ua.vtc.rozklad.contracts.OrderStatus;
import ua.vtc.rozklad.core.shared.domain.BaseEntity;

/**
 * Розпорядження for a date (table {@code order_document}: {@code order} is reserved in SQL).
 * {@code number} is assigned on publication, sequential per semester; an AMENDMENT has a
 * {@code parentId}. Items are a denormalized text snapshot (the document of record).
 *
 * <p>A published main order is corrected under the same number (DOMAIN §8): its working copy is a DRAFT of kind
 * CORRECTION ({@code parentId} = the order), and publishing it {@linkplain #applyCorrection replaces} the order's
 * rows, notes and signature, adds one to {@code revision} and records who corrected it and when. The number,
 * the date and the first publication stay.
 */
@Entity
@Table(name = "order_document")
public class OrderDocument extends BaseEntity {

    @Column(name = "semester_id", nullable = false, updatable = false)
    private UUID semesterId;

    @Column(name = "number")
    private Integer number;

    @Column(name = "date", nullable = false, updatable = false)
    private LocalDate date;

    @Enumerated(EnumType.STRING)
    @Column(name = "kind", nullable = false, length = 16, updatable = false)
    private OrderKind kind;

    @Column(name = "parent_id", updatable = false)
    private UUID parentId;

    @Enumerated(EnumType.STRING)
    @Column(name = "status", nullable = false, length = 16)
    private OrderStatus status = OrderStatus.DRAFT;

    @Column(name = "title", nullable = false, length = 300)
    private String title;

    @Column(name = "weekday_label", length = 20)
    private String weekdayLabel;

    @Column(name = "parity_label", length = 20)
    private String parityLabel;

    @Column(name = "signatory_position", length = 200)
    private String signatoryPosition;

    @Column(name = "signatory_name", length = 200)
    private String signatoryName;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "notes", nullable = false, columnDefinition = "jsonb")
    private List<String> notes = new ArrayList<>();

    @Column(name = "notes_edited", nullable = false)
    private boolean notesEdited;

    @Column(name = "published_at")
    private Instant publishedAt;

    @Column(name = "published_by", length = 100)
    private String publishedBy;

    @Column(name = "imported", nullable = false)
    private boolean imported;

    @Column(name = "revision", nullable = false)
    private int revision = 1;

    @Column(name = "corrected_at")
    private Instant correctedAt;

    @Column(name = "corrected_by", length = 100)
    private String correctedBy;

    @OneToMany(mappedBy = "order", cascade = CascadeType.ALL, orphanRemoval = true)
    @OrderBy("section ASC, position ASC")
    private List<OrderItem> items = new ArrayList<>();

    protected OrderDocument() {
    }

    private OrderDocument(UUID semesterId, LocalDate date, OrderKind kind, UUID parentId, String title) {
        this.semesterId = Objects.requireNonNull(semesterId, "semesterId");
        this.date = Objects.requireNonNull(date, "date");
        this.kind = kind;
        this.parentId = parentId;
        setTitle(title);
    }

    public static OrderDocument mainOrder(UUID semesterId, LocalDate date, String title) {
        return new OrderDocument(semesterId, date, OrderKind.ORDER, null, title);
    }

    public static OrderDocument amendment(UUID semesterId, LocalDate date, UUID parentId, String title) {
        return new OrderDocument(semesterId, date, OrderKind.AMENDMENT, Objects.requireNonNull(parentId, "parentId"),
                title);
    }

    /**
     * The working copy of a correction of a published main order: same date and title, the order's notes (they
     * were printed, so they are not replaced by calendar notes) and no rows yet (the drafts module builds them).
     */
    public static OrderDocument correction(OrderDocument published) {
        if (!published.isCorrectable()) {
            throw new IllegalStateException("Only a published main order of the system can be corrected");
        }
        OrderDocument correction = new OrderDocument(published.semesterId, published.date, OrderKind.CORRECTION,
                published.getId(), published.title);
        correction.setNotes(published.notes);
        return correction;
    }

    public UUID getSemesterId() {
        return semesterId;
    }

    public Integer getNumber() {
        return number;
    }

    public LocalDate getDate() {
        return date;
    }

    public OrderKind getKind() {
        return kind;
    }

    public UUID getParentId() {
        return parentId;
    }

    public OrderStatus getStatus() {
        return status;
    }

    public boolean isDraft() {
        return status == OrderStatus.DRAFT;
    }

    /** A published main order the system made (not a paper one imported as text): it can be corrected. */
    public boolean isCorrectable() {
        return status == OrderStatus.PUBLISHED && kind == OrderKind.ORDER && !imported;
    }

    /**
     * Publishes a correction: this published main order takes the rows, notes, signature and day labels of its
     * correction draft, keeps its number, date and first publication, and its revision grows by one. The caller
     * stores the previous version and deletes the draft.
     */
    public void applyCorrection(OrderDocument correction, Instant at, String by) {
        if (!isCorrectable()) {
            throw new IllegalStateException("Only a published main order of the system can be corrected");
        }
        if (correction.kind != OrderKind.CORRECTION || !getId().equals(correction.parentId) || !correction.isDraft()) {
            throw new IllegalArgumentException("Not a correction draft of this order");
        }
        items.clear();
        correction.items.forEach(item -> addItem(item.getSection(), item.content()));
        this.notes = new ArrayList<>(correction.notes);
        this.notesEdited = notesEdited || correction.notesEdited;
        this.signatoryPosition = correction.signatoryPosition;
        this.signatoryName = correction.signatoryName;
        this.weekdayLabel = correction.weekdayLabel;
        this.parityLabel = correction.parityLabel;
        this.revision++;
        this.correctedAt = Objects.requireNonNull(at, "at");
        this.correctedBy = by;
    }

    /** 1 for the first publication; each published correction adds one. */
    public int getRevision() {
        return revision;
    }

    /** When the latest correction was published; {@code null} for an order never corrected. */
    public Instant getCorrectedAt() {
        return correctedAt;
    }

    public String getCorrectedBy() {
        return correctedBy;
    }

    /** DRAFT → PUBLISHED with the next number of the semester (numbering lives in the service). */
    public void markPublished(int number, Instant publishedAt, String publishedBy) {
        if (status != OrderStatus.DRAFT) {
            throw new IllegalStateException("Order is already published");
        }
        if (number < 1) {
            throw new IllegalArgumentException("number must be positive");
        }
        this.number = number;
        this.publishedAt = Objects.requireNonNull(publishedAt, "publishedAt");
        this.publishedBy = publishedBy;
        this.status = OrderStatus.PUBLISHED;
    }

    public String getTitle() {
        return title;
    }

    public void setTitle(String title) {
        this.title = Objects.requireNonNull(title, "title");
    }

    public String getWeekdayLabel() {
        return weekdayLabel;
    }

    public String getParityLabel() {
        return parityLabel;
    }

    /** E.g. «ПОНЕДІЛОК» and «ЗНАМЕННИК». */
    public void setDayLabels(String weekdayLabel, String parityLabel) {
        this.weekdayLabel = weekdayLabel;
        this.parityLabel = parityLabel;
    }

    public String getSignatoryPosition() {
        return signatoryPosition;
    }

    public String getSignatoryName() {
        return signatoryName;
    }

    public void setSignatory(String position, String name) {
        this.signatoryPosition = position;
        this.signatoryName = name;
    }

    public List<String> getNotes() {
        return List.copyOf(notes);
    }

    public void setNotes(List<String> notes) {
        this.notes = new ArrayList<>(notes == null ? List.of() : notes);
    }

    /** Notes typed by the dispatcher: refreshing the draft no longer replaces them with calendar notes. */
    public void editNotes(List<String> notes) {
        if (!isDraft()) {
            throw new IllegalStateException("Notes of a published order cannot be changed");
        }
        setNotes(notes);
        this.notesEdited = true;
    }

    public boolean isNotesEdited() {
        return notesEdited;
    }

    public Instant getPublishedAt() {
        return publishedAt;
    }

    public String getPublishedBy() {
        return publishedBy;
    }

    public List<OrderItem> getItems() {
        return Collections.unmodifiableList(items);
    }

    public List<OrderItem> getItems(OrderSection section) {
        return items.stream().filter(item -> item.getSection() == section).toList();
    }

    public OrderItem addItem(OrderSection section, OrderItemContent content) {
        int position = (int) items.stream().filter(item -> item.getSection() == section).count();
        OrderItem item = new OrderItem(this, section, position, content);
        items.add(item);
        return item;
    }

    /** Removes all rows of a draft before it is rebuilt. */
    public void clearItems() {
        if (!isDraft()) {
            throw new IllegalStateException("Items of a published order cannot be changed");
        }
        items.clear();
    }

    /**
     * {@code true} for an order imported from paper: history text only, never rendered or distributed
     * by the system (no documents), {@code publishedAt} is the time of the import.
     */
    public boolean isImported() {
        return imported;
    }

    public void markImported() {
        this.imported = true;
    }

    /** A corrected re-import of a paper order replaces its rows (the order is text, nothing else refers to it). */
    public void replaceImportedItems() {
        if (!imported) {
            throw new IllegalStateException("Only rows of an imported order can be replaced");
        }
        items.clear();
    }
}
