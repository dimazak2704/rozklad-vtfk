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

    static final String PROMPT = """
            Це питання користувача журналу коледжу звичайною мовою (знеособлене) і перелік груп та дисциплін, про які
            він може питати. Перетвори питання на запит: intent — що шукати (GRADES — оцінки, ABSENCES — пропуски, DEBTS —
            академборги, RATING — рейтинг, SCHEDULE — розклад, UNKNOWN — не зрозуміло); groupCode і discipline — лише зі
            списків у вхідних даних або null; student — псевдонім студента з питання ([S1]) або null; from і to — період
            у форматі YYYY-MM-DD або null (відлічуй від today); threshold — числовий поріг з питання (оцінка, години) або null.
            Якщо питання неоднозначне, intent = UNKNOWN, а в clarification коротко спитай, що уточнити; інакше clarification = null.
            """;

    @Override
    public AiPurpose purpose() {
        return AiPurpose.NL_QUERY;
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
