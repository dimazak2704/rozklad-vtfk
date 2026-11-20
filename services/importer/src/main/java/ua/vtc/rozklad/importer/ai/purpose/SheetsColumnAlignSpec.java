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
 * Columns of a Google Sheets journal matched to lessons (A-01, lane 3-5a). Input: masked header cells with simple
 * statistics per column and the lessons of the timetable, for example
 * {@code {"columns":[{"index":3,"header":"12.09","filled":24,"values":["5","4","н"]}],"lessons":[{"date":"2026-09-12","pair":2}]}};
 * answer: what each column is and which lesson it belongs to.
 */
@Component
public class SheetsColumnAlignSpec implements AssistPurposeSpec {

    static final String PROMPT = """
            Це знеособлені заголовки стовпців журналу групи з Google Таблиць (зі статистикою значень) і список занять
            за розкладом. Для кожного стовпця визнач kind: NAME — стовпець з іменами студентів; LESSON — оцінки чи пропуски
            одного заняття; CONTROL_PERIOD — контрольний період (КП); SEMESTER — семестрова оцінка; EXAM — екзамен чи залік;
            AVERAGE — середній бал; IGNORE — усе інше. Для LESSON вкажи date (YYYY-MM-DD) і pair (номер пари) заняття зі списку,
            якому відповідає стовпець, інакше null. confidence — від 0 до 1. Не вигадуй дат, яких немає у списку занять.
            Сумніви пиши у warnings.
            """;

    @Override
    public AiPurpose purpose() {
        return AiPurpose.SHEETS_COLUMN_ALIGN;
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
        Map<String, Object> column = object(props(
                "index", integer(),
                "kind", enumOf("NAME", "LESSON", "CONTROL_PERIOD", "SEMESTER", "EXAM", "AVERAGE", "IGNORE"),
                "date", nullableString(),
                "pair", nullable("integer"),
                "confidence", number()));
        return object(props(
                "columns", arrayOf(column),
                "warnings", arrayOf(string())));
    }

    private static Map<String, Object> number() {
        return Map.of("type", "number");
    }
}
