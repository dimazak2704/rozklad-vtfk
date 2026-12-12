package ua.vtc.rozklad.core.assist.internal.roster;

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
import ua.vtc.rozklad.core.contingent.RosterLayoutAdvisor;

/**
 * {@link RosterLayoutAdvisor} over the {@code STUDENT_LIST_LAYOUT} purpose (Haiku 5.5, prompt v3, AI-EVAL.md): the
 * contingent's masked shapes go through {@link AssistFacade}, which masks them again against the current students of
 * the target groups and lets the importer's guard check them before any paid call. The answer is read from the
 * masked output (the provider's own words, no names put back) and checked for shape here; the contingent checks it
 * against the file.
 */
@Component
class AssistRosterLayoutAdvisor implements RosterLayoutAdvisor {

    private static final Logger log = LoggerFactory.getLogger(AssistRosterLayoutAdvisor.class);
    private static final AssistPurpose PURPOSE = AssistPurpose.STUDENT_LIST_LAYOUT;
    private static final int MAX_WARNINGS = 5;
    private static final int MAX_WARNING_LENGTH = 300;

    private final AssistFacade assist;
    private final JsonMapper json;

    AssistRosterLayoutAdvisor(AssistFacade assist, JsonMapper json) {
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
        ArrayNode sheets = input.putArray("sheets");
        for (MaskedSheet sheet : request.sheets()) {
            ObjectNode node = sheets.addObject();
            node.put("name", sheet.name());
            ArrayNode rows = node.putArray("rows");
            for (List<String> row : sheet.rows()) {
                ArrayNode cells = rows.addArray();
                row.forEach(cells::add);
            }
        }
        MaskingScope scope = request.groupIds().isEmpty() ? MaskingScope.none()
                : MaskingScope.groups(request.groupIds(), request.on(), request.on());
        AssistAnswer answer;
        try {
            answer = assist.ask(AssistRequest.of(PURPOSE, scope, input));
        } catch (AssistException e) {
            throw new AdviceFailedException(e.code(), e.getBody().getDetail(), e.retryable(), e);
        }
        try {
            return advice(answer.maskedOutput(), answer.source() == AssistMode.DEMO);
        } catch (IllegalArgumentException malformed) {
            log.warn("AI roster layout answer is malformed: {}", malformed.getMessage());
            AssistException invalid = AssistException.answerInvalid();
            throw new AdviceFailedException(invalid.code(), invalid.getBody().getDetail(), true, malformed);
        }
    }

    /** The importer's answer (schema of {@code StudentListLayoutSpec}) as an advice; malformed → IAE. */
    static Advice advice(JsonNode output, boolean demo) {
        if (output == null || !output.isObject()) {
            throw new IllegalArgumentException("not an object");
        }
        JsonNode columnsNode = output.get("columns");
        if (columnsNode == null || !columnsNode.isArray()) {
            throw new IllegalArgumentException("no columns");
        }
        List<Column> columns = new ArrayList<>();
        for (JsonNode column : columnsNode) {
            int index = requiredInt(column, "index");
            String role = text(column, "role");
            if (index < 0 || role == null) {
                throw new IllegalArgumentException("bad column");
            }
            columns.add(new Column(index, Role.valueOf(role.toUpperCase(Locale.ROOT))));
        }
        String order = text(output, "nameOrder");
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
        JsonNode confidence = output.get("confidence");
        return new Advice(demo, text(output, "sheet"), optionalInt(output, "headerRow"),
                requiredInt(output, "firstDataRow"), optionalInt(output, "lastDataRow"), columns,
                order == null ? NameOrder.UNKNOWN : NameOrder.valueOf(order.toUpperCase(Locale.ROOT)),
                confidence != null && confidence.isNumber() ? confidence.doubleValue() : 0, warnings);
    }

    private static int requiredInt(JsonNode node, String field) {
        Integer value = optionalInt(node, field);
        if (value == null) {
            throw new IllegalArgumentException("no " + field);
        }
        return value;
    }

    private static Integer optionalInt(JsonNode node, String field) {
        JsonNode value = node.get(field);
        if (value == null || value.isNull()) {
            return null;
        }
        if (!value.isIntegralNumber() || !value.canConvertToInt()) {
            throw new IllegalArgumentException(field + " is not an integer");
        }
        return value.intValue();
    }

    private static String text(JsonNode node, String field) {
        JsonNode value = node.get(field);
        return value == null || !value.isString() ? null : value.stringValue();
    }
}
