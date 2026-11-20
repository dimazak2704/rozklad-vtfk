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

    static final String PROMPT = """
            Це знеособлена структура таблиці зі списком студентів групи (будь-який Excel або CSV): назви аркушів і
            перші рядки, де імена замінено псевдонімами [S1], [S2], …, а номери заліковок, e-mail і телефони — мітками.
            Визнач аркуш зі списком (sheet — його назва, null якщо аркуш один), номер рядка заголовка (headerRow, від 1,
            null якщо заголовка немає), перший і останній рядки зі студентами (firstDataRow, lastDataRow; null — до кінця
            таблиці) і роль кожного стовпця (index — від 0):
            FULL_NAME — повне ПІБ в одній клітинці; LAST_NAME, FIRST_NAME, MIDDLE_NAME — частини імені в окремих стовпцях;
            RECORD_BOOK — номер залікової книжки; EMAIL; PHONE; SUBGROUP — номер підгрупи; BIRTH_DATE; FUNDING — форма
            навчання (бюджет або контракт); NOTE — примітка; ROW_NUMBER — порядковий номер; IGNORE — усе інше.
            nameOrder — порядок частин у FULL_NAME. confidence — від 0 до 1. Сумніви пиши у warnings.
            """;

    @Override
    public AiPurpose purpose() {
        return AiPurpose.STUDENT_LIST_LAYOUT;
    }

    @Override
    public String prompt() {
        return PROMPT;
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
