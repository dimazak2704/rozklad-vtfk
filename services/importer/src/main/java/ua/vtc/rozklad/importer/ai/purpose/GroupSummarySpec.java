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

    static final String PROMPT = """
            Це знеособлені підсумки тижня однієї групи для куратора: пропуски в годинах, оцінки, борги, зміни
            порівняно з минулим тижнем; кількості менші за 3 показано як «<3». Напиши короткий огляд: headline — одне
            речення про головне; highlights — до п'яти коротких фактів; risks — до п'яти ризиків (student — псевдонім студента,
            якщо ризик стосується одного студента, інакше null; text — що саме); suggestions — до трьох порад куратору.
            Лише факти з вхідних даних, без оцінок особистості.
            """;

    @Override
    public AiPurpose purpose() {
        return AiPurpose.GROUP_SUMMARY;
    }

    @Override
    public String prompt() {
        return PROMPT;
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
