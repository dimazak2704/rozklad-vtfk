package ua.vtc.rozklad.core.assist.internal.sheets;

import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;
import ua.vtc.rozklad.core.assist.AssistAnswer;
import ua.vtc.rozklad.core.assist.AssistException;
import ua.vtc.rozklad.core.assist.AssistFacade;
import ua.vtc.rozklad.core.assist.AssistMode;
import ua.vtc.rozklad.core.assist.AssistPurpose;
import ua.vtc.rozklad.core.assist.AssistRequest;
import ua.vtc.rozklad.core.assist.MaskingScope;
import ua.vtc.rozklad.core.journal.SheetsColumnAdvisor;

/**
 * {@link SheetsColumnAdvisor} over the {@code SHEETS_COLUMN_ALIGN} purpose (Haiku 5.5, prompt v3, AI-EVAL.md): the
 * journal's column samples go through {@link AssistFacade}, which masks the headers against the students of the
 * gradebook's group over the semester and lets the importer's guard check them before any paid call. The input is
 * the shape the prompt expects: {@code {"columns":[{index, header, filled, values}], "lessons":[{date, pair}]}}.
 * The answer is read from the masked output and checked for shape here; the journal checks it against the
 * gradebook.
 */
@Component
class AssistSheetsColumnAdvisor implements SheetsColumnAdvisor {

    private static final Logger log = LoggerFactory.getLogger(AssistSheetsColumnAdvisor.class);
    private static final AssistPurpose PURPOSE = AssistPurpose.SHEETS_COLUMN_ALIGN;
    private static final int MAX_WARNINGS = 5;
    private static final int MAX_WARNING_LENGTH = 300;

    private final AssistFacade assist;
    private final JsonMapper json;

    AssistSheetsColumnAdvisor(AssistFacade assist, JsonMapper json) {
        this.assist = assist;
        this.json = json;
    }

    @Override
    public Mode mode() {
        return switch (assist.mode(PURPOSE)) {
            case LIVE -> Mode.LIVE;
            case DEMO -> Mode.DEMO;
            case OFF -> Mode.OFF;
        };
    }

    @Override
    public Advice advise(Request request) {
        ObjectNode input = json.createObjectNode();
        ArrayNode columns = input.putArray("columns");
        for (ColumnSample sample : request.columns()) {
            ObjectNode column = columns.addObject();
            column.put("index", sample.index());
            column.put("header", sample.header());
            column.put("filled", sample.filled());
            ArrayNode values = column.putArray("values");
            sample.values().forEach(values::add);
        }
        ArrayNode lessons = input.putArray("lessons");
        for (Lesson lesson : request.lessons()) {
            ObjectNode node = lessons.addObject();
            node.put("date", lesson.date().toString());
            node.put("pair", lesson.pair());
        }
        MaskingScope scope = MaskingScope.groups(List.of(request.groupId()), request.from(), request.to());
        AssistAnswer answer;
        try {
            answer = assist.ask(AssistRequest.of(PURPOSE, scope, input));
        } catch (AssistException e) {
            throw new AdviceFailedException(e.code(), e.getBody().getDetail(), e);
        }
        try {
            // warnings go to the gradebook's owner, who sees the names anyway: read them unmasked
            return advice(answer.output(), answer.source() == AssistMode.DEMO);
        } catch (IllegalArgumentException malformed) {
            log.warn("AI sheets column answer is malformed: {}", malformed.getMessage());
            AssistException invalid = AssistException.answerInvalid();
            throw new AdviceFailedException(invalid.code(), invalid.getBody().getDetail(), malformed);
        }
    }

    /** The importer's answer (schema of {@code SheetsColumnAlignSpec}) as an advice; malformed → IAE. */
    static Advice advice(JsonNode output, boolean demo) {
        if (output == null || !output.isObject()) {
            throw new IllegalArgumentException("not an object");
        }
        JsonNode columnsNode = output.get("columns");
        if (columnsNode == null || !columnsNode.isArray()) {
            throw new IllegalArgumentException("no columns");
        }
        List<ColumnAdvice> columns = new ArrayList<>();
        for (JsonNode column : columnsNode) {
            JsonNode index = column.get("index");
            String kind = text(column, "kind");
            if (index == null || !index.isIntegralNumber() || !index.canConvertToInt() || index.intValue() < 0
                    || kind == null) {
                throw new IllegalArgumentException("bad column");
            }
            Kind parsed = Kind.valueOf(kind.toUpperCase(Locale.ROOT));
            LocalDate date = null;
            Integer pair = null;
            if (parsed == Kind.LESSON) {
                String dateText = text(column, "date");
                JsonNode pairNode = column.get("pair");
                if (dateText != null) {
                    try {
                        date = LocalDate.parse(dateText);
                    } catch (DateTimeParseException e) {
                        throw new IllegalArgumentException("bad date");
                    }
                }
                if (pairNode != null && pairNode.isIntegralNumber() && pairNode.canConvertToInt()) {
                    pair = pairNode.intValue();
                }
            }
            JsonNode confidence = column.get("confidence");
            double value = confidence != null && confidence.isNumber() ? confidence.doubleValue() : 0;
            columns.add(new ColumnAdvice(index.intValue(), parsed, date, pair, Math.max(0, Math.min(1, value))));
        }
        List<String> warnings = new ArrayList<>();
        JsonNode warningsNode = output.get("warnings");
        if (warningsNode != null && warningsNode.isArray()) {
            for (JsonNode warning : warningsNode) {
                if (warning.isString() && !warning.stringValue().isBlank() && warnings.size() < MAX_WARNINGS) {
                    String text = warning.stringValue().strip();
                    warnings.add(text.length() > MAX_WARNING_LENGTH ? text.substring(0, MAX_WARNING_LENGTH) : text);
                }
            }
        }
        return new Advice(demo, columns, warnings);
    }

    private static String text(JsonNode node, String field) {
        JsonNode value = node.get(field);
        return value == null || !value.isString() ? null : value.stringValue();
    }
}
