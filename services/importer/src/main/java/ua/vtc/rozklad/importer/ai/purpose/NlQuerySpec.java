package ua.vtc.rozklad.importer.ai.purpose;

import static ua.vtc.rozklad.importer.ai.AiSchemas.enumOf;
import static ua.vtc.rozklad.importer.ai.AiSchemas.nullable;
import static ua.vtc.rozklad.importer.ai.AiSchemas.nullableString;
import static ua.vtc.rozklad.importer.ai.AiSchemas.object;
import static ua.vtc.rozklad.importer.ai.AiSchemas.props;

import java.util.Map;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.importer.ai.AiPurpose;

/**
 * A question in plain language turned into a structured query (A-02, lane 3-7a). Input: the masked question and what
 * the asker may query, for example {@code {"question":"які пропуски в [S1] з БД?","today":"2026-11-20",
 * "groups":["4КІ1"],"disciplines":["Бази даних"]}}; answer: the query core runs itself. The model never sees data.
 */
@Component
public class NlQuerySpec implements AssistPurposeSpec {

    @Override
    public AiPurpose purpose() {
        return AiPurpose.NL_QUERY;
    }

    @Override
    public int dailyCap() {
        return 300;
    }

    @Override
    public Map<String, Object> schema() {
        Map<String, Object> filters = object(props(
                "groupCode", nullableString(),
                "student", nullableString(),
                "discipline", nullableString(),
                "from", nullableString(),
                "to", nullableString(),
                "threshold", nullable("number")));
        return object(props(
                "intent", enumOf("GRADES", "ABSENCES", "DEBTS", "RATING", "SCHEDULE", "UNKNOWN"),
                "filters", filters,
                "clarification", nullableString()));
    }
}
