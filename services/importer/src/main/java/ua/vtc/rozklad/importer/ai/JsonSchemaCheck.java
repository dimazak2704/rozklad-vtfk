package ua.vtc.rozklad.importer.ai;

import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import tools.jackson.databind.JsonNode;

/**
 * Checks a JSON answer against the subset of JSON Schema the structured outputs use ({@link AiSchemas}):
 * {@code type} (one name or a list), {@code anyOf}, {@code enum}, {@code properties} with {@code required} and
 * {@code additionalProperties: false}, {@code items} and {@code format: date}. Structured outputs follow the schema,
 * but an answer that does not (another provider, a demo file edited by hand) must not reach core. Violations name
 * the JSON path only, never the value: answers are masked, but still about students.
 */
public final class JsonSchemaCheck {

    private static final int MAX_VIOLATIONS = 20;

    private JsonSchemaCheck() {
    }

    /** Paths that break the schema, at most {@value #MAX_VIOLATIONS}; empty when the value fits. */
    public static List<String> violations(JsonNode value, Map<String, Object> schema) {
        List<String> found = new ArrayList<>();
        check(value, schema, "$", found);
        return found;
    }

    private static void check(JsonNode value, Map<String, Object> schema, String path, List<String> found) {
        if (found.size() >= MAX_VIOLATIONS) {
            return;
        }
        Object anyOf = schema.get("anyOf");
        if (anyOf instanceof Collection<?> options) {
            for (Object option : options) {
                List<String> attempt = new ArrayList<>();
                check(value, map(option), path, attempt);
                if (attempt.isEmpty()) {
                    return;
                }
            }
            found.add(path + ": no anyOf option fits");
            return;
        }
        Object type = schema.get("type");
        if (type != null && !typeFits(value, type)) {
            found.add(path + ": expected " + type);
            return;
        }
        Object values = schema.get("enum");
        if (values instanceof Collection<?> allowed
                && (!value.isString() || !allowed.contains(value.stringValue()))) {
            found.add(path + ": not one of the allowed values");
            return;
        }
        if ("date".equals(schema.get("format")) && value.isString() && !isDate(value.stringValue())) {
            found.add(path + ": expected a date YYYY-MM-DD");
            return;
        }
        if (value.isObject()) {
            checkObject(value, schema, path, found);
        } else if (value.isArray() && schema.get("items") != null) {
            Map<String, Object> items = map(schema.get("items"));
            int index = 0;
            for (JsonNode element : value) {
                check(element, items, path + "[" + index++ + "]", found);
            }
        }
    }

    private static void checkObject(JsonNode value, Map<String, Object> schema, String path, List<String> found) {
        Map<String, Object> properties = schema.get("properties") == null ? Map.of() : map(schema.get("properties"));
        if (schema.get("required") instanceof Collection<?> required) {
            for (Object name : required) {
                if (!value.has(String.valueOf(name))) {
                    found.add(path + "." + name + ": required");
                }
            }
        }
        for (Map.Entry<String, JsonNode> property : value.properties()) {
            Object propertySchema = properties.get(property.getKey());
            if (propertySchema == null) {
                if (Boolean.FALSE.equals(schema.get("additionalProperties"))) {
                    found.add(path + ": unexpected property");
                }
                continue;
            }
            check(property.getValue(), map(propertySchema), path + "." + property.getKey(), found);
        }
    }

    private static boolean typeFits(JsonNode value, Object type) {
        if (type instanceof Collection<?> types) {
            return types.stream().anyMatch(one -> typeFits(value, one));
        }
        return switch (String.valueOf(type)) {
            case "object" -> value.isObject();
            case "array" -> value.isArray();
            case "string" -> value.isString();
            case "integer" -> value.isIntegralNumber()
                    || value.isNumber() && value.decimalValue().stripTrailingZeros().scale() <= 0;
            case "number" -> value.isNumber();
            case "boolean" -> value.isBoolean();
            case "null" -> value.isNull();
            default -> false;
        };
    }

    private static boolean isDate(String text) {
        try {
            LocalDate.parse(text);
            return true;
        } catch (DateTimeParseException e) {
            return false;
        }
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> map(Object schema) {
        if (schema instanceof Map<?, ?> map) {
            return (Map<String, Object>) map;
        }
        throw new IllegalArgumentException("A schema node must be an object");
    }
}
