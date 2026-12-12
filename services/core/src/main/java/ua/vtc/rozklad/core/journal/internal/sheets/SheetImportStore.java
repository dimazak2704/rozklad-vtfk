package ua.vtc.rozklad.core.journal.internal.sheets;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Component;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

/**
 * The applied Sheets imports ({@code journal_sheet_import}): who imported what and the values needed to undo the
 * whole import. Plain JDBC: the table is the migration's own bookkeeping, not a journal entity other modules read.
 */
@Component
class SheetImportStore {

    /** How many imports of a gradebook the list shows. */
    static final int LIST_LIMIT = 20;

    private final NamedParameterJdbcTemplate jdbc;
    private final JsonMapper json;

    SheetImportStore(NamedParameterJdbcTemplate jdbc, JsonMapper json) {
        this.jdbc = jdbc;
        this.json = json;
    }

    /** The values of a cell before the import ({@code null} in {@link UndoCell#before}: there was no cell). */
    record Before(Integer grade, String markCode, String comment, UUID labelId, String overrideReason,
                  boolean commentPublic) {
    }

    /** One written cell: where, what it held before and its version right after the import. */
    record UndoCell(UUID columnId, UUID studentId, Before before, long afterVersion) {
    }

    record Stored(UUID id, UUID gradebookId, UUID accountId, String actor, Instant appliedAt, long revisionAfter,
                  int cellCount, List<UndoCell> cells, Instant undoneAt) {
    }

    void insert(UUID id, UUID gradebookId, UUID accountId, String actor, Instant appliedAt, long revisionAfter,
                List<UndoCell> cells, Map<String, Object> metrics) {
        jdbc.update("""
                INSERT INTO journal_sheet_import (id, gradebook_id, account_id, actor, applied_at, revision_after,
                                                  cell_count, cells, metrics)
                VALUES (:id, :gradebookId, :accountId, :actor, :appliedAt, :revisionAfter, :cellCount,
                        CAST(:cells AS jsonb), CAST(:metrics AS jsonb))""", new MapSqlParameterSource()
                .addValue("id", id)
                .addValue("gradebookId", gradebookId)
                .addValue("accountId", accountId)
                .addValue("actor", actor.length() > 100 ? actor.substring(0, 100) : actor)
                .addValue("appliedAt", Timestamp.from(appliedAt))
                .addValue("revisionAfter", revisionAfter)
                .addValue("cellCount", cells.size())
                .addValue("cells", json.writeValueAsString(cells))
                .addValue("metrics", json.writeValueAsString(metrics)));
    }

    /** The import of the gradebook, locked until the end of the transaction; empty when it is not there. */
    Optional<Stored> lock(UUID id, UUID gradebookId) {
        List<Stored> rows = jdbc.query("""
                SELECT id, gradebook_id, account_id, actor, applied_at, revision_after, cell_count, cells, undone_at
                FROM journal_sheet_import WHERE id = :id AND gradebook_id = :gradebookId FOR UPDATE""",
                new MapSqlParameterSource().addValue("id", id).addValue("gradebookId", gradebookId),
                (rs, n) -> new Stored(rs.getObject("id", UUID.class), rs.getObject("gradebook_id", UUID.class),
                        rs.getObject("account_id", UUID.class), rs.getString("actor"),
                        rs.getTimestamp("applied_at").toInstant(), rs.getLong("revision_after"),
                        rs.getInt("cell_count"), json.readValue(rs.getString("cells"),
                        new TypeReference<List<UndoCell>>() { }),
                        rs.getTimestamp("undone_at") == null ? null : rs.getTimestamp("undone_at").toInstant()));
        return rows.stream().findFirst();
    }

    void markUndone(UUID id, UUID accountId, Instant at) {
        jdbc.update("""
                UPDATE journal_sheet_import SET undone_at = :at, undone_by = :accountId, version = version + 1
                WHERE id = :id""", new MapSqlParameterSource().addValue("id", id).addValue("accountId", accountId)
                .addValue("at", Timestamp.from(at)));
    }

    /** The newest imports of the gradebook (without the undo cells). */
    List<Stored> list(UUID gradebookId) {
        return jdbc.query("""
                SELECT id, gradebook_id, account_id, actor, applied_at, revision_after, cell_count, undone_at
                FROM journal_sheet_import WHERE gradebook_id = :gradebookId
                ORDER BY applied_at DESC, id DESC LIMIT :limit""",
                new MapSqlParameterSource().addValue("gradebookId", gradebookId).addValue("limit", LIST_LIMIT),
                (rs, n) -> new Stored(rs.getObject("id", UUID.class), rs.getObject("gradebook_id", UUID.class),
                        rs.getObject("account_id", UUID.class), rs.getString("actor"),
                        rs.getTimestamp("applied_at").toInstant(), rs.getLong("revision_after"),
                        rs.getInt("cell_count"), List.of(),
                        rs.getTimestamp("undone_at") == null ? null : rs.getTimestamp("undone_at").toInstant()));
    }
}
