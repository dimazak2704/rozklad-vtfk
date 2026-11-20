package ua.vtc.rozklad.core.journal;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.Objects;
import java.util.UUID;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;
import tools.jackson.databind.JsonNode;
import ua.vtc.rozklad.core.shared.domain.IdentifiableEntity;

/**
 * One row of the journal's append-only audit (design §11.9): who changed what and when, with the values before and
 * after. No version and no foreign keys, so the history outlives the cell, the column and the student. Written by
 * the journal's one audit writer in the transaction of the change.
 */
@Entity
@Table(name = "journal_entry_audit")
public class JournalEntryAudit extends IdentifiableEntity {

    @Column(name = "gradebook_id", nullable = false, updatable = false)
    private UUID gradebookId;

    @Column(name = "column_id", updatable = false)
    private UUID columnId;

    @Column(name = "student_id", updatable = false)
    private UUID studentId;

    @Column(name = "entry_id", updatable = false)
    private UUID entryId;

    @Column(name = "at", nullable = false, updatable = false)
    private Instant at;

    @Column(name = "actor", nullable = false, length = 100, updatable = false)
    private String actor;

    @Column(name = "actor_account_id", updatable = false)
    private UUID actorAccountId;

    @Enumerated(EnumType.STRING)
    @Column(name = "op", nullable = false, length = 16, updatable = false)
    private AuditOp op;

    @Enumerated(EnumType.STRING)
    @Column(name = "source", length = 16, updatable = false)
    private EntrySource source;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "before", columnDefinition = "jsonb", updatable = false)
    private JsonNode before;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "after", columnDefinition = "jsonb", updatable = false)
    private JsonNode after;

    @Column(name = "reason", length = 500, updatable = false)
    private String reason;

    @Column(name = "client_op_id", updatable = false)
    private UUID clientOpId;

    protected JournalEntryAudit() {
    }

    private JournalEntryAudit(Builder builder) {
        this.gradebookId = Objects.requireNonNull(builder.gradebookId, "gradebookId");
        this.columnId = builder.columnId;
        this.studentId = builder.studentId;
        this.entryId = builder.entryId;
        this.at = Objects.requireNonNull(builder.at, "at");
        this.actor = Objects.requireNonNull(builder.actor, "actor");
        this.actorAccountId = builder.actorAccountId;
        this.op = Objects.requireNonNull(builder.op, "op");
        this.source = builder.source;
        this.before = builder.before;
        this.after = builder.after;
        this.reason = builder.reason;
        this.clientOpId = builder.clientOpId;
    }

    public static Builder of(UUID gradebookId, AuditOp op, Instant at, String actor, UUID actorAccountId) {
        Builder builder = new Builder();
        builder.gradebookId = gradebookId;
        builder.op = op;
        builder.at = at;
        builder.actor = actor;
        builder.actorAccountId = actorAccountId;
        return builder;
    }

    public UUID getGradebookId() {
        return gradebookId;
    }

    public UUID getColumnId() {
        return columnId;
    }

    public UUID getStudentId() {
        return studentId;
    }

    public UUID getEntryId() {
        return entryId;
    }

    public Instant getAt() {
        return at;
    }

    public String getActor() {
        return actor;
    }

    public UUID getActorAccountId() {
        return actorAccountId;
    }

    public AuditOp getOp() {
        return op;
    }

    public EntrySource getSource() {
        return source;
    }

    public JsonNode getBefore() {
        return before;
    }

    public JsonNode getAfter() {
        return after;
    }

    public String getReason() {
        return reason;
    }

    public UUID getClientOpId() {
        return clientOpId;
    }

    /** The optional facts of an audit row. */
    public static final class Builder {

        private UUID gradebookId;
        private UUID columnId;
        private UUID studentId;
        private UUID entryId;
        private Instant at;
        private String actor;
        private UUID actorAccountId;
        private AuditOp op;
        private EntrySource source;
        private JsonNode before;
        private JsonNode after;
        private String reason;
        private UUID clientOpId;

        private Builder() {
        }

        public Builder cell(UUID columnId, UUID studentId, UUID entryId) {
            this.columnId = columnId;
            this.studentId = studentId;
            this.entryId = entryId;
            return this;
        }

        public Builder change(JsonNode before, JsonNode after) {
            this.before = before;
            this.after = after;
            return this;
        }

        public Builder source(EntrySource source) {
            this.source = source;
            return this;
        }

        public Builder reason(String reason) {
            this.reason = reason;
            return this;
        }

        public Builder clientOp(UUID clientOpId) {
            this.clientOpId = clientOpId;
            return this;
        }

        public JournalEntryAudit build() {
            return new JournalEntryAudit(this);
        }
    }
}
