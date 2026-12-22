package ua.vtc.rozklad.importer.report;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** Parse remarks about entities take no mapping decision (CONTRACTS §5 {@code mappable}). */
class ReportRowTest {

    private final JsonMapper json = JsonMapper.builder().build();

    @Test
    void anEntityRemarkIsNotMappableAndNeverWaitsForADecision() {
        ReportRow merged = ReportRow.of(Severity.WARN, RowType.TEACHER, "Вернигорв", "Розклад!C10",
                "«Вернигорв» — описка, об'єднано з «Вернигора».");
        ReportRow withSuggestion = new ReportRow(Severity.WARN, RowType.TEACHER, "Харченко", null,
                List.of(new ScoredRef(UUID.randomUUID(), "Харченко О.А.", 0.9)), "Розклад!D4", "Кілька викладачів.");

        assertThat(merged.asRemark().mappable()).isFalse();
        assertThat(withSuggestion.needsDecision()).isTrue();
        assertThat(withSuggestion.asRemark().needsDecision()).as("a remark is never a blocking decision").isFalse();
        assertThat(ReportRow.of(Severity.INFO, RowType.PERIOD, null, null, "Буде створено 0").asRemark().mappable())
                .as("only entity rows carry the flag").isNull();
    }

    @Test
    void theFlagIsSentOnlyOnRemarks() {
        ReportRow entity = ReportRow.of(Severity.INFO, RowType.GROUP, "1ТК1", "Розклад!A1", "Новий запис.");

        JsonNode plain = json.valueToTree(entity);
        JsonNode remark = json.valueToTree(entity.asRemark());

        assertThat(plain.has("mappable")).isFalse();
        assertThat(remark.get("mappable").asBoolean()).isFalse();
        assertThat(json.treeToValue(remark, ReportRow.class)).isEqualTo(entity.asRemark());
        assertThat(json.treeToValue(plain, ReportRow.class)).isEqualTo(entity);
    }

    @Test
    void creatableIsSentOnlyWhenARecordCannotBeCreatedAndIsOptionalInStoredJobs() {
        ReportRow entity = ReportRow.of(Severity.ERROR, RowType.DISCIPLINE, "program-x", "титульна сторінка", "Немає.");

        JsonNode plain = json.valueToTree(entity);
        JsonNode refused = json.valueToTree(entity.notCreatable());

        assertThat(plain.has("creatable")).isFalse();
        assertThat(refused.get("creatable").asBoolean()).isFalse();
        assertThat(json.treeToValue(refused, ReportRow.class)).isEqualTo(entity.notCreatable());
        assertThat(json.readValue("""
                {"severity":"ERROR","type":"DISCIPLINE","raw":"program-x","suggestions":[],"message":"Немає."}""",
                ReportRow.class).creatable()).as("a job stored before the field").isNull();
        assertThat(entity.notCreatable().asRemark().creatable()).isFalse();
    }
}
