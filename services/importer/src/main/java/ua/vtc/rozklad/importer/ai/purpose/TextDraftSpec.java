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

    static final String PROMPT = """
            Напиши чернетку тексту від імені викладача чи куратора коледжу за описом у вхідних даних: kind — що це
            (коментар до оцінки, повідомлення батькам, оголошення групі тощо), tone — тон, context — знеособлені факти. draft —
            готовий текст українською, ввічливо й коротко (до 600 символів), лише з фактів контексту; псевдоніми студентів
            ([S1]) залишай як є. alternatives — до двох коротших варіантів.
            """;

    @Override
    public AiPurpose purpose() {
        return AiPurpose.TEXT_DRAFT;
    }

    @Override
    public String prompt() {
        return PROMPT;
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
