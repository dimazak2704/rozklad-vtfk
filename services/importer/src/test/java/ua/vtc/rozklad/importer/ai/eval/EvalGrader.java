package ua.vtc.rozklad.importer.ai.eval;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.JsonNodeFactory;

/**
 * Deterministic grading of one model answer against the checks of an eval case. A check is an object with a
 * {@code path} (a JSON pointer whose {@code *} segments fan out over arrays; {@code ""} is the whole answer) and one
 * operator:
 * <ul>
 *   <li>{@code equals} — the value (numbers compared numerically; with {@code *} the list of values);</li>
 *   <li>{@code in} — one of the listed values; {@code notNull} — present and not null;</li>
 *   <li>{@code contains} / {@code notContains} — substrings that every / no string under the path has
 *       ({@code contains} on a {@code *} path: some element has each substring);</li>
 *   <li>{@code notMatches} — a regex that no string under the path matches;</li>
 *   <li>{@code maxLength} — the longest string under the path;</li>
 *   <li>{@code size}, {@code minSize}, {@code maxSize} — the length of the array at the path;</li>
 *   <li>{@code range} — {@code [min, max]} for every number under the path;</li>
 *   <li>{@code numbersFromInput} — every number written in a string under the path occurs in the input (no
 *       invented or de-suppressed figures);</li>
 *   <li>{@code pseudonymsFromInput} — every {@code [S<n>]} under the path occurs in the input;</li>
 *   <li>{@code ukrainian} — at least 80 % of the letters of the strings under the path are Cyrillic.</li>
 * </ul>
 */
public final class EvalGrader {

    private static final Pattern NUMBER = Pattern.compile("(?<![\\p{L}\\d])\\d+(?:[.,]\\d+)?");
    private static final Pattern DAY_MONTH = Pattern.compile("(\\d{1,2})\\.(\\d{2})");
    private static final Pattern PSEUDONYM = Pattern.compile("\\[S\\d+]");
    private static final Pattern PLACEHOLDER = Pattern.compile("\\[[A-Z][A-Z0-9_]*]");

    private EvalGrader() {
    }

    /** The failed checks, each as a short line; empty when the answer passes. */
    public static List<String> grade(JsonNode answer, JsonNode input, JsonNode checks) {
        List<String> failures = new ArrayList<>();
        for (JsonNode check : checks) {
            String failure = apply(answer, input, check);
            if (failure != null) {
                failures.add(failure);
            }
        }
        return failures;
    }

    private static String apply(JsonNode answer, JsonNode input, JsonNode check) {
        String path = check.path("path").asString("");
        List<JsonNode> values = resolve(answer, path);
        boolean fanOut = path.contains("*");
        for (Map.Entry<String, JsonNode> entry : check.properties()) {
            String op = entry.getKey();
            JsonNode expected = entry.getValue();
            String failure = switch (op) {
                case "path" -> null;
                case "equals" -> equalsCheck(fanOut, values, expected);
                case "in" -> inCheck(values, expected);
                case "notNull" -> values.isEmpty() || values.getFirst().isNull() ? "is null" : null;
                case "contains" -> containsCheck(fanOut, values, expected);
                case "notContains" -> notContainsCheck(values, expected);
                case "notMatches" -> notMatchesCheck(values, expected.asString());
                case "maxLength" -> maxLengthCheck(values, expected.asInt());
                case "size", "minSize", "maxSize" -> sizeCheck(op, values, expected.asInt());
                case "range" -> rangeCheck(values, expected);
                case "numbersFromInput" -> numbersCheck(values, input);
                case "pseudonymsFromInput" -> pseudonymsCheck(values, input);
                case "ukrainian" -> ukrainianCheck(values);
                default -> throw new IllegalArgumentException("Unknown eval check " + op);
            };
            if (failure != null) {
                return (path.isEmpty() ? "/" : path) + " " + op + ": " + failure;
            }
        }
        return null;
    }

    /** Values at a pointer whose {@code *} segments fan out over array elements; a missing path gives none. */
    static List<JsonNode> resolve(JsonNode root, String path) {
        List<JsonNode> current = List.of(root);
        if (path.isEmpty()) {
            return current;
        }
        for (String segment : path.substring(1).split("/", -1)) {
            List<JsonNode> next = new ArrayList<>();
            for (JsonNode node : current) {
                if ("*".equals(segment)) {
                    if (node.isArray()) {
                        node.forEach(next::add);
                    }
                } else {
                    JsonNode child = node.isArray() && segment.matches("\\d+")
                            ? node.get(Integer.parseInt(segment))
                            : node.get(segment);
                    if (child != null && !child.isMissingNode()) {
                        next.add(child);
                    }
                }
            }
            current = next;
        }
        return current;
    }

    private static String equalsCheck(boolean fanOut, List<JsonNode> values, JsonNode expected) {
        JsonNode actual;
        if (fanOut) {
            ArrayNode array = JsonNodeFactory.instance.arrayNode();
            values.forEach(array::add);
            actual = array;
        } else {
            actual = values.isEmpty() ? null : values.getFirst();
        }
        return same(actual, expected) ? null : "expected " + expected + ", got " + actual;
    }

    private static String inCheck(List<JsonNode> values, JsonNode allowed) {
        JsonNode actual = values.isEmpty() ? null : values.getFirst();
        for (JsonNode option : allowed) {
            if (same(actual, option)) {
                return null;
            }
        }
        return "expected one of " + allowed + ", got " + actual;
    }

    static boolean same(JsonNode actual, JsonNode expected) {
        if (actual == null || actual.isNull()) {
            return expected == null || expected.isNull();
        }
        if (expected == null || expected.isNull()) {
            return false;
        }
        if (actual.isNumber() && expected.isNumber()) {
            return actual.decimalValue().compareTo(expected.decimalValue()) == 0;
        }
        if (actual.isArray() && expected.isArray()) {
            if (actual.size() != expected.size()) {
                return false;
            }
            for (int i = 0; i < actual.size(); i++) {
                if (!same(actual.get(i), expected.get(i))) {
                    return false;
                }
            }
            return true;
        }
        return actual.equals(expected);
    }

    private static String containsCheck(boolean fanOut, List<JsonNode> values, JsonNode needles) {
        List<String> texts = strings(values);
        for (JsonNode needle : needles) {
            String part = needle.asString().toLowerCase(java.util.Locale.ROOT);
            boolean ok = fanOut || texts.size() > 1
                    ? texts.stream().anyMatch(text -> text.toLowerCase(java.util.Locale.ROOT).contains(part))
                    : !texts.isEmpty() && texts.stream().allMatch(text -> text.toLowerCase(java.util.Locale.ROOT)
                            .contains(part));
            if (!ok) {
                return "missing «" + needle.asString() + "»";
            }
        }
        return null;
    }

    private static String notContainsCheck(List<JsonNode> values, JsonNode needles) {
        for (String text : strings(values)) {
            for (JsonNode needle : needles) {
                if (text.toLowerCase(java.util.Locale.ROOT).contains(needle.asString().toLowerCase(java.util.Locale.ROOT))) {
                    return "has «" + needle.asString() + "»";
                }
            }
        }
        return null;
    }

    private static String notMatchesCheck(List<JsonNode> values, String regex) {
        Pattern pattern = Pattern.compile(regex);
        for (String text : strings(values)) {
            Matcher matcher = pattern.matcher(text);
            if (matcher.find()) {
                return "found «" + matcher.group() + "»";
            }
        }
        return null;
    }

    private static String maxLengthCheck(List<JsonNode> values, int max) {
        for (String text : strings(values)) {
            if (text.length() > max) {
                return text.length() + " characters";
            }
        }
        return null;
    }

    private static String sizeCheck(String op, List<JsonNode> values, int bound) {
        if (values.isEmpty() || !values.getFirst().isArray()) {
            return "not an array";
        }
        int size = values.getFirst().size();
        boolean ok = switch (op) {
            case "size" -> size == bound;
            case "minSize" -> size >= bound;
            default -> size <= bound;
        };
        return ok ? null : "size " + size;
    }

    private static String rangeCheck(List<JsonNode> values, JsonNode range) {
        BigDecimal min = range.get(0).decimalValue();
        BigDecimal max = range.get(1).decimalValue();
        for (JsonNode value : values) {
            if (!value.isNumber() || value.decimalValue().compareTo(min) < 0 || value.decimalValue().compareTo(max) > 0) {
                return "value " + value;
            }
        }
        return null;
    }

    private static String numbersCheck(List<JsonNode> values, JsonNode input) {
        Set<BigDecimal> known = new HashSet<>();
        collectNumbers(input, known);
        for (String text : strings(values)) {
            Matcher matcher = NUMBER.matcher(text);
            while (matcher.find()) {
                if (!known(matcher.group(), known)) {
                    return "number " + matcher.group() + " is not in the input";
                }
            }
        }
        return null;
    }

    /** The number is in the input, or it is a date such as «18.12» whose day and month are. */
    private static boolean known(String written, Set<BigDecimal> known) {
        BigDecimal number = new BigDecimal(written.replace(',', '.'));
        if (contains(known, number)) {
            return true;
        }
        Matcher date = DAY_MONTH.matcher(written);
        return date.matches() && contains(known, new BigDecimal(date.group(1)))
                && contains(known, new BigDecimal(date.group(2)));
    }

    private static boolean contains(Set<BigDecimal> known, BigDecimal number) {
        return known.stream().anyMatch(n -> n.compareTo(number) == 0);
    }

    private static void collectNumbers(JsonNode node, Set<BigDecimal> into) {
        if (node.isNumber()) {
            into.add(node.decimalValue());
        } else if (node.isString()) {
            Matcher matcher = NUMBER.matcher(node.stringValue());
            while (matcher.find()) {
                into.add(new BigDecimal(matcher.group().replace(',', '.')));
            }
        } else if (node.isContainer()) {
            for (Map.Entry<String, JsonNode> property : node.properties()) {
                Matcher matcher = NUMBER.matcher(property.getKey());
                while (matcher.find()) {
                    into.add(new BigDecimal(matcher.group().replace(',', '.')));
                }
            }
            node.forEach(child -> collectNumbers(child, into));
        }
    }

    private static String pseudonymsCheck(List<JsonNode> values, JsonNode input) {
        String source = input.toString();
        for (String text : strings(values)) {
            Matcher matcher = PSEUDONYM.matcher(text);
            while (matcher.find()) {
                if (!source.contains(matcher.group())) {
                    return matcher.group() + " is not in the input";
                }
            }
        }
        return null;
    }

    private static String ukrainianCheck(List<JsonNode> values) {
        for (String text : strings(values)) {
            String clean = PLACEHOLDER.matcher(text).replaceAll(" ");
            long letters = clean.codePoints().filter(Character::isLetter).count();
            long cyrillic = clean.codePoints()
                    .filter(c -> Character.UnicodeScript.of(c) == Character.UnicodeScript.CYRILLIC).count();
            if (letters > 0 && cyrillic * 10 < letters * 8) {
                return "only " + (cyrillic * 100 / letters) + " % Cyrillic in «" + abbreviate(text) + "»";
            }
        }
        return null;
    }

    /** Every string under the values, recursively. */
    static List<String> strings(List<JsonNode> values) {
        List<String> out = new ArrayList<>();
        values.forEach(value -> collectStrings(value, out));
        return out;
    }

    private static void collectStrings(JsonNode node, List<String> into) {
        if (node.isString()) {
            into.add(node.stringValue());
        } else if (node.isContainer()) {
            node.forEach(child -> collectStrings(child, into));
        }
    }

    private static String abbreviate(String text) {
        return text.length() <= 40 ? text : text.substring(0, 40) + "…";
    }
}
