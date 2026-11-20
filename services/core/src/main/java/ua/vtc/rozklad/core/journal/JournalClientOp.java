package ua.vtc.rozklad.core.journal;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.IdClass;
import jakarta.persistence.PostLoad;
import jakarta.persistence.PostPersist;
import jakarta.persistence.Table;
import jakarta.persistence.Transient;
import java.io.Serializable;
import java.time.Instant;
import java.util.Objects;
import java.util.UUID;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;
import org.springframework.data.domain.Persistable;
import tools.jackson.databind.JsonNode;

/**
 * A cell write the journal applied for a client (design §11.8), keyed by the account and the client's
 * {@code opId}: the offline queue may send the same op again, and the repeat gets the first result
 * ({@code DUPLICATE}) instead of a second write. Kept 30 days.
 */
@Entity
@Table(name = "journal_client_op")
@IdClass(JournalClientOp.Key.class)
public class JournalClientOp implements Persistable<JournalClientOp.Key> {

    @Id
    @Column(name = "account_id", nullable = false, updatable = false)
    private UUID accountId;

    @Id
    @Column(name = "op_id", nullable = false, updatable = false)
    private UUID opId;

    @Column(name = "gradebook_id", nullable = false, updatable = false)
    private UUID gradebookId;

    @Column(name = "applied_at", nullable = false, updatable = false)
    private Instant appliedAt;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "result", nullable = false, columnDefinition = "jsonb", updatable = false)
    private JsonNode result;

    @Transient
    private boolean persisted;

    protected JournalClientOp() {
    }

    public JournalClientOp(UUID accountId, UUID opId, UUID gradebookId, Instant appliedAt, JsonNode result) {
        this.accountId = Objects.requireNonNull(accountId, "accountId");
        this.opId = Objects.requireNonNull(opId, "opId");
        this.gradebookId = Objects.requireNonNull(gradebookId, "gradebookId");
        this.appliedAt = Objects.requireNonNull(appliedAt, "appliedAt");
        this.result = Objects.requireNonNull(result, "result");
    }

    @Override
    public Key getId() {
        return new Key(accountId, opId);
    }

    @Override
    public boolean isNew() {
        return !persisted;
    }

    @PostLoad
    @PostPersist
    void markPersisted() {
        this.persisted = true;
    }

    public UUID getAccountId() {
        return accountId;
    }

    public UUID getOpId() {
        return opId;
    }

    public UUID getGradebookId() {
        return gradebookId;
    }

    public Instant getAppliedAt() {
        return appliedAt;
    }

    /** What the op produced: the cell after it (JSON {@code null} when the op cleared the cell). */
    public JsonNode getResult() {
        return result;
    }

    /** Primary key: the account and the client's op id. */
    public record Key(UUID accountId, UUID opId) implements Serializable {
    }
}
