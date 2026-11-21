package ua.vtc.rozklad.importer.ai.purpose;

import static ua.vtc.rozklad.importer.ai.AiSchemas.arrayOf;
import static ua.vtc.rozklad.importer.ai.AiSchemas.enumOf;
import static ua.vtc.rozklad.importer.ai.AiSchemas.nullable;
import static ua.vtc.rozklad.importer.ai.AiSchemas.nullableString;
import static ua.vtc.rozklad.importer.ai.AiSchemas.object;
import static ua.vtc.rozklad.importer.ai.AiSchemas.props;
import static ua.vtc.rozklad.importer.ai.AiSchemas.string;

import java.util.Map;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.importer.ai.AiPurpose;

/**
 * Topics with hours from a discipline programme (J-02, lane 2-1a). Input: the text of the programme's thematic plan,
 * for example {@code {"discipline":"Бази даних","text":"Тема 1. …"}}; answer: the topics in order.
 */
@Component
public class ProgramTopicsSpec implements AssistPurposeSpec {

    @Override
    public AiPurpose purpose() {
        return AiPurpose.PROGRAM_TOPICS;
    }

    @Override
    public int dailyCap() {
        return 100;
    }

    @Override
    public Map<String, Object> schema() {
        Map<String, Object> topic = object(props(
                "number", nullableString(),
                "title", string(),
                "hours", nullable("number"),
                "kind", enumOf("LECTURE", "PRACTICE", "LAB", "SELF_STUDY", "OTHER"),
                "section", nullableString()));
        return object(props(
                "topics", arrayOf(topic),
                "warnings", arrayOf(string())));
    }
}
