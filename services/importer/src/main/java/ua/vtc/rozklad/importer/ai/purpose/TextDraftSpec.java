package ua.vtc.rozklad.importer.ai.purpose;

import static ua.vtc.rozklad.importer.ai.AiSchemas.arrayOf;
import static ua.vtc.rozklad.importer.ai.AiSchemas.object;
import static ua.vtc.rozklad.importer.ai.AiSchemas.props;
import static ua.vtc.rozklad.importer.ai.AiSchemas.string;

import java.util.Map;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.importer.ai.AiPurpose;

/**
 * Drafts of comments and messages (A-03, lane 3-7a). Input: what to write and the masked context, for example
 * {@code {"kind":"PARENT_MESSAGE","tone":"NEUTRAL","context":"[S1] пропустив 12 годин з БД"}}; answer: a draft the
 * user edits before sending. Core puts the names back.
 */
@Component
public class TextDraftSpec implements AssistPurposeSpec {

    @Override
    public AiPurpose purpose() {
        return AiPurpose.TEXT_DRAFT;
    }

    @Override
    public int dailyCap() {
        return 300;
    }

    @Override
    public Map<String, Object> schema() {
        return object(props(
                "draft", string(),
                "alternatives", arrayOf(string())));
    }
}
