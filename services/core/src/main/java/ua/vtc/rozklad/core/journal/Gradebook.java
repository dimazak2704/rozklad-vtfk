package ua.vtc.rozklad.core.journal;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.Objects;
import java.util.UUID;
import ua.vtc.rozklad.core.shared.domain.BaseEntity;

/**
 * Журнал: one per semester × group × discipline (design §11.1); subgroups live on the columns. The owner is not
 * stored, it is resolved per request from the load and the lessons (§11.2). {@code revision} grows with every change
 * of the gradebook's content (the ETag of a read); {@code syncedAt} is the last time the column sync changed it.
 */
@Entity
@Table(name = "gradebook")
public class Gradebook extends BaseEntity {

    @Column(name = "semester_id", nullable = false, updatable = false)
    private UUID semesterId;

    @Column(name = "group_id", nullable = false, updatable = false)
    private UUID groupId;

    @Column(name = "discipline_id", nullable = false, updatable = false)
    private UUID disciplineId;

    @Column(name = "revision", nullable = false)
    private long revision;

    @Column(name = "synced_at")
    private Instant syncedAt;

    /**
     * When the statement was closed ({@code null}: open; lane 3-1a). Written only by the finals service with a native
     * update under the row lock, never through the entity.
     */
    @Column(name = "closed_at", insertable = false, updatable = false)
    private Instant closedAt;

    protected Gradebook() {
    }

    public Gradebook(UUID semesterId, UUID groupId, UUID disciplineId) {
        this.semesterId = Objects.requireNonNull(semesterId, "semesterId");
        this.groupId = Objects.requireNonNull(groupId, "groupId");
        this.disciplineId = Objects.requireNonNull(disciplineId, "disciplineId");
    }

    public UUID getSemesterId() {
        return semesterId;
    }

    public UUID getGroupId() {
        return groupId;
    }

    public UUID getDisciplineId() {
        return disciplineId;
    }

    public long getRevision() {
        return revision;
    }

    public Instant getSyncedAt() {
        return syncedAt;
    }

    public Instant getClosedAt() {
        return closedAt;
    }

    /** The statement is closed: its cells, columns and formula are locked (J-03). */
    public boolean isClosed() {
        return closedAt != null;
    }

    /** The column sync changed the columns: clients refetch (new revision). */
    public void columnsSynced(Instant at) {
        this.revision++;
        this.syncedAt = Objects.requireNonNull(at, "at");
    }
}
