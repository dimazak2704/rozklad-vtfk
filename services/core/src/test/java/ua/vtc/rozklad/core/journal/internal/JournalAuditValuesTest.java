package ua.vtc.rozklad.core.journal.internal;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.UUID;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import ua.vtc.rozklad.core.journal.internal.JournalAudit.CellValues;

/**
 * The audit keeps the comment's visibility (DEC-16) so a restore brings it back, while rows of hidden comments keep
 * the shape they had before V2_207 (no {@code commentPublic} key) and old rows read as hidden.
 */
class JournalAuditValuesTest {

    @Test
    void aPublicCommentRoundTripsThroughTheSnapshot() {
        UUID label = UUID.randomUUID();
        CellValues values = new CellValues(5, "в", "Молодець", label, null, true);

        JsonNode snapshot = JournalAudit.snapshot(values);

        assertThat(snapshot.get("commentPublic").asBoolean()).isTrue();
        assertThat(JournalAudit.values(snapshot)).isEqualTo(values);
    }

    @Test
    void aHiddenCommentKeepsTheOldShapeAndOldRowsReadAsHidden() {
        CellValues hidden = new CellValues(4, null, "Для себе", null, null);

        JsonNode snapshot = JournalAudit.snapshot(hidden);

        assertThat(snapshot.has("commentPublic")).isFalse();
        assertThat(JournalAudit.values(snapshot)).isEqualTo(hidden);
        assertThat(JournalAudit.values(snapshot).commentPublic()).isFalse();
        assertThat(JournalAudit.values(null)).isNull();
    }
}
