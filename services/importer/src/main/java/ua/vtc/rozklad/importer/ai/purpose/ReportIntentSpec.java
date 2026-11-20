package ua.vtc.rozklad.importer.ai.purpose;

import static ua.vtc.rozklad.importer.ai.AiSchemas.arrayOf;
import static ua.vtc.rozklad.importer.ai.AiSchemas.nullable;
import static ua.vtc.rozklad.importer.ai.AiSchemas.nullableString;
import static ua.vtc.rozklad.importer.ai.AiSchemas.object;
import static ua.vtc.rozklad.importer.ai.AiSchemas.props;
import static ua.vtc.rozklad.importer.ai.AiSchemas.string;

import java.util.Map;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.importer.ai.AiPurpose;

/**
 * Which catalogue report the admin asks for (D-07, lane 4-3a). Input: the request and the report catalogue, for
 * example {@code {"query":"відомість 4КІ1 за перший семестр","today":"2026-11-20","reports":[{"code":"GROUP_ROSTER",
 * "title":"Список групи","params":["groupCode"]}]}}; answer: the report code and its parameters.
 */
@Component
public class ReportIntentSpec implements AssistPurposeSpec {

    static final String PROMPT = """
            Це запит адміністратора коледжу на документ і каталог звітів (код, назва, параметри). Обери один звіт
            з каталогу: reportCode — його код або null, якщо жоден не підходить; params — значення параметрів з запиту
            (groupCode — шифр групи, from і to — дати YYYY-MM-DD, semester — номер семестру 1 або 2), решта null; alternatives —
            коди до трьох інших звітів з каталогу, які теж можуть підійти. Якщо запит неоднозначний, коротко спитай
            у clarification, інакше clarification = null. Не вигадуй кодів, яких немає в каталозі.
            """;

    @Override
    public AiPurpose purpose() {
        return AiPurpose.REPORT_INTENT;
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
        Map<String, Object> params = object(props(
                "groupCode", nullableString(),
                "from", nullableString(),
                "to", nullableString(),
                "semester", nullable("integer")));
        return object(props(
                "reportCode", nullableString(),
                "params", params,
                "alternatives", arrayOf(string()),
                "clarification", nullableString()));
    }
}
