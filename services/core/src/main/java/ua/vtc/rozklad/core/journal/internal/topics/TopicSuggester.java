package ua.vtc.rozklad.core.journal.internal.topics;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import ua.vtc.rozklad.core.journal.LessonLog;
import ua.vtc.rozklad.core.journal.TopicKind;

/**
 * Which topic of the plan each pair without a topic should get (J-02), computed on read, with no state of its own.
 *
 * <ul>
 *   <li>A topic of {@code h} hours takes {@code ceil(h / hoursPerPair)} pairs (a 4-hour topic covers two pairs at 2
 *       hours per pair); each pair is one part («ч. 1/2»).</li>
 *   <li>Kind match: a pair of a kind the plan has topics of takes the next topic of that kind; a MIXED pair, or a
 *       pair of a kind the plan has no topics of, takes the next topic of any kind.</li>
 *   <li>Pairs that did not take place are not given (the caller passes only ACTIVE, not cancelled pairs), so when a
 *       pair is cancelled or vanishes its topic flows on to the next pair.</li>
 *   <li>Subgroups go separately: a subgroup's pair counts what that subgroup covered plus what the whole group
 *       covered; a whole-group pair counts only whole-group pairs.</li>
 *   <li>A pair with the teacher's own topic text (no plan topic) covers nothing and gets no suggestion.</li>
 * </ul>
 */
public final class TopicSuggester {

    private TopicSuggester() {
    }

    /** A topic of the plan, in plan order. */
    public record Topic(UUID id, TopicKind kind, int hours, String title) {

        public Topic {
            Objects.requireNonNull(id, "id");
            Objects.requireNonNull(kind, "kind");
            Objects.requireNonNull(title, "title");
        }
    }

    /**
     * A pair that took place (or will): its slot, the kind the pair asks for ({@code null}: any) and its log.
     *
     * @param topic      the topic written for the pair ({@code null}: none yet)
     * @param planItemId the plan topic the pair covered ({@code null}: none)
     */
    public record Pair(UUID columnId, LocalDate date, int pair, int subgroup, TopicKind kind, String topic,
                       UUID planItemId) {

        public Pair {
            Objects.requireNonNull(columnId, "columnId");
            Objects.requireNonNull(date, "date");
        }
    }

    /** The topic a pair should get: part {@code part} of {@code parts}. */
    public record Suggestion(UUID columnId, LocalDate date, int pair, int subgroup, UUID planItemId, int part,
                             int parts, String title) {

        /** The text a pair gets when the suggestion is accepted: the title, with the part when there are more. */
        public String topic() {
            String suffix = parts > 1 ? " (ч. " + part + "/" + parts + ")" : "";
            String head = title.length() + suffix.length() <= LessonLog.TOPIC_MAX ? title
                    : title.substring(0, LessonLog.TOPIC_MAX - suffix.length()).strip();
            return head + suffix;
        }
    }

    /**
     * Suggestions in pair order and what the logs already cover.
     *
     * @param covered pairs covered per plan topic (the subgroup or the whole group that covered most), by topic id
     */
    public record Result(List<Suggestion> suggestions, Map<UUID, Integer> covered) {

        /** Plan topics covered in full. */
        public int coveredTopics(List<Topic> plan, int hoursPerPair) {
            return (int) plan.stream().filter(topic -> covered.getOrDefault(topic.id(), 0)
                    >= parts(topic.hours(), hoursPerPair)).count();
        }

        /** Suggestions for pairs before {@code today}: pairs held without a topic while the plan still has one. */
        public int lagPairs(LocalDate today) {
            return (int) suggestions.stream().filter(suggestion -> suggestion.date().isBefore(today)).count();
        }
    }

    /** Pairs a topic of {@code hours} takes. */
    public static int parts(int hours, int hoursPerPair) {
        int perPair = Math.max(1, hoursPerPair);
        return Math.max(1, (hours + perPair - 1) / perPair);
    }

    public static Result suggest(List<Topic> plan, List<Pair> pairs, int hoursPerPair) {
        Map<UUID, Topic> byId = new LinkedHashMap<>();
        plan.forEach(topic -> byId.put(topic.id(), topic));
        List<Pair> ordered = pairs.stream()
                .sorted(Comparator.comparing(Pair::date).thenComparingInt(Pair::pair).thenComparingInt(Pair::subgroup))
                .toList();
        // subgroup → topic → pairs that covered it
        Map<Integer, Map<UUID, Integer>> coverage = new HashMap<>();
        for (Pair pair : ordered) {
            if (pair.topic() != null && pair.planItemId() != null && byId.containsKey(pair.planItemId())) {
                coverage.computeIfAbsent(pair.subgroup(), key -> new HashMap<>()).merge(pair.planItemId(), 1,
                        Integer::sum);
            }
        }
        Map<UUID, Integer> covered = new HashMap<>();
        coverage.values().forEach(track -> track.forEach((id, count) -> covered.merge(id, count, Math::max)));

        List<Suggestion> suggestions = new ArrayList<>();
        for (Pair pair : ordered) {
            if (pair.topic() != null) {
                continue;
            }
            List<Topic> queue = queue(plan, pair.kind());
            for (Topic topic : queue) {
                int parts = parts(topic.hours(), hoursPerPair);
                int done = done(coverage, pair.subgroup(), topic.id());
                if (done < parts) {
                    suggestions.add(new Suggestion(pair.columnId(), pair.date(), pair.pair(), pair.subgroup(),
                            topic.id(), done + 1, parts, topic.title()));
                    coverage.computeIfAbsent(pair.subgroup(), key -> new HashMap<>()).merge(topic.id(), 1,
                            Integer::sum);
                    break;
                }
            }
        }
        return new Result(List.copyOf(suggestions), Map.copyOf(covered));
    }

    private static List<Topic> queue(List<Topic> plan, TopicKind kind) {
        if (kind != null) {
            List<Topic> sameKind = plan.stream().filter(topic -> topic.kind() == kind).toList();
            if (!sameKind.isEmpty()) {
                return sameKind;
            }
        }
        return plan;
    }

    private static int done(Map<Integer, Map<UUID, Integer>> coverage, int subgroup, UUID topicId) {
        int own = coverage.getOrDefault(subgroup, Map.of()).getOrDefault(topicId, 0);
        return subgroup == 0 ? own : own + coverage.getOrDefault(0, Map.of()).getOrDefault(topicId, 0);
    }
}
