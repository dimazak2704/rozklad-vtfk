package ua.vtc.rozklad.importer.program;

import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import tools.jackson.databind.JsonNode;
import ua.vtc.rozklad.importer.text.TextNormalizer;

/**
 * Reads the answer of {@code ProgramTopicsSpec} into program topics (J-02): the kinds core knows (LECTURE, PRACTICE,
 * LAB; OTHER for the rest), self-study topics left out (they take no pair), a topic without hours given one pair of
 * two hours with a warning, titles and sections clipped to core's limits. Nothing is invented beyond that.
 */
final class ProgramTopics {

    /** At most this much program text goes to the model. */
    static final int MAX_TEXT = 60_000;
    static final int DEFAULT_HOURS = 2;
    private static final Set<String> KINDS = Set.of("LECTURE", "PRACTICE", "LAB", "SEMINAR", "OTHER");
    private static final int TITLE_MAX = 500;
    private static final int SECTION_MAX = 200;
    private static final int HOURS_MAX = 200;
    private static final int TOPICS_MAX = 300;

    private ProgramTopics() {
    }

    record Answer(List<ProgramDraft.Topic> topics, List<String> warnings) {
    }

    static String clip(String text) {
        return text.length() <= MAX_TEXT ? text : text.substring(0, MAX_TEXT);
    }

    static Answer read(JsonNode answer) {
        List<ProgramDraft.Topic> topics = new ArrayList<>();
        List<String> warnings = new ArrayList<>();
        int selfStudy = 0;
        int guessed = 0;
        for (JsonNode node : answer.path("topics")) {
            String title = TextNormalizer.clean(text(node, "title"));
            String kind = text(node, "kind");
            if (title.isEmpty()) {
                continue;
            }
            if ("SELF_STUDY".equals(kind)) {
                selfStudy++;
                continue;
            }
            JsonNode hoursNode = node.path("hours");
            int hours;
            if (hoursNode.isNumber() && hoursNode.asDouble() >= 1) {
                hours = (int) Math.min(HOURS_MAX, Math.round(hoursNode.asDouble()));
            } else {
                hours = DEFAULT_HOURS;
                guessed++;
            }
            String section = TextNormalizer.clean(text(node, "section"));
            topics.add(new ProgramDraft.Topic(section.isEmpty() ? null : clip(section, SECTION_MAX),
                    clip(title, TITLE_MAX), KINDS.contains(kind) ? kind : "OTHER", hours));
            if (topics.size() == TOPICS_MAX) {
                warnings.add("Тем більше, ніж " + TOPICS_MAX + ": решту не взято.");
                break;
            }
        }
        if (selfStudy > 0) {
            warnings.add("Тем самостійної роботи: " + selfStudy + " — їх не додано, бо вони не займають пар.");
        }
        if (guessed > 0) {
            warnings.add("Тем без годин: " + guessed + " — кожній узято одну пару (" + DEFAULT_HOURS + " год).");
        }
        for (JsonNode warning : answer.path("warnings")) {
            String text = TextNormalizer.clean(warning.asString(""));
            if (!text.isEmpty()) {
                warnings.add(text);
            }
        }
        return new Answer(List.copyOf(topics), List.copyOf(warnings));
    }

    private static String text(JsonNode node, String field) {
        JsonNode value = node.path(field);
        return value.isString() ? value.asString() : "";
    }

    private static String clip(String text, int max) {
        return text.length() <= max ? text : text.substring(0, max).strip();
    }
}
