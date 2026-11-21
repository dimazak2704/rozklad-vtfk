package ua.vtc.rozklad.importer.ai.purpose;

import static ua.vtc.rozklad.importer.ai.AiSchemas.arrayOf;
import static ua.vtc.rozklad.importer.ai.AiSchemas.enumOf;
import static ua.vtc.rozklad.importer.ai.AiSchemas.integer;
import static ua.vtc.rozklad.importer.ai.AiSchemas.nullable;
import static ua.vtc.rozklad.importer.ai.AiSchemas.nullableString;
import static ua.vtc.rozklad.importer.ai.AiSchemas.object;
import static ua.vtc.rozklad.importer.ai.AiSchemas.props;
import static ua.vtc.rozklad.importer.ai.AiSchemas.string;

import java.util.Map;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.importer.ai.AiPurpose;

/**
 * Column layout of a messy group list (S-10, lane 1-6a). Input: masked cell shapes of the first rows of every sheet,
 * for example {@code {"sheets":[{"name":"Аркуш1","rows":[["№","ПІБ","[RECORD_BOOK]"],["1","[S1]","[RECORD_BOOK]"]]}]}};
 * answer: which sheet and rows hold students and what each column means. Core applies the layout to the real file.
 */
@Component
public class StudentListLayoutSpec implements AssistPurposeSpec {

    @Override
    public AiPurpose purpose() {
        return AiPurpose.STUDENT_LIST_LAYOUT;
    }

    @Override
    public int dailyCap() {
        return 200;
    }

    @Override
    public Map<String, Object> schema() {
        Map<String, Object> column = object(props(
                "index", integer(),
                "role", enumOf("FULL_NAME", "LAST_NAME", "FIRST_NAME", "MIDDLE_NAME", "RECORD_BOOK", "EMAIL", "PHONE",
                        "SUBGROUP", "BIRTH_DATE", "FUNDING", "NOTE", "ROW_NUMBER", "IGNORE")));
        return object(props(
                "sheet", nullableString(),
                "headerRow", nullable("integer"),
                "firstDataRow", integer(),
                "lastDataRow", nullable("integer"),
                "columns", arrayOf(column),
                "nameOrder", enumOf("LAST_FIRST_MIDDLE", "FIRST_MIDDLE_LAST", "FIRST_LAST", "UNKNOWN"),
                "confidence", number(),
                "warnings", arrayOf(string())));
    }

    private static Map<String, Object> number() {
        return Map.of("type", "number");
    }
}
