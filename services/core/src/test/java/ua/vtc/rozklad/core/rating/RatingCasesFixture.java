package ua.vtc.rozklad.core.rating;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;
import ua.vtc.rozklad.core.contingent.Funding;
import ua.vtc.rozklad.core.journal.GradeScale;
import ua.vtc.rozklad.core.journal.RatingConversion;
import ua.vtc.rozklad.core.rating.RatingCandidate.Kind;
import ua.vtc.rozklad.core.rating.RatingCandidate.Outcome;

/** Reads the shared fixture {@code testdata/rating-cases.json} (the web's client calculator reads it too). */
final class RatingCasesFixture {

    static final JsonMapper JSON = JsonMapper.builder().build();
    private static final String FILE = "testdata/rating-cases.json";

    private RatingCasesFixture() {
    }

    static JsonNode root() {
        Path dir = Path.of("").toAbsolutePath();
        while (dir != null && !Files.exists(dir.resolve(FILE))) {
            dir = dir.getParent();
        }
        if (dir == null) {
            throw new IllegalStateException(FILE + " not found above the working directory");
        }
        try {
            return JSON.readTree(Files.readString(dir.resolve(FILE), StandardCharsets.UTF_8));
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    static RatingConversion conversion() {
        return JSON.treeToValue(root().get("conversion"), RatingConversion.class);
    }

    /** The fixture's default scheme with the case's overrides merged in. */
    static RatingScheme scheme(JsonNode overrides) {
        ObjectNode scheme = (ObjectNode) root().get("defaultScheme").deepCopy();
        if (overrides != null) {
            merge(scheme, overrides);
        }
        return JSON.treeToValue(scheme, RatingScheme.class);
    }

    static List<RatingCandidate> candidates(JsonNode students) {
        List<RatingCandidate> candidates = new ArrayList<>();
        for (JsonNode student : students) {
            List<Outcome> outcomes = new ArrayList<>();
            for (JsonNode outcome : student.get("outcomes")) {
                UUID discipline = UUID.fromString(outcome.get("discipline").asString());
                BigDecimal coefficient = new BigDecimal(outcome.get("coefficient").asString());
                Kind kind = Kind.valueOf(outcome.get("kind").asString());
                outcomes.add(kind == Kind.GRADE
                        ? Outcome.grade(discipline, coefficient, outcome.get("grade").asInt(),
                        GradeScale.valueOf(outcome.get("scale").asString()))
                        : Outcome.of(discipline, coefficient, kind));
            }
            candidates.add(new RatingCandidate(UUID.fromString(student.get("id").asString()),
                    Funding.valueOf(student.get("funding").asString()), outcomes,
                    new BigDecimal(student.get("extraPoints").asString())));
        }
        return candidates;
    }

    private static void merge(ObjectNode target, JsonNode overrides) {
        for (Map.Entry<String, JsonNode> field : overrides.properties()) {
            JsonNode existing = target.get(field.getKey());
            if (existing instanceof ObjectNode object && field.getValue().isObject()) {
                merge(object, field.getValue());
            } else {
                target.set(field.getKey(), field.getValue());
            }
        }
    }
}
