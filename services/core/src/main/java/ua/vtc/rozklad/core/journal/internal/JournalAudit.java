package ua.vtc.rozklad.core.journal.internal;

import java.time.Clock;
import java.time.Instant;
import java.util.UUID;
import java.util.function.UnaryOperator;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.JsonNodeFactory;
import tools.jackson.databind.node.ObjectNode;
import ua.vtc.rozklad.core.journal.AuditOp;
import ua.vtc.rozklad.core.journal.EntrySource;
import ua.vtc.rozklad.core.journal.JournalEntryAudit;
import ua.vtc.rozklad.core.journal.JournalEntryAuditRepository;

/**
 * The journal's one audit writer (design §11.9): cell writes, column moves and deletes with entries, own columns and
 * student labels all land here, in the transaction of the change (never a trigger, ARCHITECTURE §8).
 */
@Component
public class JournalAudit {

    /** The actor of changes the system makes on its own (the column sync after a schedule change). */
    public static final String SYSTEM_ACTOR = "Розклад";

    private static final JsonNodeFactory JSON = JsonNodeFactory.instance;

    private final JournalEntryAuditRepository audits;
    private final Clock clock;

    JournalAudit(JournalEntryAuditRepository audits, Clock clock) {
        this.audits = audits;
        this.clock = clock;
    }

    /** One audit row; {@code build} gets the row with the time, the actor and the op filled in. */
    public void write(UUID gradebookId, AuditOp op, String actor, UUID actorAccountId,
                      UnaryOperator<JournalEntryAudit.Builder> build) {
        Instant at = clock.instant();
        audits.save(build.apply(JournalEntryAudit.of(gradebookId, op, at, actor, actorAccountId)).build());
    }

    /** A cell change: CREATE (no {@code before}), DELETE (no {@code after}) or UPDATE. */
    public void cell(CellChange change) {
        AuditOp op = change.before() == null ? AuditOp.CREATE : change.after() == null ? AuditOp.DELETE
                : AuditOp.UPDATE;
        write(change.gradebookId(), op, change.actor(), change.actorAccountId(), row -> row
                .cell(change.columnId(), change.studentId(), change.entryId())
                .change(snapshot(change.before()), snapshot(change.after()))
                .source(change.source())
                .reason(change.reason())
                .clientOp(change.clientOpId()));
    }

    /**
     * The values of a cell as the audit keeps them: the mark by its code at the time; {@code commentPublic} only
     * when the student saw the comment, so rows of hidden comments keep the shape they had before V2_207.
     */
    public static JsonNode snapshot(CellValues values) {
        if (values == null) {
            return null;
        }
        ObjectNode node = JSON.objectNode();
        node.put("grade", values.grade());
        node.put("markCode", values.markCode());
        node.put("comment", values.comment());
        node.put("labelId", values.labelId() == null ? null : values.labelId().toString());
        node.put("overrideReason", values.overrideReason());
        if (values.commentPublic()) {
            node.put("commentPublic", true);
        }
        return node;
    }

    /** Reads a {@link #snapshot}; {@code null} for a missing or JSON-null node. */
    public static CellValues values(JsonNode node) {
        if (node == null || node.isNull() || node.isMissingNode()) {
            return null;
        }
        JsonNode label = node.get("labelId");
        return new CellValues(intOrNull(node.get("grade")), textOrNull(node.get("markCode")),
                textOrNull(node.get("comment")),
                label == null || label.isNull() ? null : UUID.fromString(label.asString()),
                textOrNull(node.get("overrideReason")),
                node.path("commentPublic").asBoolean(false));
    }

    private static Integer intOrNull(JsonNode node) {
        return node == null || node.isNull() ? null : node.asInt();
    }

    private static String textOrNull(JsonNode node) {
        return node == null || node.isNull() ? null : node.asString();
    }

    /** What a cell holds; the mark by its code; {@code commentPublic}: the student sees the comment (DEC-16). */
    public record CellValues(Integer grade, String markCode, String comment, UUID labelId, String overrideReason,
                             boolean commentPublic) {

        /** A cell whose comment (if any) the student does not see. */
        public CellValues(Integer grade, String markCode, String comment, UUID labelId, String overrideReason) {
            this(grade, markCode, comment, labelId, overrideReason, false);
        }
    }

    /** One audited cell write. */
    public record CellChange(UUID gradebookId, UUID columnId, UUID studentId, UUID entryId, CellValues before,
                             CellValues after, String actor, UUID actorAccountId, EntrySource source, String reason,
                             UUID clientOpId) {
    }
}
