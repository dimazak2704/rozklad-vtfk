package ua.vtc.rozklad.importer.ai.purpose;

import static ua.vtc.rozklad.importer.ai.AiSchemas.arrayOf;
import static ua.vtc.rozklad.importer.ai.AiSchemas.nullableString;
import static ua.vtc.rozklad.importer.ai.AiSchemas.object;
import static ua.vtc.rozklad.importer.ai.AiSchemas.props;
import static ua.vtc.rozklad.importer.ai.AiSchemas.string;

import java.util.Map;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.importer.ai.AiPurpose;

/**
 * The curator's weekly group pulse (C-10, lane 4-3b). Input: aggregates of one group for a week with small counts
 * suppressed ({@code "<3"}) and students as pseudonyms; answer: a short summary for the curator.
 */
@Component
public class GroupSummarySpec implements AssistPurposeSpec {

    @Override
    public AiPurpose purpose() {
        return AiPurpose.GROUP_SUMMARY;
    }

    @Override
    public int dailyCap() {
        return 100;
    }

    @Override
    public Map<String, Object> schema() {
        Map<String, Object> risk = object(props(
                "student", nullableString(),
                "text", string()));
        return object(props(
                "headline", string(),
                "highlights", arrayOf(string()),
                "risks", arrayOf(risk),
                "suggestions", arrayOf(string())));
    }
}
